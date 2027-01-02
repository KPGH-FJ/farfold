use super::{ShortTextAccess, ShortTextOutcome, owner, transport, wire};
use crate::acp_client::extension_inventory::{Code, execution, launch, output, process};
use crate::acp_client::{official_preflight::offline, session_index::session_row_id};
use crate::compute::resources::{self, Existing};
use crate::meta_store::{AgentRow, MetaStore, codex_app_server::FirstTextChange};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};

const NOT_READY: &str = "发送条件已改变，请重新打开同一条对话核对设置";
const BEFORE_SEND: &str = "未能核对原账号、对话和实际权限，本次没有提交消息";
const UNKNOWN: &str = "这条消息可能已经发出，未取得完整回执。请保留草稿，暂不要重发";

#[derive(PartialEq, Eq)]
struct Scope {
    agent: String,
    cwd: PathBuf,
    session: String,
    connection: String,
}

struct Grant {
    scope: Scope,
    access: Existing,
    expires: Instant,
}

fn grants() -> &'static Mutex<HashMap<String, Grant>> {
    static GRANTS: OnceLock<Mutex<HashMap<String, Grant>>> = OnceLock::new();
    GRANTS.get_or_init(Default::default)
}

pub(super) fn offer(
    store: &MetaStore,
    row: &AgentRow,
    cwd: &Path,
    session: &str,
    connection: &str,
) -> Option<ShortTextAccess> {
    let agent = row.id.as_str();
    let access = resources::existing(store, row, cwd, false).ok()?;
    resources::with_existing(store, agent, cwd, &access, || ()).ok()?;
    let permit = owner::check_identifier().ok()?;
    let mut grants = grants().lock().ok()?;
    let now = Instant::now();
    grants.retain(|_, value| {
        value.expires > now && (value.scope.agent != agent || value.scope.session != session)
    });
    if grants.len() >= 128 {
        return None;
    }
    grants.insert(
        permit.clone(),
        Grant {
            access,
            scope: Scope {
                agent: agent.into(),
                cwd: cwd.into(),
                session: session.into(),
                connection: connection.into(),
            },
            expires: now + Duration::from_secs(900),
        },
    );
    Some(ShortTextAccess { permit })
}

fn accept(permit: &str, scope: &Scope) -> Option<Grant> {
    let mut grants = grants().lock().ok()?;
    if grants
        .get(permit)
        .is_some_and(|grant| &grant.scope == scope && grant.expires > Instant::now())
    {
        grants.remove(permit)
    } else {
        None
    }
}

pub(crate) struct AttemptInput {
    pub agent_id: String,
    pub cwd: String,
    pub session_id: String,
    pub connection_id: String,
    pub permit: String,
    pub text: String,
}

pub(crate) async fn dispatch(app: &AppHandle, input: AttemptInput) -> ShortTextOutcome {
    let reject = ShortTextOutcome::Rejected { message: NOT_READY };
    if !wire::valid_text(&input.text) {
        return ShortTextOutcome::Rejected {
            message: "这次仅可发送一条简短的纯文字消息",
        };
    }
    let Ok(cwd) = crate::acp_client::manager::validate_cwd_async(&input.cwd).await else {
        return reject;
    };
    let Ok(data) = app.path().app_data_dir() else {
        return reject;
    };
    let scope = Scope {
        agent: input.agent_id,
        cwd,
        session: input.session_id,
        connection: input.connection_id,
    };
    let Some(grant) = accept(&input.permit, &scope) else {
        return reject;
    };
    let store = app.state::<MetaStore>().inner().clone();
    let Ok(attempt_id) = owner::check_identifier() else {
        return reject;
    };
    let Ok(attempt) =
        crate::auth::attempts::reserve(&scope.agent, &format!("official-text:{attempt_id}"))
    else {
        return reject;
    };
    let Ok(configuration) = attempt.configuration_guard(&store).await else {
        return reject;
    };
    tauri::async_runtime::spawn_blocking(move || {
        let _configuration = configuration;
        let Ok(_process) = execution::acquire() else {
            return reject;
        };
        if crate::shell_env::cached_command_env().is_none() {
            let _ = crate::shell_env::command_env();
        }
        let Ok(Some(row)) = store.get_agent(&scope.agent) else {
            return reject;
        };
        if launch::admission(&row).is_err() {
            return reject;
        }
        let admission = owner::Admission {
            operation: attempt.operation(),
            deadline: Instant::now() + Duration::from_secs(150),
        };
        run_attempt(
            &store, &data, &admission, &row, grant, attempt_id, input.text,
        )
    })
    .await
    .unwrap_or(ShortTextOutcome::Unknown { message: UNKNOWN })
}

fn run_attempt(
    store: &MetaStore,
    data: &Path,
    admission: &owner::Admission,
    row: &AgentRow,
    grant: Grant,
    attempt_id: String,
    text: String,
) -> ShortTextOutcome {
    let Grant {
        scope,
        access,
        expires,
    } = grant;
    let rejected = ShortTextOutcome::Rejected {
        message: BEFORE_SEND,
    };
    let unknown = ShortTextOutcome::Unknown { message: UNKNOWN };
    let Some(cwd) = scope.cwd.to_str() else {
        return rejected;
    };
    let key = session_row_id(&scope.agent, cwd, &scope.session);
    if store.legacy_work_may_have_sent(&key).ok() != Some(false) {
        return rejected;
    }
    let Ok(Some(previous)) = store.codex_app_server_owner_for(&scope.agent, &scope.session, cwd)
    else {
        return rejected;
    };
    if previous.work_scope().is_some() || previous.first_text.is_some() {
        return unknown;
    }
    if Instant::now() >= expires
        || resources::with_existing(store, &scope.agent, &scope.cwd, &access, || ()).is_err()
        || crate::acp_client::compute_dispatch::check_first_text(
            store,
            &scope.agent,
            &scope.cwd,
            &previous.model,
            &text,
            &attempt_id,
        )
        .is_err()
    {
        return rejected;
    }
    let Ok(mut original) = offline::launch(row) else {
        return rejected;
    };
    let Some(original_command) = original.command.take() else {
        return rejected;
    };
    let Ok(original_request) = wire::Exchange::account() else {
        return rejected;
    };
    let Ok(account) = owner::exchange(
        original_command,
        admission,
        original_request,
        wire::Exchange::finish_account,
    ) else {
        return rejected;
    };
    if account.fingerprint() != previous.account_digest || !original.unchanged() {
        return rejected;
    }
    let Ok(mut dedicated) =
        transport::launch_short_text(row, data, &scope.cwd, &previous.model, &previous.effort)
    else {
        return rejected;
    };
    let Some(network) = dedicated.short_text_network() else {
        return rejected;
    };
    let Some(command) = dedicated.command.take() else {
        return rejected;
    };
    let index = session_row_id(&scope.agent, cwd, &scope.session);
    let history = dedicated.history_root().to_owned();
    let claim = Arc::new(Mutex::new(None));
    let gate_store = store.clone();
    let gate_previous = previous.clone();
    let gate_index = index.clone();
    let gate_claim = claim.clone();
    let gate_network = network.clone();
    let gate_identity = dedicated.identity();
    let gate_operation = admission.operation.clone();
    let gate = move |receipt: &wire::Receipt| {
        if Instant::now() >= expires
            || !gate_operation.interested()
            || !original.unchanged()
            || !gate_identity.current()
            || !receipt
                .path
                .as_deref()
                .is_some_and(|path| owner::checked_path(&history, path))
        {
            return Err(Code::SelectionChanged.into());
        }
        let mut claim = gate_claim.lock().map_err(|_| Code::Unavailable)?;
        *claim = Some(
            gate_store
                .update_codex_first_text(
                    &gate_index,
                    &gate_previous,
                    FirstTextChange::Claim {
                        attempt: attempt_id,
                        access: &access,
                    },
                )
                .map_err(|_| Code::SelectionChanged)?,
        );
        gate_network.enable()
    };
    let Ok(mut request) = wire::Exchange::short_text(
        cwd,
        &previous.model,
        &previous.effort,
        &scope.session,
        &previous.account_digest,
        dedicated.history_root(),
        &text,
        gate,
    ) else {
        return rejected;
    };
    let result = process::run_owned(command, admission, Some(&mut request), output::STDOUT_LIMIT);
    network.close();
    let uncertain = request.may_have_dispatched();
    let stage = request.stage();
    let frame = request.failed_frame();
    let error_notice = request.failed_error_notice();
    let first_error_notice_at = request.first_error_notice_at();
    let process_termination_started_at = request.process_termination_started_at();
    let result = result.and_then(|mut bytes| {
        let outcome = request.finish_turn(&bytes);
        bytes.fill(0);
        outcome
    });
    if let Err(failure) = &result {
        let timeline = network.timeline(first_error_notice_at, process_termination_started_at);
        crate::logging::record_codex_conversation_failure(
            stage,
            failure.code,
            frame,
            error_notice,
            Some(network.counts()),
            Some(&timeline),
            Some(network.diagnostic()),
        );
    }
    let Ok(mut claim) = claim.lock() else {
        return unknown;
    };
    let Some(pending) = claim.take() else {
        return rejected;
    };
    match result {
        Ok(result) if dedicated.current() && result.session.thread_id == scope.session => {
            if store
                .update_codex_first_text(
                    &index,
                    &pending,
                    FirstTextChange::Complete {
                        turn_id: result.turn_id.clone(),
                    },
                )
                .is_err()
            {
                return unknown;
            }
            ShortTextOutcome::Completed {
                session_id: scope.session,
                turn_id: result.turn_id,
                reply: result.text,
                source_events: result.session.source_events,
            }
        }
        Err(_)
            if !uncertain
                && store
                    .update_codex_first_text(&index, &pending, FirstTextChange::Unsent)
                    .is_ok() =>
        {
            rejected
        }
        _ => unknown,
    }
}
