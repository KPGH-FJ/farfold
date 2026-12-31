//! Runtime account/configuration admission across aliases of a proven entrypoint.
//! This is not an account identity or a persistent relationship between Agents.
use super::*;
use std::sync::Weak;

/// Only a resolved executable or a bounded, explicit interpreter script is known.
/// Unknown wrappers remain unknown; the interpreter itself is never an account.
#[derive(Clone, PartialEq, Eq)]
pub(crate) struct LaunchIdentity(PathBuf);

impl LaunchIdentity {
    pub(crate) fn from_launch(command: &str, args: &[String]) -> Option<Self> {
        let path = Path::new(command);
        let canonical = path.canonicalize().ok()?;
        let name = crate::process_platform::program_name(path)?;
        let resolved_name = crate::process_platform::program_name(&canonical)?;
        let runtime = |name: &str| {
            matches!(
                name,
                "node"
                    | "bun"
                    | "deno"
                    | "python"
                    | "ruby"
                    | "perl"
                    | "sh"
                    | "bash"
                    | "zsh"
                    | "fish"
                    | "npm"
                    | "npx"
                    | "pnpm"
                    | "yarn"
                    | "uv"
                    | "uvx"
                    | "env"
            ) || name.strip_prefix("python").is_some_and(|v| {
                !v.is_empty()
                    && v.split('.')
                        .all(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit()))
            })
        };
        if !runtime(&name) && !runtime(&resolved_name) {
            return canonical.is_file().then_some(Self(canonical));
        }
        // Deliberately do not parse -c/-m, loader expressions, package runners,
        // environment assignments or shell text. These need separate evidence.
        let python = name.starts_with("python") || resolved_name.starts_with("python");
        let node = name == "node" || resolved_name == "node";
        if !python && !node {
            return None;
        }
        let mut args = args.iter().peekable();
        while let Some(arg) = args.peek() {
            let harmless = if python {
                matches!(
                    arg.as_str(),
                    "-u" | "-B" | "-E" | "-I" | "-O" | "-OO" | "-s" | "-S"
                )
            } else {
                matches!(arg.as_str(), "--no-warnings" | "--enable-source-maps")
            };
            if harmless {
                args.next();
            } else {
                break;
            }
        }
        if args.peek().is_some_and(|arg| arg.as_str() == "--") {
            args.next();
        }
        let entry = Path::new(args.next()?);
        if !entry.is_absolute() {
            return None;
        }
        let entry = entry.canonicalize().ok()?;
        entry.is_file().then_some(Self(entry))
    }

    fn of(row: &AgentRow) -> Option<Self> {
        Self::from_launch(&row.command, &row.args)
    }
}

struct Claim {
    agent_id: String,
    entries: Vec<LaunchIdentity>,
    whole_family: bool,
}
impl Claim {
    fn includes(&self, agent_id: &str, entry: Option<&LaunchIdentity>) -> bool {
        self.agent_id == agent_id
            || (self.whole_family && shares_profile(agent_id))
            || entry.is_some_and(|entry| self.entries.contains(entry))
    }
}
fn shares_profile(agent_id: &str) -> bool {
    matches!(agent_id, "codex" | "registry:codex-acp")
}

#[derive(Default)]
pub(crate) struct AccountAdmission(Mutex<Vec<Weak<Claim>>>);
impl AccountAdmission {
    /// Called under the connections lock, as is reserve. There is no await and
    /// no inverse lock order: launch publication and account admission are atomic.
    pub(crate) fn check(
        &self,
        agent_id: &str,
        entry: Option<&LaunchIdentity>,
    ) -> Result<(), String> {
        let mut claims = self.0.lock().map_err(|_| "无法读取账号操作状态")?;
        claims.retain(|claim| claim.strong_count() != 0);
        if claims
            .iter()
            .filter_map(Weak::upgrade)
            .any(|claim| claim.includes(agent_id, entry))
        {
            return Err("此程序正在处理账号或配置，请等待结果后重试".into());
        }
        Ok(())
    }

    fn reserve(&self, claim: Claim) -> Result<Arc<Claim>, String> {
        let mut claims = self.0.lock().map_err(|_| "无法读取账号操作状态")?;
        claims.retain(|claim| claim.strong_count() != 0);
        if claims.iter().filter_map(Weak::upgrade).any(|other| {
            other.agent_id == claim.agent_id
                || (other.whole_family && shares_profile(&claim.agent_id))
                || (claim.whole_family && shares_profile(&other.agent_id))
                || claim
                    .entries
                    .iter()
                    .any(|entry| other.entries.contains(entry))
        }) {
            return Err("此程序上次账号或配置操作尚未结束，请等待结果".into());
        }
        let claim = Arc::new(claim);
        claims.push(Arc::downgrade(&claim));
        Ok(claim)
    }
}

pub(crate) struct AccountScope {
    // Release member admissions before allowing another launch into this scope.
    _operations: Vec<super::super::lifecycle::OperationLease>,
    connections: Vec<ManagedConnection>,
    _claim: Arc<Claim>,
}

impl AccountScope {
    pub(super) fn protects(&self, selected: &ManagedConnection) -> bool {
        self.connections
            .iter()
            .any(|connection| Arc::ptr_eq(&connection.life, &selected.life))
    }

    /// A shared credential change cannot clear copies already loaded by other
    /// processes. Retire the exact idle owners admitted before the mutation,
    /// retaining only a preparation process whose signed-out result is known.
    /// Explicit API selections have their own source and are not affected.
    pub(super) async fn retire_account_copies(
        &self,
        confirmed_preparation: Option<&ManagedConnection>,
    ) -> Result<(), String> {
        self.retire(confirmed_preparation, false).await
    }

    pub(crate) async fn retire_profile_copies(&self) -> Result<(), String> {
        self.retire(None, true).await
    }

    async fn retire(
        &self,
        confirmed_preparation: Option<&ManagedConnection>,
        profile_only: bool,
    ) -> Result<(), String> {
        let mut retiring = Vec::new();
        let mut failure = None;
        for connection in &self.connections {
            if profile_only && !connection.single_session_worker {
                continue;
            }
            if connection.service.is_some()
                || confirmed_preparation
                    .is_some_and(|kept| Arc::ptr_eq(&kept.life, &connection.life))
            {
                continue;
            }
            // The held account_change lease prevents new work and admitted
            // unresolved work would have rejected scope collection. Never force
            // close a process whose activity cannot be verified.
            match connection
                .life
                .close_for(false, None, CloseReason::Configuration)
            {
                Ok(_) => retiring.push(&connection.life),
                Err(error) => failure = Some(error),
            }
        }
        // All owners are marked closing before any wait can yield. Do not release
        // shared account admission on a local wait timeout: exact child reap and
        // route removal are the completion boundary.
        for life in retiring {
            life.terminated().await;
            if let Err(error) = life.closed().await {
                failure = Some(error);
            }
        }
        failure.map_or(Ok(()), Err)
    }
}

#[cfg(test)]
impl AccountScope {
    pub(crate) fn empty_for_test() -> Self {
        Self {
            _operations: Vec::new(),
            connections: Vec::new(),
            _claim: Arc::new(Claim {
                agent_id: String::new(),
                entries: Vec::new(),
                whole_family: false,
            }),
        }
    }
}

impl AcpManager {
    pub(crate) fn reserve_account_change(&self, agent_id: &str) -> Result<AccountScope, String> {
        self.reserve_configuration_scope(agent_id, [])
    }

    pub(crate) fn reserve_preparation_change(
        &self,
        agent_id: &str,
    ) -> Result<AccountScope, String> {
        self.reserve_configuration_scope(agent_id, [])
    }

    /// The selected, verified terminal can be a separately registered companion.
    /// Its entrypoint is added before reading any credential or starting the PTY.
    pub(crate) fn reserve_authentication_terminal(
        &self,
        agent_id: &str,
        command: &str,
        args: &[String],
    ) -> Result<AccountScope, String> {
        self.reserve_configuration_scope(agent_id, LaunchIdentity::from_launch(command, args))
    }

    /// An inventory read touches just this installation and its aliases.
    /// Shared-profile mutations still exclude every such read in either order.
    pub(in crate::acp_client) fn reserve_inventory_read(
        &self,
        row: &AgentRow,
    ) -> Result<AccountScope, String> {
        self.reserve_configuration_scope(&row.id, LaunchIdentity::of(row))
    }

    /// An official setup may run before any ACP connection exists, and its
    /// companion CLI can also be registered under another name.
    pub(crate) fn reserve_preparation_action(
        &self,
        row: &AgentRow,
        command: &str,
        args: &[String],
    ) -> Result<AccountScope, String> {
        self.reserve_configuration_scope_for(
            &row.id,
            [
                LaunchIdentity::of(row),
                LaunchIdentity::from_launch(command, args),
            ]
            .into_iter()
            .flatten(),
            shares_profile(&row.id),
        )
    }

    fn reserve_configuration_scope(
        &self,
        agent_id: &str,
        entries: impl IntoIterator<Item = LaunchIdentity>,
    ) -> Result<AccountScope, String> {
        self.reserve_configuration_scope_for(agent_id, entries, false)
    }

    /// Official plugin commands mutate shared configuration/cache, including
    /// across separately installed reviewed entrypoints and service selections.
    /// This claim also blocks a later connection in the reviewed family.
    pub(crate) fn reserve_plugin_configuration(
        &self,
        row: &AgentRow,
    ) -> Result<AccountScope, String> {
        if !shares_profile(&row.id) {
            return Err("此程序尚未提供可核查的插件管理".into());
        }
        self.reserve_configuration_scope_for(&row.id, LaunchIdentity::of(row), true)
    }

    fn reserve_configuration_scope_for(
        &self,
        agent_id: &str,
        entries: impl IntoIterator<Item = LaunchIdentity>,
        whole_family: bool,
    ) -> Result<AccountScope, String> {
        let connections = self.lock()?;
        let mut entries: Vec<_> = entries.into_iter().collect();
        for (key, connection) in connections.iter() {
            if key.agent_id == agent_id {
                entries.extend(connection.launch_identity.clone());
            }
        }
        let claim = self.account_admission.reserve(Claim {
            agent_id: agent_id.into(),
            entries,
            whole_family,
        })?;
        let mut operations = Vec::new();
        let mut protected = Vec::new();
        for (key, connection) in connections.iter() {
            if !claim.includes(&key.agent_id, connection.launch_identity.as_ref())
                || matches!(
                    connection.state.load(Ordering::SeqCst),
                    STATE_CLOSED | STATE_FAILED
                )
            {
                continue;
            }
            if key.candidate {
                return Err("相关程序检查尚未结束，请等待后再处理账号或配置".into());
            }
            operations.push(connection.life.operation("account_change".into())?);
            protected.push(connection.clone());
        }
        Ok(AccountScope {
            _operations: operations,
            connections: protected,
            _claim: claim,
        })
    }
}

#[cfg(test)]
mod plugin_configuration_tests {
    use super::*;
    #[test]
    fn plugin_configuration_claim_blocks_future_known_installations_and_shared_changes() {
        let admission = AccountAdmission::default();
        let claim = admission
            .reserve(Claim {
                agent_id: "codex".into(),
                entries: vec![],
                whole_family: true,
            })
            .unwrap();
        assert!(admission.check("registry:codex-acp", None).is_err());
        assert!(
            admission
                .reserve(Claim {
                    agent_id: "registry:codex-acp".into(),
                    entries: vec![],
                    whole_family: false
                })
                .is_err()
        );
        assert!(admission.check("independent-agent", None).is_ok());
        drop(claim);
        assert!(admission.check("registry:codex-acp", None).is_ok());
    }
    #[test]
    fn an_existing_other_installation_configuration_claim_blocks_plugin_management() {
        let admission = AccountAdmission::default();
        let _held = admission
            .reserve(Claim {
                agent_id: "registry:codex-acp".into(),
                entries: vec![],
                whole_family: false,
            })
            .unwrap();
        assert!(
            admission
                .reserve(Claim {
                    agent_id: "codex".into(),
                    entries: vec![],
                    whole_family: true
                })
                .is_err()
        );
    }
}

#[cfg(test)]
#[path = "account_scope_identity_tests.rs"]
mod identity_tests;
