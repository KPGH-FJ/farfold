//! Translate verified installation, service and local evidence into the pure
//! selector. No candidate probing. Never return the snapshot to a new draft.
use super::{
    CHANGED,
    input::{self, Block},
};
use crate::{
    compute::{
        paths::{self, ResourcePath},
        resources::Consent,
        routing::{self, Action, Candidate, Decision, Gate, Permission, Target},
    },
    credentials::digest,
    meta_store::MetaStore,
};
use std::path::Path;

fn cards() -> Vec<routing::Card> {
    [
        (
            "writing",
            "写作 改写 草稿 摘要 翻译 write translate",
            "导出文件",
        ),
        (
            "research",
            "检索 调研 资料来源 事实核实 research",
            "只按原文",
        ),
        (
            "document",
            "文档 模板 可编辑 幻灯片 document slides",
            "只回复文字",
        ),
        ("sheet", "表格 公式 工作簿 spreadsheet", "正文大纲"),
        ("media", "视频 图片 音频 听写 image audio", "只读文字"),
        ("project", "编程 代码 修改项目 测试 code", "无需改项目"),
        ("tools", "网页 工具 在线查询 浏览网站 web", "仅本机 不联网"),
    ]
    .into_iter()
    .map(|(id, positive, negative)| routing::Card {
        id: id.into(),
        positive: positive.into(),
        negative: negative.into(),
    })
    .collect()
}

fn path_gate(path: &ResourcePath) -> Gate {
    if path.automatic_eligible {
        return Gate::Allowed;
    }
    match path.ask {
        Some(Consent::Payment) => Gate::Ask(Permission::Payment),
        Some(Consent::External) => Gate::Ask(Permission::External),
        None => Gate::Blocked,
    }
}

fn candidate(path: &ResourcePath, cwd: &str) -> Candidate {
    Candidate {
        path_ref: path.path_id.clone(),
        path_revision: path.path_revision.clone(),
        agent_id: path.agent_id.clone(),
        instance_id: path.instance_id.clone(),
        model: path.model.clone(),
        settings: path.settings.clone(),
        equivalence: path.equivalence.clone(),
        source: path.source_id.clone().unwrap_or_default(),
        workspace: cwd.into(),
        automatic: path_gate(path),
        manual: if path.available {
            Gate::Allowed
        } else {
            Gate::Blocked
        },
        external: Some(true),
        cost_bound: path.maximum.as_ref().map(|c| routing::Money {
            currency: c.currency.clone(),
            minor: c.minor,
        }),
        methods: if path.text_confirmed {
            vec![routing::Method {
                capabilities: vec![routing::Capability::Text],
                invalidated: vec![],
            }]
        } else {
            vec![]
        },
        ..Default::default()
    }
}

fn aliases(store: &MetaStore) -> Result<Vec<routing::Alias>, String> {
    let mut names = Vec::new();
    for row in store.list_agents()? {
        if !row.name.trim().is_empty() {
            names.push(routing::Alias::Agent(row.name, row.id.clone()));
        }
        if let Some(short) = row.id.strip_prefix("registry:") {
            names.push(routing::Alias::Agent(short.to_owned(), row.id.clone()));
        }
        names.push(routing::Alias::Agent(row.id.clone(), row.id));
    }
    Ok(names)
}

fn vocabulary(snapshot: &mut routing::Snapshot, path: &ResourcePath) {
    if let (Some(source), Some(name)) = (&path.source_id, &path.source) {
        snapshot
            .aliases
            .push(routing::Alias::Source(name.clone(), source.clone()));
        if let Some(provider) = &path.verification {
            snapshot.aliases.push(routing::Alias::Source(
                provider.provider.name().to_owned(),
                source.clone(),
            ));
        }
    }
    snapshot.aliases.push(routing::Alias::Model(
        path.model.clone(),
        path.model.clone(),
    ));
}

fn task(
    input: &routing::LocalInput,
    target: Target,
    cwd: &str,
    id: &str,
    snapshot: &routing::Snapshot,
) -> (routing::Intent, routing::Task) {
    let intent = routing::Intent {
        id: id.to_owned(),
        attempt: 1,
        draft_ref: digest(&(id, &input.material_rev)),
        text_rev: input.text_rev.clone(),
        material_rev: input.material_rev.clone(),
        workspace: cwd.into(),
        target,
    };
    let task = routing::interpret(&intent, input, snapshot);
    (intent, task)
}

pub(super) enum Choice {
    Hold(Action),
    Original,
    Ready(Box<(ResourcePath, Recheck)>),
}

fn candidates(paths: &paths::Snapshot, cwd: &str) -> routing::Snapshot {
    let mut snapshot = routing::Snapshot {
        request: routing::RequestState::Fresh,
        policy: routing::Policy {
            revision: paths.revision.clone(),
            automatic: paths.automatic,
            ..Default::default()
        },
        ..Default::default()
    };
    for item in &paths.paths {
        let path = candidate(item, cwd);
        if let Some(rank) = item.priority {
            snapshot
                .policy
                .source_order
                .insert(item.path_id.clone(), rank);
        }
        if let Some(rank) = item.combination_priority {
            snapshot.policy.defaults.push(routing::Preference {
                path_ref: Some(item.path_id.clone()),
                kind: None,
                instance_id: item.instance_id.clone(),
                model: item.model.clone(),
                settings: item.settings.clone(),
                source: item.source_id.clone(),
                rank,
            });
        }
        snapshot.paths.push(path);
    }
    snapshot
}

/// Keep only the parsed requirements. Re-evaluate the same local decision
/// without probing a second Agent, copying text or exposing a fallback.
pub(super) struct Recheck {
    task: routing::Task,
    data: std::path::PathBuf,
}

impl Recheck {
    pub(super) fn validate(
        &self,
        store: &MetaStore,
        permit: &mut crate::compute::resources::Permit,
    ) -> Result<(), String> {
        let paths = paths::snapshot_for(store, &self.data, &permit.workspace)?;
        let current = candidates(&paths, permit.workspace.to_str().ok_or(CHANGED)?);
        let confirmation = permit.confirmation().map(|c| match c {
            Consent::Payment => Permission::Payment,
            Consent::External => Permission::External,
        });
        if !permit.automatic()
            || !self.task.still_selected(
                &current,
                &permit.path_id,
                &permit.path_revision,
                confirmation,
            )
        {
            return Err(CHANGED.into());
        }
        permit.competition = Some(paths.competition.ok_or(CHANGED)?);
        Ok(())
    }
}

pub(super) fn select(
    store: &MetaStore,
    data: &Path,
    cwd: &Path,
    blocks: &[Block],
    id: &str,
) -> Result<Choice, String> {
    let paths = paths::snapshot_for(store, data, cwd)?;
    if !paths.automatic {
        return Ok(Choice::Hold(Action::ManualChoice));
    }
    let cwd = cwd.to_str().ok_or(CHANGED)?;
    let mut snapshot = candidates(&paths, cwd);
    snapshot.aliases = aliases(store)?;
    snapshot.cards = cards();
    for item in &paths.paths {
        vocabulary(&mut snapshot, item);
    }
    let input = input::interpret_input(blocks);
    let (intent, task) = task(&input, Target::Automatic, cwd, id, &snapshot);
    let (winner, ask) = match routing::decide(&intent, &task, &snapshot) {
        Decision::Prepare(plan) => (plan.path_ref, None),
        Decision::Hold(Action::Confirm {
            path_ref,
            permission,
        }) => (path_ref, Some(permission)),
        Decision::Hold(action) => return Ok(Choice::Hold(action)),
        Decision::CheckOriginal(_) => return Ok(Choice::Original),
        // An explicit executor is a fixed manual request. Require the user's
        // complete selection. An automatic grant can't fill in missing parts.
        Decision::ExistingFlow(_) => return Ok(Choice::Hold(Action::ManualChoice)),
    };
    let path = paths
        .paths
        .into_iter()
        .find(|p| p.path_id == winner)
        .ok_or(CHANGED)?;
    if path_gate(&path) != ask.map_or(Gate::Allowed, Gate::Ask) {
        return Err(CHANGED.into());
    }
    Ok(Choice::Ready(Box::new((
        path,
        Recheck {
            task,
            data: data.to_owned(),
        },
    ))))
}

pub(super) fn fixed_candidate(
    agent: &str,
    current: &serde_json::Value,
    permit: Option<&crate::compute::resources::Permit>,
) -> Candidate {
    let model = permit
        .map(|p| p.model.clone())
        .or_else(|| {
            let config: super::Snapshot = serde_json::from_value(current.clone()).ok()?;
            let mut models = config.choices.into_iter().filter(|c| c.category == "model");
            let model = models.next()?;
            (model.kind == "select" && models.next().is_none()).then_some(model.value)
        })
        .unwrap_or_default();
    Candidate {
        agent_id: agent.into(),
        path_ref: permit.map_or_else(|| agent.to_owned(), |p| p.path_id.clone()),
        model,
        source: permit.and_then(|p| p.source_id.clone()).unwrap_or_default(),
        cost_bound: permit
            .and_then(|p| p.maximum.as_ref())
            .map(|c| routing::Money {
                currency: c.currency.clone(),
                minor: c.minor,
            }),
        external: permit.map(|_| true),
        ..Default::default()
    }
}

pub(super) fn fixed(
    store: &MetaStore,
    blocks: &[Block],
    cwd: &Path,
    token: &str,
    mut path: Candidate,
    permit: Option<&crate::compute::resources::Permit>,
) -> Result<(), String> {
    let cwd = cwd.to_str().ok_or(CHANGED)?;
    path.workspace = cwd.into();
    let mut snapshot = routing::Snapshot {
        aliases: aliases(store)?,
        ..Default::default()
    };
    if !path.model.is_empty() {
        snapshot.aliases.push(routing::Alias::Model(
            path.model.clone(),
            path.model.clone(),
        ));
    }
    if let Some(name) = permit.and_then(|p| p.display.as_ref()) {
        snapshot
            .aliases
            .push(routing::Alias::Source(name.clone(), path.source.clone()));
    }
    let input = input::interpret_input(blocks);
    let target = Target::Continue(path.path_ref.clone());
    snapshot.paths.push(path);
    let (_, task) = task(&input, target, cwd, token, &snapshot);
    task.allows_binding(&snapshot.paths[0])
        .then_some(())
        .ok_or_else(|| super::LIMITS.into())
}
