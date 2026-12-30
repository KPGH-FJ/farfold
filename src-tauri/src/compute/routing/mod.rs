//! Pure, local routing for one send action. No command, connection, permit or
//! storage lives here. Only the execution layer can validate a live binding.
//! A plan is short lived and confers no right to send.
mod interpret;
mod limits;
mod retrieval;
mod select;

use std::collections::{BTreeMap, BTreeSet};
use std::ops::Range;

pub use interpret::interpret;
pub use select::decide;

#[cfg(test)]
mod tests;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Target {
    /// The exact selected path reference. Never a display name or a default.
    Manual(String),
    /// The path from the original binding. The caller also retains the thread.
    Continue(String),
    Automatic,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Intent {
    pub id: String,
    pub attempt: u32,
    pub draft_ref: String,
    pub text_rev: String,
    pub material_rev: String,
    /// Empty while the original workspace selection is still pending.
    pub workspace: String,
    pub target: Target,
}

#[derive(Default)]
pub struct LocalInput {
    /// Only user-authored instructions, never attachment or tool contents.
    pub text: String,
    pub text_rev: String,
    pub material_rev: String,
    pub materials: Vec<Material>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Material {
    ReviewedText,
    Sheet,
    Document,
    Image,
    Audio,
    Video,
    Template,
    File,
    Unverified,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum TaskKind {
    Writing,
    Research,
    Document,
    Spreadsheet,
    Media,
    Programming,
    WebTools,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Capability {
    Text,
    Research,
    ReadDocument,
    ReadSheet,
    ReadImage,
    ReadAudio,
    ReadVideo,
    ReadFile,
    Code,
    ModifyProject,
    Web,
    Tools,
    WriteFile,
    EditableDocument,
    EditableSheet,
    Slides,
    Html,
    PreserveOriginal,
    PreserveFormula,
    PreserveLayout,
    PreserveNotes,
    UseTemplate,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Origin {
    /// UTF-8 byte positions in this revision of the instruction.
    Sentence(Range<usize>),
    Material(usize),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Output {
    Reply,
    File,
    Document,
    Sheet,
    Slides,
    Html,
    ProjectChange,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Deliverable {
    pub output: Output,
    pub pages: Option<u32>,
    pub copies: Option<u32>,
    pub origin: Origin,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Metrics {
    #[default]
    None,
    Cost,
    Time,
    Both,
    CostThenTime,
    TimeThenCost,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Limits {
    pub local_only: bool,
    pub no_tools: bool,
    pub no_new_charges: bool,
    pub budget: Option<Money>,
    pub source: Option<String>,
    pub excluded_sources: BTreeSet<String>,
    pub excluded_agents: BTreeSet<String>,
    pub excluded_models: BTreeSet<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
struct Named {
    agent: Option<String>,
    model: Option<String>,
}

/// Kept with the original intent in memory. No prompt or material text is copied.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Task {
    intent: Intent,
    policy_revision: String,
    kinds: BTreeSet<TaskKind>,
    goals: Vec<Deliverable>,
    required: Vec<(Capability, Origin)>,
    preferred: BTreeMap<u8, Vec<(Capability, Origin)>>,
    metrics: Metrics,
    limits: Limits,
    limit_origins: Vec<Origin>,
    named: Named,
    // Input integrity and binding constraints always take precedence. Only
    // automatic selection needs a complete classification of the deliverable.
    hold: Option<Action>,
    goal_issue: Option<Action>,
    /// Retrieval only supplies description IDs for local interpretation. No
    /// eligibility, ranking or release decision is allowed to consult these.
    hints: Vec<String>,
}

impl Task {
    pub fn kinds(&self) -> &BTreeSet<TaskKind> {
        &self.kinds
    }

    pub fn goals(&self) -> &[Deliverable] {
        &self.goals
    }

    pub fn required(&self) -> &[(Capability, Origin)] {
        &self.required
    }

    /// Check only this draft's instructions against an existing selection.
    /// The executor separately verifies the binding, materials and live permit.
    pub fn allows_binding(&self, path: &Candidate) -> bool {
        self.hold.is_none()
            && select::named(path, self)
            && select::matches_limits(path, &self.limits)
    }

    /// Recheck the original automatic result against all current candidates.
    /// The caller supplies the original path, revision and confirmation, and
    /// still owns the final draft, permission and dispatch checks.
    pub fn still_selected(
        &self,
        current: &Snapshot,
        path_ref: &str,
        path_revision: &str,
        confirmation: Option<Permission>,
    ) -> bool {
        // Fixed requests can also return Confirm. Never promote one to auto.
        if self.intent.target != Target::Automatic
            || self.named != Named::default()
            || self.policy_revision.trim().is_empty()
        {
            return false;
        }
        // Keep the original task immutable. Only this comparison can evaluate
        // a new policy revision, and no replacement plan escapes it.
        let mut check = self.clone();
        check.policy_revision.clone_from(&current.policy.revision);
        match decide(&self.intent, &check, current) {
            Decision::Prepare(plan) => {
                confirmation.is_none()
                    && plan.path_ref == path_ref
                    && plan.path_revision == path_revision
            }
            Decision::Hold(Action::Confirm {
                path_ref: selected,
                permission,
            }) => {
                confirmation == Some(permission)
                    && selected == path_ref
                    && current
                        .paths
                        .iter()
                        .any(|p| p.path_ref == path_ref && p.path_revision == path_revision)
            }
            _ => false,
        }
    }

    pub fn limits(&self) -> &Limits {
        &self.limits
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Money {
    pub currency: String,
    /// Integer minor units of the declared currency, never a token price.
    pub minor: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Permission {
    Payment,
    External,
    Usage,
}

/// Snapshot result of the resource module's authorization, availability,
/// identity, workspace and all applicable quota checks for this intent.
/// Only a single, explicitly remediable missing permission maps to Ask.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum Gate {
    #[default]
    Blocked,
    Allowed,
    Resumable,
    Ask(Permission),
}

/// One compatible end-to-end method, already scoped to this path's revision
/// and workspace. Unknowns are absent. Contradictions invalidate affected facts.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Method {
    pub capabilities: Vec<Capability>,
    pub invalidated: Vec<Capability>,
}

/// Optional observations must be attested by the facts provider. The same
/// comparison key means the same task, measurement and reliable comparison
/// conditions. For recent deliveries it identifies the observation window.
/// Costs include tools, elapsed times include waiting, setup and execution.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Evidence<T> {
    pub path_revision: String,
    pub kind: TaskKind,
    pub comparison: String,
    pub value: T,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Candidate {
    pub path_ref: String,
    pub agent_id: String,
    pub instance_id: String,
    pub model: String,
    pub settings: String,
    pub source: String,
    pub workspace: String,
    /// Binds actual identity, access, settings, permissions, connection,
    /// capabilities and affected quota windows. A display rename is irrelevant.
    pub path_revision: String,
    pub manual: Gate,
    pub automatic: Gate,
    /// Enforceable whole-task bound. An estimate below cannot satisfy a limit.
    pub cost_bound: Option<Money>,
    /// Some(false) requires verified exclusion including tools and fallback.
    pub external: Option<bool>,
    pub tools: Option<bool>,
    pub methods: Vec<Method>,
    /// A positive equivalence proof from the scoped facts provider. Without it
    /// paths remain separate even with identical display names and models.
    pub equivalence: Option<String>,
    pub evaluation: Option<Evidence<i64>>,
    pub cost: Option<Evidence<Money>>,
    pub elapsed_ms: Option<Evidence<u64>>,
    pub recent_delivery: Option<Evidence<bool>>,
}

/// Smaller ranks are better. Equal ranks express ties, independent of array
/// order. A source-specific preference cannot be met by another source.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Preference {
    /// A default saved on a grant is limited to that path. Distinct service
    /// configurations can share the same payer, entitlement and model.
    pub path_ref: Option<String>,
    pub kind: Option<TaskKind>,
    pub instance_id: String,
    pub model: String,
    pub settings: String,
    pub source: Option<String>,
    pub rank: u16,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Policy {
    pub revision: String,
    pub automatic: bool,
    pub allow_wait: bool,
    pub presets: Vec<Preference>,
    pub defaults: Vec<Preference>,
    /// Per authorized path, compared only within a single equivalent group.
    /// Unlisted sources share last place. Equal values remain a tie.
    pub source_order: BTreeMap<String, u16>,
    pub compare_evaluations: bool,
    pub recent_window: Option<String>,
    pub metrics: Metrics,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub enum RequestState {
    Fresh,
    Preparing,
    Submitted,
    #[default]
    Unknown,
    Cancelled,
}

/// Optional verified input aliases. Ambiguous labels never select a target.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Alias {
    Agent(String, String),
    Model(String, String),
    Source(String, String),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Card {
    pub id: String,
    pub positive: String,
    pub negative: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Snapshot {
    pub paths: Vec<Candidate>,
    pub policy: Policy,
    /// State of this intent, including a different attempt already handed off.
    pub request: RequestState,
    pub aliases: Vec<Alias>,
    pub cards: Vec<Card>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Plan {
    pub intent: Intent,
    pub path_ref: String,
    pub path_revision: String,
    pub policy_revision: String,
    pub cost_bound: Option<Money>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Action {
    ReviewDraft,
    ChooseWorkspace,
    CheckMaterials,
    AddSheet,
    AddTemplate,
    ClarifyGoal,
    ClarifyLimits,
    ManualChoice,
    SourceChoice,
    RestoreOriginal,
    Confirm {
        path_ref: String,
        permission: Permission,
    },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Decision {
    ExistingFlow(Target),
    Hold(Action),
    CheckOriginal(String),
    Prepare(Box<Plan>),
}
