use super::*;
use std::cmp::Reverse;

/// The caller takes a new resource snapshot before preparation and again at
/// dispatch. A previous plan is never a substitute for current authorization.
pub fn decide(intent: &Intent, task: &Task, snapshot: &Snapshot) -> Decision {
    use Decision::*;
    match snapshot.request {
        RequestState::Fresh => {}
        RequestState::Cancelled => return Hold(Action::ReviewDraft),
        _ => return CheckOriginal(intent.id.clone()),
    }
    if intent.workspace.trim().is_empty() {
        return Hold(Action::ChooseWorkspace);
    }
    let policy = &snapshot.policy;
    if intent != &task.intent
        || task.policy_revision != policy.revision
        || [
            &intent.id,
            &intent.draft_ref,
            &intent.text_rev,
            &intent.material_rev,
        ]
        .iter()
        .any(|s| s.trim().is_empty())
    {
        return Hold(Action::ReviewDraft);
    }
    if let Some(action) = &task.hold {
        return Hold(action.clone());
    }
    if intent.target != Target::Automatic || task.named != Named::default() {
        return fixed(intent, task, snapshot);
    }
    if !policy.automatic || policy.revision.trim().is_empty() {
        return Hold(Action::ManualChoice);
    }
    if let Some(action) = &task.goal_issue {
        return Hold(action.clone());
    }
    if task.goals.is_empty() || task.required.is_empty() {
        return Hold(Action::ClarifyGoal);
    }
    let mut eligible = match eligible(task, snapshot) {
        Ok(eligible) => eligible,
        Err(action) => return Hold(action),
    };
    rank(&mut eligible, task, policy);
    if !single_group(&eligible) {
        return Hold(Action::ManualChoice);
    }
    sources(&mut eligible, task, policy);
    let winner = eligible[0].path;
    if eligible.iter().any(|w| w.path.path_ref != winner.path_ref) {
        return Hold(Action::SourceChoice);
    }
    Prepare(Box::new(Plan {
        intent: intent.clone(),
        path_ref: winner.path_ref.clone(),
        path_revision: winner.path_revision.clone(),
        policy_revision: policy.revision.clone(),
        cost_bound: winner.cost_bound.clone(),
    }))
}

fn fixed(intent: &Intent, task: &Task, snapshot: &Snapshot) -> Decision {
    let failure = if matches!(intent.target, Target::Continue(_)) {
        Action::RestoreOriginal
    } else {
        Action::ManualChoice
    };
    let mut explicit = snapshot.paths.iter().filter(|p| match &intent.target {
        Target::Manual(id) | Target::Continue(id) => &p.path_ref == id,
        Target::Automatic => named(p, task) && matches_limits(p, &task.limits),
    });
    let Some(path) = explicit.next() else {
        return Decision::Hold(failure);
    };
    // Do not choose a model, account or source for an incomplete manual target.
    if explicit.next().is_some()
        || !valid(path, task)
        || !task.allows_binding(path)
        || snapshot
            .paths
            .iter()
            .filter(|p| p.path_ref == path.path_ref)
            .count()
            != 1
    {
        return Decision::Hold(failure);
    }
    match path.manual {
        Gate::Allowed => {}
        Gate::Resumable if snapshot.policy.allow_wait => {}
        Gate::Ask(permission) => return Decision::Hold(confirm(path, permission)),
        _ => return Decision::Hold(failure),
    }
    // Manual first-use and free-form prompts need no automatic proof of past
    // delivery. The executor must still check all hard requirements in Task.
    Decision::ExistingFlow(match &intent.target {
        Target::Automatic => Target::Manual(path.path_ref.clone()),
        fixed => fixed.clone(),
    })
}

pub(super) fn named(path: &Candidate, task: &Task) -> bool {
    task.named
        .agent
        .as_ref()
        .is_none_or(|a| a == &path.agent_id)
        && task.named.model.as_ref().is_none_or(|m| m == &path.model)
}

fn valid(path: &Candidate, task: &Task) -> bool {
    path.workspace == task.intent.workspace
        && [
            &path.path_ref,
            &path.agent_id,
            &path.instance_id,
            &path.model,
            &path.settings,
            &path.source,
            &path.path_revision,
        ]
        .iter()
        .all(|s| !s.trim().is_empty())
}

pub(super) fn matches_limits(path: &Candidate, k: &Limits) -> bool {
    let permitted = |id: &str, excluded: &BTreeSet<String>| {
        excluded.is_empty() || (!id.trim().is_empty() && !excluded.contains(id))
    };
    (!k.local_only || path.external == Some(false))
        && (!k.no_tools || path.tools == Some(false))
        && (!k.no_new_charges || path.cost_bound.as_ref().is_some_and(|m| m.minor == 0))
        && k.budget.as_ref().is_none_or(|max| {
            path.cost_bound
                .as_ref()
                .is_some_and(|m| m.currency == max.currency && m.minor <= max.minor)
        })
        && k.source.as_ref().is_none_or(|s| s == &path.source)
        && permitted(&path.source, &k.excluded_sources)
        && permitted(&path.agent_id, &k.excluded_agents)
        && permitted(&path.model, &k.excluded_models)
}

fn confirm(path: &Candidate, permission: Permission) -> Action {
    Action::Confirm {
        path_ref: path.path_ref.clone(),
        permission,
    }
}

type Capabilities = BTreeSet<Capability>;

fn methods(path: &Candidate, task: &Task) -> BTreeSet<Capabilities> {
    path.methods
        .iter()
        .filter_map(|method| {
            let verified: Capabilities = method
                .capabilities
                .iter()
                .copied()
                .filter(|c| !method.invalidated.contains(c))
                .collect();
            task.required
                .iter()
                .all(|(c, _)| verified.contains(c))
                .then_some(verified)
        })
        .collect()
}

#[derive(PartialEq, Eq, PartialOrd, Ord)]
struct Group<'a> {
    agent: &'a str,
    instance: &'a str,
    model: &'a str,
    settings: &'a str,
    proof: Option<&'a str>,
    distinct: Option<&'a str>,
    tools: Option<bool>,
    methods: BTreeSet<Capabilities>,
}

/// A witness is one path with one compatible method. Keeping it intact also
/// prevents ranking by the union of incompatible methods within a single path.
#[derive(Debug)]
pub(super) struct Witness<'a> {
    pub(super) path: &'a Candidate,
    pub(super) group: usize,
    support: Capabilities,
}

pub(super) fn eligible<'a>(
    task: &Task,
    snapshot: &'a Snapshot,
) -> Result<Vec<Witness<'a>>, Action> {
    let mut refs = BTreeMap::new();
    for p in &snapshot.paths {
        *refs.entry(&p.path_ref).or_insert(0usize) += 1;
    }
    let mut groups = BTreeMap::new();
    let mut candidates = Vec::new();
    let mut pending = None;
    for path in &snapshot.paths {
        if refs[&path.path_ref] != 1 || !valid(path, task) || !matches_limits(path, &task.limits) {
            continue;
        }
        let methods = methods(path, task);
        if methods.is_empty() {
            continue;
        }
        match path.automatic {
            Gate::Allowed => {}
            Gate::Resumable if snapshot.policy.allow_wait => {}
            Gate::Ask(permission) => {
                pending = Some(if pending.is_some() {
                    Action::ManualChoice
                } else {
                    confirm(path, permission)
                });
                continue;
            }
            _ => continue,
        }
        let proof = path.equivalence.as_deref().filter(|s| !s.trim().is_empty());
        let identity = Group {
            agent: &path.agent_id,
            instance: &path.instance_id,
            model: &path.model,
            settings: &path.settings,
            proof,
            distinct: proof.is_none().then_some(path.path_ref.as_str()),
            tools: path.tools,
            methods: methods.clone(),
        };
        let index = groups.len();
        let group = *groups.entry(identity).or_insert(index);
        for method in methods {
            let support = task
                .preferred
                .values()
                .flatten()
                .filter_map(|(c, _)| method.contains(c).then_some(*c))
                .collect();
            candidates.push(Witness {
                path,
                group,
                support,
            });
        }
    }
    if candidates.is_empty() {
        Err(pending.unwrap_or(Action::ManualChoice))
    } else {
        Ok(candidates)
    }
}

fn single_group(w: &[Witness<'_>]) -> bool {
    w.iter().all(|p| p.group == w[0].group)
}

// Every comparison is a restriction of the surviving witnesses. For a total
// order the best witness per group followed by the best group is the global
// minimum. For a partial order keep the undominated frontier, never a union.
fn best<K: Ord>(w: &mut Vec<Witness<'_>>, key: impl Fn(&Witness<'_>) -> K) {
    if let Some(value) = w.iter().map(&key).min() {
        w.retain(|path| key(path) == value);
    }
}

fn frontier(w: &mut Vec<Witness<'_>>, dominates: impl Fn(&Witness<'_>, &Witness<'_>) -> bool) {
    let mut keep = w
        .iter()
        .map(|p| !w.iter().any(|other| dominates(other, p)))
        .collect::<Vec<_>>()
        .into_iter();
    w.retain(|_| keep.next().unwrap_or(false));
}

fn preferences(w: &mut Vec<Witness<'_>>, task: &Task, rules: &[Preference], sources_only: bool) {
    best(w, |witness| {
        let p = witness.path;
        rules
            .iter()
            .filter(|r| {
                (!sources_only || r.source.is_some())
                    && r.path_ref.as_ref().is_none_or(|id| id == &p.path_ref)
                    && r.kind.is_none_or(|kind| task.kinds.contains(&kind))
                    && r.instance_id == p.instance_id
                    && r.model == p.model
                    && r.settings == p.settings
                    && r.source.as_ref().is_none_or(|source| source == &p.source)
            })
            .map(|r| u32::from(r.rank))
            .min()
            .unwrap_or(u32::MAX)
    });
}

fn comparable<'a, T>(
    w: &[Witness<'a>],
    task: &Task,
    get: impl Fn(&'a Candidate) -> Option<&'a Evidence<T>>,
) -> Option<&'a Evidence<T>> {
    let first = get(w.first()?.path)?;
    if first.comparison.trim().is_empty() || !task.kinds.contains(&first.kind) {
        return None;
    }
    w.iter()
        .all(|w| {
            get(w.path).is_some_and(|e| {
                e.path_revision == w.path.path_revision
                    && e.kind == first.kind
                    && e.comparison == first.comparison
            })
        })
        .then_some(first)
}

fn metrics(w: &mut Vec<Witness<'_>>, task: &Task, policy: &Policy) {
    use Metrics::*;
    let order = match task.metrics {
        None => policy.metrics,
        explicit => explicit,
    };
    if order == None {
        return;
    }
    if order != Time {
        let Some(cost) = comparable(w, task, |p| p.cost.as_ref()) else {
            return;
        };
        if cost.value.currency.trim().is_empty()
            || !w.iter().all(|p| {
                p.path
                    .cost
                    .as_ref()
                    .is_some_and(|e| e.value.currency == cost.value.currency)
            })
        {
            return;
        }
    }
    if order != Cost && comparable(w, task, |p| p.elapsed_ms.as_ref()).is_none() {
        return;
    }
    let cost = |w: &Witness<'_>| w.path.cost.as_ref().map(|e| e.value.minor);
    let time = |w: &Witness<'_>| w.path.elapsed_ms.as_ref().map(|e| e.value);
    match order {
        Cost => best(w, cost),
        Time => best(w, time),
        CostThenTime => best(w, |p| (cost(p), time(p))),
        TimeThenCost => best(w, |p| (time(p), cost(p))),
        Both => frontier(w, |a, b| {
            cost(a) <= cost(b) && time(a) <= time(b) && (cost(a) < cost(b) || time(a) < time(b))
        }),
        None => {}
    }
}

pub(super) fn rank(w: &mut Vec<Witness<'_>>, task: &Task, policy: &Policy) {
    if single_group(w) {
        return;
    }
    preferences(w, task, &policy.presets, false);
    if single_group(w) {
        return;
    }
    for level in task.preferred.values() {
        frontier(w, |a, b| {
            let contains = |x: &Witness<'_>, y: &Witness<'_>| {
                level
                    .iter()
                    .all(|(c, _)| !y.support.contains(c) || x.support.contains(c))
            };
            contains(a, b) && !contains(b, a)
        });
        if single_group(w) {
            return;
        }
    }
    if policy.compare_evaluations && comparable(w, task, |p| p.evaluation.as_ref()).is_some() {
        best(w, |p| Reverse(p.path.evaluation.as_ref().map(|e| e.value)));
    }
    if single_group(w) {
        return;
    }
    metrics(w, task, policy);
    if single_group(w) {
        return;
    }
    if let Some(window) = policy.recent_window.as_ref()
        && comparable(w, task, |p| p.recent_delivery.as_ref())
            .is_some_and(|e| &e.comparison == window)
    {
        best(w, |p| {
            !p.path.recent_delivery.as_ref().is_some_and(|e| e.value)
        });
    }
    if single_group(w) {
        return;
    }
    preferences(w, task, &policy.defaults, false);
}

fn sources(w: &mut Vec<Witness<'_>>, task: &Task, policy: &Policy) {
    preferences(w, task, &policy.presets, true);
    metrics(w, task, policy);
    best(w, |p| {
        policy
            .source_order
            .get(&p.path.path_ref)
            .copied()
            .map(u32::from)
            .unwrap_or(u32::MAX)
    });
}
