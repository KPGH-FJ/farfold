//! In-memory ownership of one connection. No Agent execution or persisted ledger.
use std::{
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex, Weak,
        atomic::{AtomicBool, AtomicU8, AtomicU64, Ordering},
    },
    time::{Duration, Instant},
};
use tokio::sync::watch;

#[cfg(test)]
#[path = "lifecycle/retention_tests.rs"]
mod retention_tests;

pub(crate) const CONNECTING: u8 = 0;
pub(crate) const READY: u8 = 1;
pub(crate) const CLOSED: u8 = 2;
pub(crate) const FAILED: u8 = 3;
pub(crate) const CLOSING: u8 = 4;

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum CloseReason {
    Idle,
    User,
    Shutdown,
    Configuration,
    StartupFailed,
    Unexpected,
}

/// Transient opening reservations; shared holders release one key only when
/// its last real owner ends. Nothing here is written to the conversation index.
#[derive(Clone, Default)]
pub(crate) struct OpenReservations(Arc<Mutex<HashMap<OpenKey, Weak<ReservedOpen>>>>);
type OpenKey = (String, PathBuf, Option<String>);
pub(crate) struct OpenReservation(Arc<ReservedOpen>);
impl Clone for OpenReservation {
    fn clone(&self) -> Self {
        Self(self.0.clone())
    }
}
struct ReservedOpen {
    owner: OpenReservations,
    key: OpenKey,
    exclusive_native: AtomicBool,
}
impl OpenReservations {
    pub fn reserve(
        &self,
        agent_id: &str,
        cwd: &Path,
        session_id: &str,
    ) -> Result<OpenReservation, String> {
        self.reserve_open(agent_id, cwd, Some(session_id))
    }
    pub fn reserve_open(
        &self,
        agent_id: &str,
        cwd: &Path,
        session_id: Option<&str>,
    ) -> Result<OpenReservation, String> {
        let (reservation, exclusive) = self.claim(agent_id, cwd, session_id)?;
        if !exclusive {
            return Err("此对话上次打开尚未结束，请等待结果后重试".into());
        }
        Ok(reservation)
    }
    /// A confirmed remote creation may collide with an opening already in
    /// progress. Keep a holder even in that case so one process cannot release
    /// the other process's unresolved native identity.
    pub fn claim(
        &self,
        agent_id: &str,
        cwd: &Path,
        session_id: Option<&str>,
    ) -> Result<(OpenReservation, bool), String> {
        self.claim_with_scope(agent_id, cwd, session_id, false)
    }
    /// A newly returned fork ID must exclude known pending opens across
    /// projects, and keep that same exclusion throughout its handoff.
    pub(crate) fn claim_fork(
        &self,
        agent_id: &str,
        cwd: &Path,
        session_id: &str,
    ) -> Result<(OpenReservation, bool), String> {
        self.claim_with_scope(agent_id, cwd, Some(session_id), true)
    }
    fn claim_with_scope(
        &self,
        agent_id: &str,
        cwd: &Path,
        session_id: Option<&str>,
        exclusive_native: bool,
    ) -> Result<(OpenReservation, bool), String> {
        let key = (
            agent_id.to_owned(),
            cwd.to_path_buf(),
            session_id.map(str::to_owned),
        );
        // Keep upgraded owners until after the map guard drops. The last Arc's
        // destructor itself removes its key under this same mutex.
        let mut live = Vec::new();
        let mut entries = self.0.lock().map_err(|_| "无法读取对话打开状态")?;
        live.extend(entries.values().filter_map(Weak::upgrade));
        if let Some(entry) = live.iter().find(|entry| {
            entry.key == key
                || (session_id.is_some()
                    && entry.key.0 == agent_id
                    && entry.key.2.as_deref() == session_id
                    && (exclusive_native || entry.exclusive_native.load(Ordering::SeqCst)))
        }) {
            if exclusive_native {
                entry.exclusive_native.store(true, Ordering::SeqCst);
            }
            return Ok((OpenReservation(entry.clone()), false));
        }
        let entry = Arc::new(ReservedOpen {
            owner: self.clone(),
            key: key.clone(),
            exclusive_native: AtomicBool::new(exclusive_native),
        });
        entries.insert(key, Arc::downgrade(&entry));
        Ok((OpenReservation(entry), true))
    }
}
impl Drop for ReservedOpen {
    fn drop(&mut self) {
        if let Ok(mut entries) = self.owner.0.lock() {
            // A new holder may have replaced the expired weak entry while this
            // destructor waited for the lock. Never remove its reservation.
            if entries
                .get(&self.key)
                .is_some_and(|entry| std::ptr::eq(entry.as_ptr(), self))
            {
                entries.remove(&self.key);
            }
        }
    }
}

/// Native identity ownership follows delivery, not just route registration.
/// Failed or undelivered opens transfer the lease to confirmed process reaping.
pub(crate) struct OpenIdentity {
    life: Arc<ConnectionLife>,
    opening: Option<OpenReservation>,
    history: Option<super::history_admission::Permit>,
    accepted: bool,
}
impl OpenIdentity {
    pub fn new(life: Arc<ConnectionLife>, opening: Option<OpenReservation>) -> Self {
        Self {
            life,
            opening,
            history: None,
            accepted: false,
        }
    }
    pub(super) fn with_history(
        mut self,
        history: Option<super::history_admission::Permit>,
    ) -> Self {
        self.history = history;
        self
    }
    pub fn replace(&mut self, opening: OpenReservation) {
        self.opening = Some(opening);
    }
    pub fn delivered(&mut self) {
        self.opening.take();
        self.accepted = true;
    }
}
impl Drop for OpenIdentity {
    fn drop(&mut self) {
        if let Some(opening) = self.opening.take() {
            self.life.retain_opening(opening);
        }
        if !self.accepted {
            self.life.retain_history(self.history.take());
        }
    }
}

pub(super) type PreparationView = (String, String);

struct Activity {
    last: Instant,
    operations: HashSet<String>,
    views: HashSet<(String, String)>,
    preparation_view: Option<PreparationView>,
    sessions: usize,
    close_reason: Option<CloseReason>,
    closing_opens: Vec<OpenReservation>,
    closing_admissions: Vec<crate::managed_update::ActivityPermit>,
    starting_admission: Option<crate::managed_update::ActivityPermit>,
    starting_history: Option<super::history_admission::Permit>,
    closing_history: Vec<super::history_admission::Permit>,
    detached_work: u64,
}
#[cfg(all(test, windows))]
pub(super) type RetirementObserver = Arc<dyn Fn(serde_json::Value) + Send + Sync>;

pub(crate) struct ConnectionLife {
    pub(super) profile_check: std::sync::OnceLock<super::codex_daily::Preparation>,
    pub(super) existing: std::sync::OnceLock<crate::compute::resources::Existing>,
    pub(super) resource: std::sync::OnceLock<Arc<super::compute_dispatch::Launch>>,
    pub(super) routes: Arc<super::session_routes::Routes>,
    pub(super) ingress: super::ingress_permit::ConsumerProbe,
    pub(super) tool_terminals: super::pump::tool_terminal::Connection,
    pub state: Arc<AtomicU8>,
    pub work: Arc<AtomicU64>,
    activity: Mutex<Activity>,
    stop: watch::Sender<bool>,
    done: watch::Sender<Option<Result<(), String>>>,
    // Installed by one owned test before prompting. This carries values only;
    // it retains no Child, Job, handle, or production completion authority.
    #[cfg(all(test, windows))]
    pub(super) retirement_observer: Arc<std::sync::OnceLock<RetirementObserver>>,
}
impl ConnectionLife {
    pub fn retain_opening(&self, opening: OpenReservation) {
        if let Ok(mut activity) = self.activity.lock()
            && !matches!(self.state.load(Ordering::SeqCst), CLOSED | FAILED)
        {
            activity.closing_opens.push(opening);
        }
    }
    fn retain_history(&self, mut history: Option<super::history_admission::Permit>) {
        match self.activity.lock() {
            Ok(mut activity) => {
                if !matches!(self.state.load(Ordering::SeqCst), CLOSED | FAILED)
                    && let Some(permit) = history.take()
                {
                    activity.closing_history.push(permit);
                }
            }
            // Unknown ownership must not invent free capacity.
            Err(_) => {
                if let Some(permit) = history.take() {
                    std::mem::forget(permit);
                }
            }
        }
        drop(history); // Any last Slot drop is outside the activity lock.
    }
    pub(super) fn retain_history_startup(
        &self,
        history: Option<super::history_admission::Permit>,
    ) -> Result<(), String> {
        self.activity
            .lock()
            .map_err(|_| "无法读取连接状态")?
            .starting_history = history;
        Ok(())
    }
    /// The manager calls this only after releasing its connection-map guard.
    pub(super) fn release_history_startup(&self) {
        let history = self.activity.lock().ok().and_then(|mut activity| {
            (self.state.load(Ordering::SeqCst) == READY)
                .then(|| activity.starting_history.take())
                .flatten()
        });
        drop(history);
    }
    pub fn new() -> Arc<Self> {
        Self::for_preparation(None)
    }

    pub(super) fn for_preparation(preparation_view: Option<PreparationView>) -> Arc<Self> {
        Arc::new(Self {
            profile_check: Default::default(),
            existing: Default::default(),
            resource: Default::default(),
            state: Arc::new(AtomicU8::new(CONNECTING)),
            routes: Arc::new(super::session_routes::Routes::default()),
            ingress: super::ingress_permit::ConsumerProbe::default(),
            tool_terminals: Default::default(),
            work: Arc::new(AtomicU64::new(0)),
            activity: Mutex::new(Activity {
                last: Instant::now(),
                operations: HashSet::new(),
                views: HashSet::new(),
                preparation_view,
                sessions: 0,
                close_reason: None,
                closing_opens: Vec::new(),
                closing_admissions: Vec::new(),
                starting_admission: None,
                starting_history: None,
                closing_history: Vec::new(),
                detached_work: 0,
            }),
            stop: watch::channel(false).0,
            done: watch::channel(None).0,
            #[cfg(all(test, windows))]
            retirement_observer: Arc::new(std::sync::OnceLock::new()),
        })
    }
    pub fn stop_receiver(&self) -> watch::Receiver<bool> {
        self.stop.subscribe()
    }
    pub fn touch(&self) {
        if let Ok(mut state) = self.activity.lock() {
            state.last = Instant::now();
        }
    }
    /// A view holds this exact process without starting work or extending a timer.
    pub fn hold_view(&self, window: &str, owner: &str, retain: bool) -> Result<bool, String> {
        if owner.is_empty() || owner.len() > 128 {
            return Err("无法识别当前页面，请重新打开".into());
        }
        let mut activity = self.activity.lock().map_err(|_| "无法读取连接状态")?;
        let key = (window.to_owned(), owner.to_owned());
        if retain {
            if self.state.load(Ordering::SeqCst) != READY {
                return Ok(false);
            }
            activity.views.insert(key);
        } else if activity.views.remove(&key) {
            activity.last = Instant::now();
        }
        Ok(true)
    }
    pub fn release_views(&self, window: &str) -> Result<(), String> {
        let mut activity = self.activity.lock().map_err(|_| "无法读取连接状态")?;
        let before = activity.views.len();
        activity
            .views
            .retain(|(owner_window, _)| owner_window != window);
        if activity.views.len() != before {
            activity.last = Instant::now();
        }
        Ok(())
    }

    pub(super) fn share_preparation(&self, view: Option<&PreparationView>) -> Result<(), String> {
        let mut activity = self.activity.lock().map_err(|_| "无法读取连接状态")?;
        // A later caller can borrow the connection, but cannot acquire its
        // original right to close it when abandoning a page.
        if activity.preparation_view.as_ref() != view {
            activity.preparation_view = None;
        }
        Ok(())
    }

    pub(super) fn abandon_preparation(&self, view: &PreparationView) -> Result<bool, String> {
        let mut activity = self.activity.lock().map_err(|_| "无法读取连接状态")?;
        if activity.preparation_view.as_ref() != Some(view) {
            return Ok(false);
        }
        activity.preparation_view = None;
        activity.views.remove(view);
        if self.state.load(Ordering::SeqCst) != READY
            || self.work.load(Ordering::SeqCst) != 0
            || !activity.views.is_empty()
            || !activity.operations.is_empty()
            || activity.sessions != 0
            || !activity.closing_opens.is_empty()
            || !activity.closing_history.is_empty()
            || !activity.closing_admissions.is_empty()
            || self.routes.has_unclaimed()
        {
            return Ok(false);
        }
        activity.close_reason = Some(CloseReason::User);
        self.state.store(CLOSING, Ordering::SeqCst);
        self.stop.send_replace(true);
        Ok(true)
    }
    /// Recovery capability alone cannot prove this conversation is safe to evict.
    /// An open which fails after the Agent created its conversation keeps this
    /// retention until process termination; only a registered route can release it.
    pub fn session(self: &Arc<Self>) -> Result<SessionRetention, String> {
        let mut activity = self.activity.lock().map_err(|_| "无法读取连接状态")?;
        if self.state.load(Ordering::SeqCst) != READY {
            return Err("连接正在关闭，请稍后重试".into());
        }
        activity.sessions += 1;
        activity.last = Instant::now();
        Ok(SessionRetention {
            life: self.clone(),
            registered: false,
        })
    }
    pub fn close_reason(&self) -> Option<CloseReason> {
        self.activity
            .lock()
            .ok()
            .and_then(|activity| activity.close_reason)
    }
    pub fn ready(&self) -> Result<(), String> {
        let mut guard = self.activity.lock().map_err(|_| "无法读取连接状态")?;
        self.state
            .compare_exchange(CONNECTING, READY, Ordering::SeqCst, Ordering::SeqCst)
            .map(|_| {
                guard.starting_admission.take();
            })
            .map_err(|_| "连接已结束，请重试".into())
    }
    pub fn work(self: &Arc<Self>) -> Result<WorkLease, String> {
        let admission = crate::managed_update::activity()?;
        let mut state = self.activity.lock().map_err(|_| "无法读取连接状态")?;
        if self.state.load(Ordering::SeqCst) != READY {
            return Err("连接正在关闭，请稍后重试".into());
        }
        if state.operations.contains("account_change") {
            return Err("此 Agent 正在处理账号设置，请等待结果后再发送".into());
        }
        state.last = Instant::now();
        self.work.fetch_add(1, Ordering::SeqCst);
        Ok(WorkLease {
            life: self.clone(),
            admission: Some(admission),
            retained: false,
        })
    }
    pub(crate) fn retain_startup(
        &self,
        admission: crate::managed_update::ActivityPermit,
    ) -> Result<(), String> {
        self.activity
            .lock()
            .map_err(|_| "无法读取连接状态")?
            .starting_admission = Some(admission);
        Ok(())
    }
    pub fn operation(self: &Arc<Self>, key: String) -> Result<OperationLease, String> {
        self.operation_with_history(key, None)
    }
    pub(super) fn operation_with_history(
        self: &Arc<Self>,
        key: String,
        mut history: Option<super::history_admission::Permit>,
    ) -> Result<OperationLease, String> {
        let admission = crate::managed_update::activity()?;
        let mut state = self.activity.lock().map_err(|_| "无法读取连接状态")?;
        if self.state.load(Ordering::SeqCst) != READY {
            if self.state.load(Ordering::SeqCst) == CLOSING
                && let Some(permit) = history.take()
            {
                state.closing_history.push(permit);
            }
            return Err("连接正在关闭，请稍后重试".into());
        }
        if key == "account_change" {
            if self.work.load(Ordering::SeqCst) != 0 {
                return Err(
                    "此 Agent 的工作仍在进行或结果待确认。请先处理这项工作，再继续账号设置。"
                        .into(),
                );
            }
            if !state.operations.is_empty() {
                return Err("此 Agent 还有操作待确认。请等待操作结束，再继续账号设置。".into());
            }
            if !state.closing_opens.is_empty() {
                return Err(
                    "上次打开对话的结果尚未确认。请先保存工作，再正常退出并重新打开 Farfold，然后继续账号设置。"
                        .into(),
                );
            }
            if self.routes.has_unclaimed() {
                return Err(
                    "此 Agent 的对话消息归属尚未确认。请先检查连接状态，再继续账号设置。".into(),
                );
            }
        } else if key != "authentication" && state.operations.contains("account_change") {
            return Err("请先完成此 Agent 的任务、待处理事项及账号操作".into());
        }
        if !state.operations.insert(key.clone()) {
            return Err("上次操作尚未结束，请等待或断开后重试".into());
        }
        state.last = Instant::now();
        Ok(OperationLease {
            life: self.clone(),
            key,
            opening: None,
            admission: Some(admission),
            history,
        })
    }
    fn failed_work_is_only_activity(&self, activity: &Activity) -> bool {
        self.state.load(Ordering::SeqCst) == READY
            && self.work.load(Ordering::SeqCst) == 1
            && activity.sessions == 1
            && activity.detached_work == 0
            && activity.operations.is_empty()
            && activity.closing_opens.is_empty()
            && activity.closing_admissions.is_empty()
            && activity.closing_history.is_empty()
            && !self.routes.has_unclaimed()
    }
    pub(super) fn can_close_failed_work(&self) -> bool {
        self.activity
            .lock()
            .is_ok_and(|activity| self.failed_work_is_only_activity(&activity))
    }
    /// The owning pump has matched a prior explicit error to its retained
    /// prompt. Fence other work and opens before asking the process owner to exit.
    pub(super) fn close_failed_work(&self) -> Result<(), String> {
        let mut activity = self.activity.lock().map_err(|_| "无法读取连接状态")?;
        if !self.failed_work_is_only_activity(&activity) {
            return Err("现在无法关闭这条连接，请检查待处理事项".into());
        }
        activity.close_reason = Some(CloseReason::User);
        self.state.store(CLOSING, Ordering::SeqCst);
        self.stop.send_replace(true);
        Ok(())
    }
    /// Check and mark under the same lock used by admission; never remove a stale key.
    pub fn close(&self, force: bool, idle: Option<Duration>) -> Result<bool, String> {
        self.close_for(
            force,
            idle,
            if idle.is_some() {
                CloseReason::Idle
            } else {
                CloseReason::User
            },
        )
    }
    pub fn close_for(
        &self,
        force: bool,
        idle: Option<Duration>,
        reason: CloseReason,
    ) -> Result<bool, String> {
        let mut state = self.activity.lock().map_err(|_| "无法读取连接状态")?;
        if self.state.load(Ordering::SeqCst) >= CLOSED {
            return Ok(false);
        }
        if !force && (self.work.load(Ordering::SeqCst) != 0 || self.routes.has_unclaimed()) {
            return if idle.is_some() {
                Ok(false)
            } else {
                Err("此 Agent 仍有进行中的任务或待处理事项，请先完成后再执行此操作".into())
            };
        }
        if let Some(idle) = idle
            && (!state.operations.is_empty()
                || !state.views.is_empty()
                || state.sessions != 0
                || state.last.elapsed() < idle
                || self.state.load(Ordering::SeqCst) != READY)
        {
            return Ok(false);
        }
        state.close_reason = Some(reason);
        self.state.store(CLOSING, Ordering::SeqCst);
        self.stop.send_replace(true);
        Ok(true)
    }
    /// Configuration changes (program selection, install, access removal, app
    /// data clearing) end the process without a separate user step. Safe idle
    /// connections are released automatically; work, account/auth operations
    /// or opens whose remote result was never confirmed still block honestly.
    /// Retained views and registered conversations do not: their records are
    /// persisted already and reopen on the next launch target.
    pub(crate) fn release_for_configuration(&self) -> Result<bool, String> {
        Self::release_configuration_group([self]).map(|count| count != 0)
    }

    pub(super) fn release_configuration_group<'a>(
        lives: impl IntoIterator<Item = &'a Self>,
    ) -> Result<usize, String> {
        let mut lives: Vec<_> = lives.into_iter().collect();
        // An overlapping snapshot must acquire common activity locks in the same order.
        lives.sort_unstable_by_key(|life| std::ptr::from_ref(*life));
        lives.dedup_by(|left, right| std::ptr::eq(*left, *right));
        let blocked = "此 Agent 仍有进行中的任务、待处理事项或未确认的操作，请先完成后再执行此操作";
        let mut reserved = Vec::with_capacity(lives.len());
        for life in lives {
            let activity = life.activity.lock().map_err(|_| "无法读取连接状态")?;
            if life.state.load(Ordering::SeqCst) >= CLOSED {
                continue;
            }
            if life.work.load(Ordering::SeqCst) != 0
                || !activity.operations.is_empty()
                || !activity.closing_opens.is_empty()
            {
                return Err(blocked.into());
            }
            let routes = life.routes.guard_known_routes().ok_or(blocked)?;
            reserved.push((life, activity, routes));
        }
        for (life, activity, _) in &mut reserved {
            activity.close_reason = Some(CloseReason::Configuration);
            activity.last = Instant::now();
            life.state.store(CLOSING, Ordering::SeqCst);
            life.stop.send_replace(true);
        }
        Ok(reserved.len())
    }

    /// An explicit reconnect may retire only the process owning this one
    /// idle, established conversation, after the pump proves the rejection.
    pub(super) fn retire_changed_service(&self) -> Result<(), String> {
        let busy = super::session::SERVICE_CONNECTION_BUSY;
        let mut activity = self.activity.lock().map_err(|_| busy)?;
        if self.state.load(Ordering::SeqCst) != READY
            || self.work.load(Ordering::SeqCst) != 0
            || activity.sessions != 1
            || activity.views.len() > 1
            || activity.detached_work != 0
            || !activity.operations.is_empty()
            || !activity.closing_opens.is_empty()
            || !activity.closing_admissions.is_empty()
            || !activity.closing_history.is_empty()
            || self.routes.has_unclaimed()
        {
            return Err(busy.into());
        }
        activity.close_reason = Some(CloseReason::Configuration);
        self.state.store(CLOSING, Ordering::SeqCst);
        self.stop.send_replace(true);
        Ok(())
    }
    pub fn finish(&self, outcome: Result<(), String>) {
        // The process owner calls this only after actual reap. Release any open
        // operation abandoned during shutdown at the same completion boundary.
        let retained = if let Ok(mut activity) = self.activity.lock() {
            self.state.store(
                if outcome.is_ok() { CLOSED } else { FAILED },
                Ordering::SeqCst,
            );
            activity.starting_admission.take();
            activity.closing_admissions.clear();
            self.work.fetch_sub(
                std::mem::take(&mut activity.detached_work),
                Ordering::SeqCst,
            );
            (
                std::mem::take(&mut activity.closing_opens),
                activity.starting_history.take(),
                std::mem::take(&mut activity.closing_history),
            )
        } else {
            (Vec::new(), None, Vec::new())
        };
        drop(retained);
        self.routes.retire();
        self.done.send_replace(Some(outcome));
    }
    /// The process owner already confirmed this connection's termination
    /// outcome, so nothing is in flight and no wait is needed.
    pub(crate) fn finished(&self) -> bool {
        self.done.borrow().is_some()
    }
    pub async fn closed(&self) -> Result<(), String> {
        tokio::time::timeout(Duration::from_secs(5), async {
            let mut done = self.done.subscribe();
            loop {
                if let Some(result) = done.borrow().clone() {
                    return result;
                }
                done.changed()
                    .await
                    .map_err(|_| "无法确认连接已关闭".to_string())?;
            }
        })
        .await
        .map_err(|_| "连接进程尚未确认结束，请稍后重试".to_string())?
    }
    /// Account mutations must not release shared credentials while a closing
    /// process could still finish them. This waits for the exact process owner.
    pub async fn terminated(&self) {
        let mut done = self.done.subscribe();
        while done.borrow().is_none() {
            if done.changed().await.is_err() {
                break;
            }
        }
    }
}
pub(crate) struct SessionRetention {
    life: Arc<ConnectionLife>,
    registered: bool,
}
impl SessionRetention {
    pub fn registered(mut self) -> Self {
        self.registered = true;
        self
    }
    pub fn retain_until_terminated(mut self) {
        // Dropping a local route does not confirm remote close or recoverability.
        self.registered = false;
    }
}
impl Drop for SessionRetention {
    fn drop(&mut self) {
        if self.registered
            && let Ok(mut activity) = self.life.activity.lock()
        {
            activity.sessions -= 1;
            activity.last = Instant::now();
        }
    }
}
pub(crate) struct WorkLease {
    life: Arc<ConnectionLife>,
    admission: Option<crate::managed_update::ActivityPermit>,
    retained: bool,
}
impl WorkLease {
    pub fn belongs_to(&self, life: &Arc<ConnectionLife>) -> bool {
        Arc::ptr_eq(&self.life, life)
    }
    /// An observer ending cannot prove the external work ended. Transfer its
    /// existing admission to the process owner without keeping an Arc cycle.
    pub(crate) fn retain_until_terminated(mut self) {
        if let Ok(mut state) = self.life.activity.lock()
            && !matches!(self.life.state.load(Ordering::SeqCst), CLOSED | FAILED)
        {
            state.detached_work += 1;
            if let Some(admission) = self.admission.take() {
                state.closing_admissions.push(admission);
            }
            self.retained = true;
        }
    }
}
impl Drop for WorkLease {
    fn drop(&mut self) {
        if self.retained {
            return;
        }
        if let Ok(mut state) = self.life.activity.lock() {
            self.life.work.fetch_sub(1, Ordering::SeqCst);
            state.last = Instant::now();
            if self.life.state.load(Ordering::SeqCst) == CLOSING
                && let Some(admission) = self.admission.take()
            {
                state.closing_admissions.push(admission);
            }
        }
    }
}
pub(crate) struct OperationLease {
    life: Arc<ConnectionLife>,
    key: String,
    opening: Option<OpenReservation>,
    admission: Option<crate::managed_update::ActivityPermit>,
    history: Option<super::history_admission::Permit>,
}
impl OperationLease {
    pub(super) fn history(&self) -> Option<super::history_admission::Permit> {
        self.history.clone()
    }
    pub fn opening(&self) -> Option<OpenReservation> {
        self.opening.clone()
    }
    pub fn with_opening(mut self, opening: Option<OpenReservation>) -> Self {
        self.opening = opening;
        self
    }
}
impl Drop for OperationLease {
    fn drop(&mut self) {
        if let Ok(mut state) = self.life.activity.lock() {
            state.operations.remove(&self.key);
            state.last = Instant::now();
            if self.life.state.load(Ordering::SeqCst) == CLOSING
                && let Some(admission) = self.admission.take()
            {
                state.closing_admissions.push(admission);
            }
            if self.life.state.load(Ordering::SeqCst) == CLOSING
                && let Some(opening) = self.opening.take()
            {
                state.closing_opens.push(opening);
            }
            if self.life.state.load(Ordering::SeqCst) == CLOSING
                && let Some(history) = self.history.take()
            {
                state.closing_history.push(history);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn configuration_change_rejects_the_whole_group_before_stopping_any_connection() {
        let idle = ConnectionLife::new();
        let busy = ConnectionLife::new();
        idle.ready().unwrap();
        busy.ready().unwrap();
        let work = busy.work().unwrap();
        let idle_stop = idle.stop_receiver();
        let busy_stop = busy.stop_receiver();

        for group in [
            [idle.as_ref(), busy.as_ref()],
            [busy.as_ref(), idle.as_ref()],
        ] {
            assert!(ConnectionLife::release_configuration_group(group).is_err());
            assert_eq!(idle.state.load(Ordering::SeqCst), READY);
            assert_eq!(busy.state.load(Ordering::SeqCst), READY);
            assert!(!*idle_stop.borrow() && !*busy_stop.borrow());
        }
        let original = idle.work().unwrap();
        drop((original, work));

        assert_eq!(
            ConnectionLife::release_configuration_group([
                idle.as_ref(),
                busy.as_ref(),
                idle.as_ref()
            ])
            .unwrap(),
            2
        );
        assert!(*idle_stop.borrow() && *busy_stop.borrow());
        assert_eq!(
            ConnectionLife::release_configuration_group([idle.as_ref(), busy.as_ref()]).unwrap(),
            0
        );
    }

    #[test]
    fn tool_observer_exit_retains_work_and_update_until_process_completion() {
        let gate = crate::managed_update::UpdateAdmission::default();
        let life = ConnectionLife::new();
        life.ready().unwrap();
        let mut work = life.work().unwrap();
        work.admission = Some(gate.activity().unwrap());
        work.retain_until_terminated();
        assert_eq!(life.work.load(Ordering::SeqCst), 1);
        assert!(gate.update().is_err());
        assert!(life.close(false, None).is_err());
        life.close(true, None).unwrap();
        assert!(gate.update().is_err());
        life.finish(Ok(()));
        assert_eq!(life.work.load(Ordering::SeqCst), 0);
        assert!(gate.update().is_ok());
    }
    #[test]
    fn update_admission_waits_for_startup_or_real_closing_completion() {
        let gate = crate::managed_update::UpdateAdmission::default();
        let life = ConnectionLife::new();
        life.retain_startup(gate.activity().unwrap()).unwrap();
        assert!(gate.update().is_err());
        life.ready().unwrap();
        assert!(gate.update().is_ok());
        let mut operation = life.operation("fixture".into()).unwrap();
        operation.admission = Some(gate.activity().unwrap());
        life.close(true, None).unwrap();
        drop(operation);
        assert!(gate.update().is_err());
        life.finish(Ok(()));
        assert!(gate.update().is_ok());
    }

    #[test]
    fn terminating_work_retains_update_protection_until_child_reap() {
        let gate = crate::managed_update::UpdateAdmission::default();
        let life = ConnectionLife::new();
        life.ready().unwrap();
        let mut work = life.work().unwrap();
        work.admission = Some(gate.activity().unwrap());
        life.close(true, None).unwrap();
        drop(work);
        assert!(gate.update().is_err());
        life.finish(Ok(()));
        assert!(gate.update().is_ok());
    }
    #[test]
    fn account_change_and_work_are_mutually_exclusive() {
        let life = ConnectionLife::new();
        life.ready().unwrap();
        let work = life.work().unwrap();
        assert!(life.operation("account_change".into()).is_err());
        drop(work);
        let account = life.operation("account_change".into()).unwrap();
        assert!(life.work().is_err());
        assert_eq!(
            life.operation("open:new".into()).err().unwrap(),
            "请先完成此 Agent 的任务、待处理事项及账号操作"
        );
        assert!(life.operation("authentication".into()).is_ok());
        drop(account);
        assert!(life.work().is_ok());
    }

    #[test]
    fn account_change_names_the_retained_open_when_no_active_operation_blocks_it() {
        let life = ConnectionLife::new();
        life.ready().unwrap();
        let opens = OpenReservations::default();
        let path = Path::new("/project");
        let reservation = opens.reserve("agent", path, "session").unwrap();
        drop(OpenIdentity::new(life.clone(), Some(reservation)));

        let work = life.work().unwrap();
        let list = life.operation("list".into()).unwrap();
        assert_eq!(
            life.operation("account_change".into()).err().unwrap(),
            "此 Agent 的工作仍在进行或结果待确认。请先处理这项工作，再继续账号设置。"
        );
        drop(work);
        assert_eq!(
            life.operation("account_change".into()).err().unwrap(),
            "此 Agent 还有操作待确认。请等待操作结束，再继续账号设置。"
        );
        drop(list);
        assert_eq!(
            life.operation("account_change".into()).err().unwrap(),
            "上次打开对话的结果尚未确认。请先保存工作，再正常退出并重新打开 Farfold，然后继续账号设置。"
        );
        assert!(opens.reserve("agent", path, "session").is_err());
        life.finish(Ok(()));
        assert!(opens.reserve("agent", path, "session").is_ok());
    }

    #[test]
    fn closing_restore_keeps_cross_source_reservation_until_process_completion() {
        let opens = OpenReservations::default();
        let life = ConnectionLife::new();
        life.ready().unwrap();
        let path = Path::new("/project");
        let reserved = opens.reserve("agent", path, "session").unwrap();
        let operation = life
            .operation("open:session".into())
            .unwrap()
            .with_opening(Some(reserved));
        life.close(true, None).unwrap();
        drop(operation);
        assert!(opens.reserve("agent", path, "session").is_err());
        assert!(opens.reserve("agent", path, "other-session").is_ok());
        assert!(opens.reserve("other-agent", path, "session").is_ok());
        life.finish(Ok(()));
        assert!(opens.reserve("agent", path, "session").is_ok());
    }

    #[test]
    fn work_admission_and_idle_close_share_one_decision() {
        let life = ConnectionLife::new();
        life.ready().unwrap();
        let work = life.work().unwrap();
        assert!(!life.close(false, Some(Duration::ZERO)).unwrap());
        assert!(life.close(false, None).is_err());
        drop(work);
        assert!(life.close(false, Some(Duration::ZERO)).unwrap());
        assert!(life.work().is_err());
    }
}
