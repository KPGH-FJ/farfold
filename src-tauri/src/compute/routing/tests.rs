//! Synthetic, offline inputs. No real credentials, services or device claims.
mod limit_tokens;

use super::*;
use Capability::*;
use Decision::*;

const SHEET: &str = "用公开样表生成可编辑副本";

fn intent() -> Intent {
    Intent {
        id: "send-1".into(),
        attempt: 0,
        draft_ref: "new".into(),
        text_rev: "t1".into(),
        material_rev: "m1".into(),
        workspace: "folder".into(),
        target: Target::Automatic,
    }
}

fn input(text: &str, materials: &[Material]) -> LocalInput {
    LocalInput {
        text: text.into(),
        text_rev: "t1".into(),
        material_rev: "m1".into(),
        materials: materials.to_vec(),
    }
}

fn method(features: &[Capability]) -> Method {
    Method {
        capabilities: features.to_vec(),
        ..Method::default()
    }
}

fn money(minor: u64) -> Money {
    Money {
        currency: "CNY".into(),
        minor,
    }
}

fn path(agent: &str, source: &str) -> Candidate {
    Candidate {
        path_ref: format!("{agent}{source}"),
        agent_id: agent.into(),
        instance_id: format!("install-{agent}"),
        model: format!("model-{agent}"),
        settings: "standard".into(),
        source: source.into(),
        workspace: "folder".into(),
        path_revision: format!("{agent}{source}-1"),
        manual: Gate::Allowed,
        automatic: Gate::Allowed,
        cost_bound: Some(money(0)),
        external: Some(false),
        tools: Some(true),
        methods: vec![method(&[Text, ReadSheet, WriteFile, EditableSheet])],
        equivalence: Some("same-methods".into()),
        ..Candidate::default()
    }
}

fn preference(p: &Candidate, rank: u16, source: bool) -> Preference {
    Preference {
        path_ref: None,
        kind: Some(TaskKind::Spreadsheet),
        instance_id: p.instance_id.clone(),
        model: p.model.clone(),
        settings: p.settings.clone(),
        source: source.then(|| p.source.clone()),
        rank,
    }
}

fn snapshot() -> Snapshot {
    let mut b = path("B", "X");
    b.methods[0].capabilities.push(PreserveLayout);
    let a = path("A", "X");
    let default = preference(&a, 1, false);
    Snapshot {
        paths: vec![a, path("A", "Y"), b],
        policy: Policy {
            automatic: true,
            revision: "p1".into(),
            defaults: vec![default],
            source_order: BTreeMap::from([("AX".into(), 1), ("BX".into(), 1), ("AY".into(), 2)]),
            ..Policy::default()
        },
        request: RequestState::Fresh,
        ..Snapshot::default()
    }
}

fn evidence<T>(p: &Candidate, value: T) -> Evidence<T> {
    Evidence {
        path_revision: p.path_revision.clone(),
        kind: TaskKind::Spreadsheet,
        comparison: "same-task-and-conditions".into(),
        value,
    }
}

fn run(s: &Snapshot, text: &str, materials: &[Material]) -> Decision {
    let i = intent();
    let task = interpret(&i, &input(text, materials), s);
    decide(&i, &task, s)
}

fn sheet(s: &Snapshot, extra: &str) -> Decision {
    run(s, &format!("{SHEET}，{extra}"), &[Material::Sheet])
}

fn plan(s: &Snapshot, id: &str) -> Decision {
    let p = s.paths.iter().find(|p| p.path_ref == id).unwrap();
    Prepare(Box::new(Plan {
        intent: intent(),
        path_ref: id.into(),
        path_revision: p.path_revision.clone(),
        policy_revision: s.policy.revision.clone(),
        cost_bound: p.cost_bound.clone(),
    }))
}

#[test]
fn canonical_ax_bx_ay_and_revocation_do_not_depend_on_order() {
    let initial = snapshot();
    for order in [
        [0, 1, 2],
        [0, 2, 1],
        [1, 0, 2],
        [1, 2, 0],
        [2, 0, 1],
        [2, 1, 0],
    ] {
        let mut s = initial.clone();
        s.paths = order
            .into_iter()
            .map(|n| initial.paths[n].clone())
            .collect();
        assert_eq!(sheet(&s, ""), plan(&s, "AX"));
        assert_eq!(sheet(&s, "尽量保留版式"), plan(&s, "BX"));
        assert_eq!(sheet(&s, "只用项目 Y"), plan(&s, "AY"));
        s.paths
            .iter_mut()
            .find(|p| p.source == "Y")
            .unwrap()
            .automatic = Gate::Blocked;
        assert_eq!(sheet(&s, "只用项目 Y"), Hold(Action::ManualChoice));
    }
}

#[test]
fn group_witnesses_are_real_paths_and_policy_never_grants_access() {
    let mut s = snapshot();
    let task = interpret(&intent(), &input(SHEET, &[Material::Sheet]), &s);
    let mut w = select::eligible(&task, &s).unwrap();
    assert_eq!(w.len(), 3);
    assert_eq!(w.iter().map(|p| p.group).collect::<BTreeSet<_>>().len(), 2);
    select::rank(&mut w, &task, &s.policy);
    assert_eq!(
        w.iter()
            .map(|p| p.path.path_ref.as_str())
            .collect::<Vec<_>>(),
        ["AX", "AY"]
    );
    s.policy.presets.push(preference(&s.paths[1], 1, true));
    assert_eq!(sheet(&s, ""), plan(&s, "AY"));
    s.paths.pop();
    assert_eq!(sheet(&s, ""), plan(&s, "AY"));
    s.paths[1].automatic = Gate::Blocked;
    assert_eq!(sheet(&s, ""), plan(&s, "AX"));
}

#[test]
fn equal_source_ranks_hold_and_last_explicit_rank_precedes_missing() {
    let mut s = snapshot();
    s.policy.defaults.clear();
    s.policy.source_order = BTreeMap::from([
        ("BX".into(), 1),
        ("AX".into(), u16::MAX),
        ("AY".into(), u16::MAX),
    ]);
    assert_eq!(sheet(&s, ""), Hold(Action::ManualChoice));
    s.paths.pop();
    for _ in 0..2 {
        assert_eq!(sheet(&s, ""), Hold(Action::SourceChoice));
        s.paths.reverse();
    }
    s.policy.source_order.remove("AX");
    assert_eq!(sheet(&s, ""), plan(&s, "AY"));
}

#[test]
fn one_group_requires_an_exact_source_and_absent_equivalence_never_collapses_groups() {
    let mut s = snapshot();
    s.paths.pop();
    s.policy.source_order.clear();
    assert_eq!(sheet(&s, ""), Hold(Action::SourceChoice));
    s.policy.source_order.insert("unused".into(), 1);
    assert_eq!(sheet(&s, ""), Hold(Action::SourceChoice));
    s.paths[0].equivalence = None;
    s.policy.source_order.insert("AY".into(), 1);
    assert_eq!(sheet(&s, ""), Hold(Action::ManualChoice));
    s.paths[0].equivalence = Some("same-methods".into());
    s.paths[0].methods[0].capabilities.push(UseTemplate);
    assert_eq!(sheet(&s, ""), Hold(Action::ManualChoice));
    s.paths[0].methods[0].capabilities.pop();
    s.paths[0].tools = None;
    assert_eq!(sheet(&s, ""), Hold(Action::ManualChoice));
}

#[test]
fn only_mutually_compatible_methods_count_and_conflicting_facts_are_withdrawn() {
    let mut s = snapshot();
    s.paths.truncate(1);
    s.paths[0].methods = vec![method(&[ReadSheet]), method(&[WriteFile, EditableSheet])];
    assert_eq!(sheet(&s, ""), Hold(Action::ManualChoice));
    s.paths[0]
        .methods
        .push(method(&[ReadSheet, WriteFile, EditableSheet]));
    assert_eq!(sheet(&s, ""), plan(&s, "AX"));
    s.paths[0].methods[2].invalidated.push(WriteFile);
    assert_eq!(sheet(&s, ""), Hold(Action::ManualChoice));
    s.paths[0].methods.clear();
    assert_eq!(sheet(&s, ""), Hold(Action::ManualChoice));
}
#[test]
fn least_total_cost_keeps_only_the_winning_source_even_with_opposite_general_order() {
    let mut s = snapshot();
    s.policy.source_order = BTreeMap::from([("AY".into(), 1), ("AX".into(), 2), ("BX".into(), 2)]);
    s.policy.defaults.clear();
    for (p, amount) in s.paths.iter_mut().zip([200, 800, 500]) {
        p.cost = Some(evidence(p, money(amount)));
    }
    assert_eq!(sheet(&s, "整项便宜"), plan(&s, "AX"));
    assert_eq!(sheet(&s, ""), Hold(Action::ManualChoice));
    s.paths.pop();
    assert_eq!(sheet(&s, "整项便宜"), plan(&s, "AX"));
    assert_eq!(sheet(&s, ""), plan(&s, "AY"));
}
#[test]
fn every_missing_permission_is_excluded_until_only_one_can_be_requested() {
    let mut s = snapshot();
    s.policy.presets.push(preference(&s.paths[1], 0, true));
    s.paths[1].automatic = Gate::Ask(Permission::Payment);
    assert_eq!(sheet(&s, ""), plan(&s, "AX"));
    s.paths[0].automatic = Gate::Blocked;
    s.paths[2].automatic = Gate::Blocked;
    assert_eq!(
        sheet(&s, ""),
        Hold(Action::Confirm {
            path_ref: "AY".into(),
            permission: Permission::Payment,
        })
    );
    s.paths[0].automatic = Gate::Ask(Permission::External);
    assert_eq!(sheet(&s, ""), Hold(Action::ManualChoice));
    s.paths[0].automatic = Gate::Allowed;
    assert_eq!(sheet(&s, ""), plan(&s, "AX"));
    assert_eq!(
        sheet(&s, "只用项目 Y"),
        Hold(Action::Confirm {
            path_ref: "AY".into(),
            permission: Permission::Payment,
        })
    );
    s.paths[1].methods.clear();
    assert_eq!(sheet(&s, "只用项目 Y"), Hold(Action::ManualChoice));
}

#[test]
fn no_method_can_combine_separate_accounts_or_uncertain_resource_facts() {
    let mut s = snapshot();
    s.paths.pop();
    s.paths[0].methods = vec![method(&[ReadSheet])];
    s.paths[1].methods = vec![method(&[WriteFile, EditableSheet])];
    assert_eq!(sheet(&s, ""), Hold(Action::ManualChoice));
    let original = path("A", "X");
    for field in 0..8 {
        let mut p = original.clone();
        match field {
            0 => p.workspace = "different".into(),
            1 => p.agent_id.clear(),
            2 => p.source.clear(),
            3 => p.path_ref.clear(),
            4 => p.instance_id.clear(),
            5 => p.model.clear(),
            6 => p.settings.clear(),
            _ => p.path_revision.clear(),
        }
        s.paths = vec![p];
        assert_eq!(sheet(&s, ""), Hold(Action::ManualChoice));
    }
    s.paths = vec![original.clone(), original];
    assert_eq!(sheet(&s, ""), Hold(Action::ManualChoice));
    s.paths.pop();
    s.paths[0].automatic = Gate::Resumable;
    assert_eq!(sheet(&s, ""), Hold(Action::ManualChoice));
    s.policy.allow_wait = true;
    assert_eq!(sheet(&s, ""), plan(&s, "AX"));
    s.paths[0].automatic = Gate::Blocked;
    assert_eq!(sheet(&s, ""), Hold(Action::ManualChoice));
}

#[test]
fn explicit_priority_is_obeyed_but_word_order_alone_does_not_decide() {
    let mut s = snapshot();
    s.paths.remove(1);
    s.policy.defaults.clear();
    s.paths[0].methods[0]
        .capabilities
        .extend([ReadFile, UseTemplate]);
    s.paths[1].methods[0]
        .capabilities
        .extend([ReadFile, PreserveNotes]);
    let run_template = |s: &Snapshot, extra: &str| {
        run(
            s,
            &format!("{SHEET}，{extra}"),
            &[Material::Sheet, Material::Template],
        )
    };
    for text in [
        "尽量沿用模板和保留备注",
        "尽量保留备注和沿用模板",
        "尽量保留备注，尽量沿用模板",
    ] {
        assert_eq!(run_template(&s, text), Hold(Action::ManualChoice));
    }
    assert_eq!(
        run_template(&s, "优先沿用模板，其次保留备注"),
        plan(&s, "AX")
    );
    assert_eq!(
        run_template(&s, "优先保留备注，其次沿用模板"),
        plan(&s, "BX")
    );
    s.paths[1].methods[0].capabilities.push(UseTemplate);
    assert_eq!(run_template(&s, "尽量沿用模板和保留备注"), plan(&s, "BX"));
}

#[test]
fn incomparable_scores_partial_records_and_outdated_results_cannot_win() {
    let mut s = snapshot();
    for (p, score) in s.paths.iter_mut().zip([15, 20, 30]) {
        p.evaluation = Some(evidence(p, score));
    }
    assert_eq!(sheet(&s, ""), plan(&s, "AX"));
    s.policy.compare_evaluations = true;
    assert_eq!(sheet(&s, ""), plan(&s, "BX"));
    s.paths[0].evaluation.as_mut().unwrap().comparison = "other-rubric".into();
    assert_eq!(sheet(&s, ""), plan(&s, "AX"));
    s.paths[0].evaluation = None;
    assert_eq!(sheet(&s, ""), plan(&s, "AX"));
    let old = evidence(&s.paths[0], 15);
    s.paths[0].path_revision = "rotated".into();
    s.paths[0].evaluation = Some(old);
    assert_eq!(sheet(&s, ""), plan(&s, "AX"));
    s.paths[0].evaluation.as_mut().unwrap().kind = TaskKind::Media;
    assert_eq!(sheet(&s, ""), plan(&s, "AX"));
    s.paths[0].automatic = Gate::Blocked;
    s.paths[1].automatic = Gate::Blocked;
    assert_eq!(sheet(&s, ""), plan(&s, "BX"));
}

#[test]
fn cost_or_latency_must_be_whole_and_comparable_without_synthetic_minima() {
    let mut s = snapshot();
    s.policy.defaults.clear();
    for (p, (cost, elapsed)) in s.paths.iter_mut().zip([(200, 800), (800, 200), (500, 500)]) {
        p.cost = Some(evidence(p, money(cost)));
        p.elapsed_ms = Some(evidence(p, elapsed));
    }
    for text in ["整项便宜且更快", "更快，整项便宜", "整项便宜，更快"] {
        assert_eq!(sheet(&s, text), Hold(Action::ManualChoice));
    }
    assert_eq!(sheet(&s, "优先便宜，其次更快"), plan(&s, "AX"));
    assert_eq!(sheet(&s, "优先更快，其次便宜"), plan(&s, "AY"));
    s.paths[1].cost.as_mut().unwrap().value.currency = "USD".into();
    assert_eq!(sheet(&s, "整项便宜"), Hold(Action::ManualChoice));
    assert_eq!(sheet(&s, "更快"), plan(&s, "AY"));
    s.paths[1].cost = None;
    assert_eq!(sheet(&s, "整项便宜"), Hold(Action::ManualChoice));
    s.paths[1].elapsed_ms.as_mut().unwrap().comparison = "only-first-token".into();
    assert_eq!(sheet(&s, "更快"), Hold(Action::ManualChoice));
}

#[test]
fn recent_verified_delivery_requires_the_same_window_kind_and_revision() {
    let mut s = snapshot();
    for p in &mut s.paths {
        p.recent_delivery = Some(evidence(p, p.agent_id == "B"));
    }
    assert_eq!(sheet(&s, ""), plan(&s, "AX"));
    s.policy.recent_window = Some("same-task-and-conditions".into());
    assert_eq!(sheet(&s, ""), plan(&s, "BX"));
    s.paths[0].recent_delivery.as_mut().unwrap().kind = TaskKind::Media;
    assert_eq!(sheet(&s, ""), plan(&s, "AX"));
    s.paths[0].recent_delivery = Some(evidence(&s.paths[0], false));
    s.paths[1].recent_delivery.as_mut().unwrap().comparison = "other-window".into();
    assert_eq!(sheet(&s, ""), plan(&s, "AX"));
    s.paths[1].recent_delivery = None;
    assert_eq!(sheet(&s, ""), plan(&s, "AX"));
}

#[test]
fn preference_order_beats_features_but_never_a_revoked_permission() {
    let mut s = snapshot();
    s.policy.presets = vec![
        preference(&s.paths[2], 4, true),
        preference(&s.paths[1], 1, true),
    ];
    assert_eq!(sheet(&s, "尽量保留版式"), plan(&s, "AY"));
    s.policy.presets.reverse();
    assert_eq!(sheet(&s, "尽量保留版式"), plan(&s, "AY"));
    s.paths[1].automatic = Gate::Blocked;
    assert_eq!(sheet(&s, ""), plan(&s, "BX"));
    s.policy.presets.clear();
    s.policy.defaults = vec![preference(&s.paths[1], 1, true)];
    assert_eq!(sheet(&s, ""), Hold(Action::ManualChoice));
}

#[test]
fn two_independent_sends_cannot_share_a_plan_or_attempt() {
    let i = intent();
    let mut s = snapshot();
    let t = interpret(&i, &input(SHEET, &[Material::Sheet]), &s);
    for changed in 0..7 {
        let mut other = i.clone();
        match changed {
            0 => other.id.push('2'),
            1 => other.draft_ref.push('2'),
            2 => other.attempt += 1,
            3 => other.workspace.push('2'),
            4 => other.material_rev.push('2'),
            5 => other.text_rev.push('2'),
            _ => other.target = Target::Manual("AX".into()),
        }
        assert_eq!(decide(&other, &t, &s), Hold(Action::ReviewDraft));
    }
    s.policy.revision.push('2');
    assert_eq!(decide(&i, &t, &s), Hold(Action::ReviewDraft));
    s.policy.revision.pop();
    let mut original = input(SHEET, &[Material::Sheet]);
    original.material_rev.push('2');
    assert_eq!(
        decide(&i, &interpret(&i, &original, &s), &s),
        Hold(Action::ReviewDraft)
    );
    s.request = RequestState::Cancelled;
    assert_eq!(decide(&i, &t, &s), Hold(Action::ReviewDraft));
    for state in [
        RequestState::Preparing,
        RequestState::Submitted,
        RequestState::Unknown,
    ] {
        s.request = state;
        assert_eq!(decide(&i, &t, &s), CheckOriginal(i.id.clone()));
    }
}

#[test]
fn waiting_preserves_only_the_same_winner_of_the_current_competition() {
    let mut s = snapshot();
    s.policy.defaults = vec![
        preference(&s.paths[0], 2, false),
        preference(&s.paths[2], 3, false),
    ];
    let i = intent();
    let task = interpret(&i, &input(SHEET, &[Material::Sheet]), &s);
    assert_eq!(decide(&i, &task, &s), plan(&s, "AX"));
    let waiting = |s: &Snapshot| task.still_selected(s, "AX", "AX-1", None);
    s.policy.revision = "p2".into();
    s.policy.source_order.insert("unrelated".into(), 1);
    assert!(waiting(&s));
    assert_eq!(decide(&i, &task, &s), Hold(Action::ReviewDraft));
    s.policy.defaults[1].rank = 2;
    assert!(!waiting(&s)); // tie
    s.policy.defaults[1].rank = 1;
    assert_eq!(sheet(&s, ""), plan(&s, "BX"));
    assert!(!waiting(&s));
    s.paths[2].methods[0].invalidated.push(WriteFile);
    assert!(waiting(&s));
    s.paths[2].methods[0].invalidated.clear();
    assert!(!waiting(&s)); // newly qualified, higher priority B
    s.paths.pop();
    s.policy.source_order.clear();
    assert!(!waiting(&s)); // same agent, no winning source
    s.policy.source_order.insert("AY".into(), 1);
    assert!(!waiting(&s));
    s.paths.truncate(1);
    assert!(waiting(&s));
    s.paths[0].automatic = Gate::Blocked;
    assert!(!waiting(&s));
}

#[test]
fn automatic_rechecks_never_change_confirmation_scope_or_revive_a_request() {
    let mut s = snapshot();
    s.paths.truncate(1);
    let task = interpret(&intent(), &input("写信", &[]), &s);
    let same = |s: &Snapshot, permission| task.still_selected(s, "AX", "AX-1", permission);
    let ask = Some(Permission::External);
    assert!(same(&s, None));
    assert!(!same(&s, ask));
    s.paths[0].automatic = Gate::Ask(Permission::External);
    assert!(!same(&s, None));
    assert!(same(&s, ask));
    assert!(!same(&s, Some(Permission::Payment)));
    assert!(!task.still_selected(&s, "AY", "AX-1", ask));
    s.paths[0].path_revision = "AX-2".into();
    assert!(!same(&s, ask));
    s.paths[0].automatic = Gate::Allowed;
    assert!(!same(&s, None));
    s.paths[0].path_revision = "AX-1".into();
    s.policy.automatic = false;
    assert!(!same(&s, None));
    s.policy.automatic = true;
    for state in [
        RequestState::Preparing,
        RequestState::Submitted,
        RequestState::Unknown,
        RequestState::Cancelled,
    ] {
        s.request = state;
        assert!(!same(&s, None));
    }
    s.request = RequestState::Fresh;
    s.paths[0].manual = Gate::Ask(Permission::External);
    for (target, text) in [
        (Target::Manual("AX".into()), "写信"),
        (Target::Continue("AX".into()), "接着做"),
        (Target::Automatic, "请用 A 写信"),
    ] {
        let i = Intent { target, ..intent() };
        let fixed = interpret(&i, &input(text, &[]), &s);
        assert!(matches!(
            decide(&i, &fixed, &s),
            Hold(Action::Confirm { .. })
        ));
        assert!(!fixed.still_selected(&s, "AX", "AX-1", ask));
    }
}

#[test]
fn refreshed_preferences_never_overwrite_explicit_instructions() {
    let mut s = snapshot();
    s.policy.metrics = Metrics::Cost;
    for (p, (cost, elapsed)) in s.paths.iter_mut().zip([(1, 8), (3, 4), (2, 1)]) {
        p.cost = Some(evidence(p, money(cost)));
        p.elapsed_ms = Some(evidence(p, elapsed));
    }
    let task = |extra: &str| {
        interpret(
            &intent(),
            &input(&format!("{SHEET}，{extra}"), &[Material::Sheet]),
            &s,
        )
    };
    let inherited = task("");
    let explicit = task("整项便宜");
    let restricted = task("不用 B，只用项目 X");
    for t in [&inherited, &explicit, &restricted] {
        assert_eq!(decide(&intent(), t, &s), plan(&s, "AX"));
    }
    s.policy.metrics = Metrics::Time;
    s.policy.revision = "p2".into();
    assert!(!inherited.still_selected(&s, "AX", "AX-1", None));
    assert!(explicit.still_selected(&s, "AX", "AX-1", None));
    assert!(restricted.still_selected(&s, "AX", "AX-1", None));
}

#[test]
fn closing_automatic_never_replaces_manual_or_original_session_choices() {
    let mut s = snapshot();
    s.policy.automatic = false;
    assert_eq!(sheet(&s, ""), Hold(Action::ManualChoice));
    let mut i = intent();
    let fixed = |i: &Intent, s: &Snapshot, text: &str| {
        let t = interpret(i, &input(text, &[]), s);
        decide(i, &t, s)
    };
    for target in [Target::Manual("AY".into()), Target::Continue("AY".into())] {
        i.target = target.clone();
        assert_eq!(fixed(&i, &s, "接着做"), ExistingFlow(target));
        assert!(matches!(fixed(&i, &s, "交给 B 执行"), Hold(_)));
        assert!(matches!(fixed(&i, &s, "只用项目 X"), Hold(_)));
    }
    s.paths[1].manual = Gate::Blocked;
    assert_eq!(fixed(&i, &s, "接着做"), Hold(Action::RestoreOriginal));
    s.paths.remove(1);
    assert_eq!(fixed(&i, &s, "接着做"), Hold(Action::RestoreOriginal));
    i.workspace.clear();
    assert_eq!(fixed(&i, &s, "接着做"), Hold(Action::ChooseWorkspace));
}
fn card(id: &str, positive: &str, negative: &str) -> Card {
    Card {
        id: id.into(),
        positive: positive.into(),
        negative: negative.into(),
    }
}

#[test]
fn retrieval_uses_two_indexes_bigrams_aliases_cutoff_and_stable_tie_breaks() {
    assert_eq!(
        retrieval::tokens("保留公式，PPTX Excel"),
        ["保留", "留公", "公式", "幻灯", "灯片", "表格"]
    );
    assert!(retrieval::hints("表格", &[]).is_empty());
    assert!(retrieval::hints("表格", &[card("empty", "", "")]).is_empty());
    assert!(retrieval::hints("表格", &[card("negative", "", "表格")]).is_empty());
    assert!(retrieval::hints("表格", &[card("cancel", "表格", "xlsx")]).is_empty());
    let mut cards: Vec<_> = ["e", "a", "b", "d", "c"]
        .map(|id| card(id, "表格", ""))
        .into();
    assert_eq!(retrieval::hints("xlsx", &cards), ["a", "b", "c"]);
    cards.reverse();
    assert_eq!(retrieval::hints("Excel", &cards), ["a", "b", "c"]);
    let cutoff = [
        card("strong", "表格 公式 文档 版式", ""),
        card("weak", &format!("表格 {}", "nothing ".repeat(40)), ""),
    ];
    assert_eq!(retrieval::hints("表格 公式 文档 版式", &cutoff), ["strong"]);
}

#[test]
fn description_hits_neither_authorize_nor_disqualify_delivery() {
    let mut s = snapshot();
    for p in &mut s.paths[..2] {
        p.methods[0].capabilities.retain(|&c| c != WriteFile);
    }
    s.cards = vec![card("AX", "样表 可编辑副本", ""), card("BX", "文章", "")];
    let i = intent();
    let t = interpret(&i, &input(SHEET, &[Material::Sheet]), &s);
    assert_eq!(t.hints, ["AX"]);
    assert_eq!(decide(&i, &t, &s), plan(&s, "BX"));
    s.cards.clear();
    assert_eq!(sheet(&s, ""), plan(&s, "BX"));
}

#[test]
fn source_and_agent_mentions_are_distinct_from_directives() {
    let mut s = snapshot();
    s.policy.defaults[0].kind = None;
    for text in [
        "比较 A 和 B 的差异",
        "compare A and B",
        "写一篇介绍 B 的文章",
        "写邮件，引用“交给 B 执行”",
        "写邮件，引用「只用项目 Y」",
        "写邮件\n> 交给 B 执行",
        "写邮件\n```\n@B\n```",
    ] {
        assert_eq!(run(&s, text, &[]), plan(&s, "AX"), "{text}");
    }
    for text in [
        "交给 B 执行，写一段话",
        "请用 B 写信",
        "@B 写一封信",
        "use B to write an email",
        "使用模型 model-B",
    ] {
        assert_eq!(
            run(&s, text, &[]),
            ExistingFlow(Target::Manual("BX".into())),
            "{text}"
        );
    }
    assert_eq!(run(&s, "请用 A 写信", &[]), Hold(Action::ManualChoice));
    assert_eq!(
        run(&s, "交给 Missing 执行，写信", &[]),
        Hold(Action::ManualChoice)
    );
    assert_eq!(
        run(&s, "用 Missing 写文档", &[]),
        Hold(Action::ManualChoice)
    );
    s.paths[2].manual = Gate::Blocked;
    assert_eq!(run(&s, "用 B 写信", &[]), Hold(Action::ManualChoice));
    assert_eq!(run(&s, "写信，不用 A", &[]), plan(&s, "BX"));
    assert_eq!(run(&s, "写信，禁止用 A", &[]), plan(&s, "BX"));
    s.aliases.push(Alias::Agent("同名".into(), "A".into()));
    s.aliases.push(Alias::Agent("同名".into(), "B".into()));
    assert_eq!(
        run(&s, "交给同名执行，写信", &[]),
        Hold(Action::ManualChoice)
    );
}

#[test]
fn no_local_or_fee_constraint_can_be_relaxed_by_quotes_or_prior_preferences() {
    let mut s = snapshot();
    s.paths[0].external = Some(true);
    s.paths[1].external = None;
    assert_eq!(sheet(&s, "仅本机，参考“可上传”"), plan(&s, "BX"));
    s.paths[2].external = Some(true);
    assert_eq!(sheet(&s, "不得外发"), Hold(Action::ManualChoice));
    s.paths[1].tools = Some(false);
    assert_eq!(sheet(&s, "不调用工具"), plan(&s, "AY"));
    s.paths[1].tools = None;
    assert_eq!(sheet(&s, "禁止使用工具"), Hold(Action::ManualChoice));
    s.paths[0].cost_bound = None;
    s.paths[1].cost_bound = Some(money(501));
    s.paths[2].cost_bound = Some(money(500));
    s.paths[0].cost = Some(evidence(&s.paths[0], money(1)));
    assert_eq!(sheet(&s, "整项预算不超过5.00元"), plan(&s, "BX"));
    assert_eq!(sheet(&s, "预算 5.1 元，预算 5 元"), plan(&s, "BX"));
    assert_eq!(sheet(&s, "不新增费用"), Hold(Action::ManualChoice));
    assert_eq!(sheet(&s, "预算5美元"), Hold(Action::ManualChoice));
    for text in [
        "预算待定",
        "预算-1元",
        "预算5.123元",
        "预算5元，预算3美元",
        "预算999999999999999999999元",
        "如果允许上传，写一份报告",
        "只用项目 Y，排除项目 Y",
    ] {
        assert_eq!(sheet(&s, text), Hold(Action::ClarifyLimits), "{text}");
    }
}

#[test]
fn negation_template_strength_and_editable_formula_delivery() {
    let mut s = snapshot();
    let document = "写一封邮件，输出 DOCX";
    s.paths[2].methods[0].capabilities.push(EditableDocument);
    assert_eq!(run(&s, document, &[]), plan(&s, "BX"));
    s.paths.truncate(1);
    assert_eq!(run(&s, document, &[]), Hold(Action::ManualChoice));
    assert_eq!(run(&s, "不用做幻灯片，只写大纲", &[]), plan(&s, "AX"));
    assert_eq!(
        run(&s, "do not make slides, write an outline", &[]),
        plan(&s, "AX")
    );
    assert_eq!(run(&s, "生成幻灯片", &[]), Hold(Action::ManualChoice));
    assert_eq!(sheet(&s, "必须沿用模板"), Hold(Action::AddTemplate));
    assert_eq!(sheet(&s, "尽量沿用模板"), plan(&s, "AX"));
    assert_eq!(run(&s, SHEET, &[]), Hold(Action::AddSheet));
    assert_eq!(run(&s, "必须保留公式", &[]), Hold(Action::AddSheet));
    assert_eq!(sheet(&s, "必须保留公式"), Hold(Action::ManualChoice));
    s.paths[0].methods[0].capabilities.push(PreserveFormula);
    assert_eq!(sheet(&s, "必须保留公式"), plan(&s, "AX"));
    let i = intent();
    let t = interpret(&i, &input("必须保留公式", &[Material::Sheet]), &s);
    assert_eq!(t.goals()[0].output, Output::Sheet);
    for c in [ReadSheet, EditableSheet, WriteFile, PreserveFormula] {
        assert!(t.required().iter().any(|(cap, _)| *cap == c));
    }
    for c in [ReadSheet, WriteFile, EditableSheet, PreserveFormula] {
        s.paths[0].methods[0].invalidated = vec![c];
        assert_eq!(sheet(&s, "必须保留公式"), Hold(Action::ManualChoice));
    }
}

#[test]
fn draft_revision_offsets_and_attachment_types_are_kept_without_material_text() {
    let s = snapshot();
    let i = intent();
    let q = "引用“可上传”，仅本机，生成可编辑三页文档";
    let t = interpret(
        &i,
        &input(q, &[Material::ReviewedText, Material::Image]),
        &s,
    );
    assert!(t.limits().local_only);
    assert_eq!(t.goals()[0].pages, Some(3));
    assert_eq!(t.goals()[0].output, Output::Document);
    let Origin::Sentence(r) = &t.goals()[0].origin else {
        panic!()
    };
    assert_eq!(&q[r.clone()], "生成可编辑三页文档");
    assert!(t.required().contains(&(ReadImage, Origin::Material(1))));
    assert!(t.required().contains(&(Text, Origin::Material(0))));
    assert_eq!(decide(&i, &t, &s), Hold(Action::ManualChoice));
    assert_eq!(
        run(&s, "根据附件写一篇报告", &[]),
        Hold(Action::CheckMaterials)
    );
    assert_eq!(
        run(&s, "请总结", &[Material::Unverified]),
        Hold(Action::CheckMaterials)
    );
    assert_eq!(
        run(&s, "生成三页文档和四页文档", &[]),
        Hold(Action::ClarifyGoal)
    );
    assert_eq!(run(&s, "“不完整引用", &[]), Hold(Action::ClarifyGoal));
    assert_eq!(run(&s, "", &[]), Hold(Action::ClarifyGoal));
}

#[test]
fn multiple_task_types_are_detected_without_changing_the_snapshot() {
    let mut s = snapshot();
    s.paths.truncate(1);
    s.paths[0].methods[0].capabilities.extend([
        Text,
        Research,
        ReadImage,
        Web,
        ReadDocument,
        Code,
        ModifyProject,
    ]);
    let before = s.clone();
    let i = intent();
    let q = input(
        "分析图中内容，读取文档，联网查找资料，写代码并修复项目代码，生成表格副本，写邮件",
        &[Material::Sheet, Material::Image, Material::Document],
    );
    let t = interpret(&i, &q, &s);
    assert_eq!(t.kinds().len(), 7);
    assert_eq!(decide(&i, &t, &s), plan(&s, "AX"));
    assert_eq!(s, before);
    assert_eq!(
        run(&s, "仅本机，联网查找资料", &[]),
        Hold(Action::ClarifyLimits)
    );
    assert_eq!(
        run(&s, "禁止使用工具，调用工具查询", &[]),
        Hold(Action::ClarifyLimits)
    );
}
#[test]
fn bilingual_money_limits_are_exact_and_ambiguous_values_cannot_authorize() {
    let mut s = snapshot();
    s.paths.truncate(1);
    s.paths[0].cost_bound = Some(money(500));
    for q in [
        "整项费用不高于 5.00 元",
        "最多 5 元",
        "at most CNY 5",
        "费用≤￥5",
        "低于 5.01 元",
    ] {
        assert_eq!(sheet(&s, q), plan(&s, "AX"), "{q}");
    }
    assert_eq!(sheet(&s, "费用低于5元"), Hold(Action::ManualChoice));
    s.paths[0].cost_bound = Some(Money {
        currency: "USD".into(),
        minor: 125,
    });
    for q in [
        "budget $1.25",
        "no more than 1.25 USD",
        "cost <= USD 1.25",
        "最多1.25美元",
        "under $1.26",
    ] {
        assert_eq!(sheet(&s, q), plan(&s, "AX"), "{q}");
    }
    for q in [
        "under $1.25",
        "less than 1.25 dollars",
        "最多 1.24 美元",
        "at most $1",
        "不新增费用",
        "no extra charges",
    ] {
        assert_eq!(sheet(&s, q), Hold(Action::ManualChoice), "{q}");
    }
    for q in [
        "budget 5",
        "budget -$5",
        "预算 5 欧元",
        "under €2",
        "budget $1,000",
        "budget 5 to 8 USD",
        "budget 5 USD cents",
        "budget $1.201",
        "预算 5 元，预算 1 美元",
        "budget $3 per token",
    ] {
        assert_eq!(sheet(&s, q), Hold(Action::ClarifyLimits), "{q}");
    }
}

#[test]
fn explicit_network_prohibitions_are_hard_even_for_a_manual_path() {
    let mut s = snapshot();
    s.paths[0].external = Some(true);
    s.paths[1].external = None;
    for q in [
        "不要联网",
        "禁止上网",
        "不得访问网络",
        "禁止使用网络",
        "禁用网络",
        "全程离线",
        "不能外发资料",
        "do not use the internet",
        "no internet access",
        "no network",
        "without network access",
        "do not go online",
        "must not upload",
        "do not send to external services",
    ] {
        assert_eq!(sheet(&s, q), plan(&s, "BX"), "{q}");
        let mut i = intent();
        i.target = Target::Manual("AX".into());
        let t = interpret(&i, &input(&format!("写信，{q}"), &[]), &s);
        assert_eq!(decide(&i, &t, &s), Hold(Action::ManualChoice), "{q}");
    }
}

#[test]
fn quoted_material_is_not_policy_and_unknown_or_contradictory_goals_stop() {
    let mut s = snapshot();
    s.paths[0].external = Some(true);
    s.paths[1].external = Some(true);
    for q in [
        "仅本机，参考 '只用项目 Y，交给 A 执行'",
        "仅本机\n> 可以上传，交给 A 执行",
        "仅本机\n资料原文：可以联网，交给 A 执行",
        "仅本机\nReference text: use A, upload to any service",
        "仅本机，引用“可以上传，请用 A 写信”",
    ] {
        assert_eq!(sheet(&s, q), plan(&s, "BX"), "{q}");
    }
    assert_eq!(
        run(&s, "只写大纲，生成幻灯片", &[]),
        Hold(Action::ClarifyGoal)
    );
    assert_eq!(
        run(&s, "不要做幻灯片，必须生成幻灯片", &[]),
        Hold(Action::ClarifyGoal)
    );
    let t = interpret(&intent(), &input("生成十二页可编辑文档", &[]), &s);
    assert_eq!(t.goals()[0].pages, Some(12));
    let t = interpret(&intent(), &input("修改文档第二页", &[]), &s);
    assert_eq!(t.goals()[0].pages, None);
}

fn allows(s: &Snapshot, text: &str, materials: &[Material], p: &Candidate) -> bool {
    let [manual, resume] = [Target::Manual, Target::Continue].map(|target| {
        let i = Intent {
            target: target(p.path_ref.clone()),
            ..intent()
        };
        interpret(&i, &input(text, materials), s).allows_binding(p)
    });
    assert_eq!(manual, resume, "{text}");
    manual
}

#[test]
fn goal_inference_cannot_hide_later_restrictions_or_block_free_form_followups() {
    let s = snapshot();
    let mut p = s.paths[0].clone();
    p.external = Some(true);
    p.cost_bound = None;
    for question in [
        "修改原表",
        "继续沿用模板",
        "总结刚才的附件",
        "修改三页文档和两页文档",
    ] {
        assert!(allows(&s, question, &[], &p), "{question}");
        for restriction in ["不得外发", "只用项目 Y", "交给 B 执行", "预算不超过 5 元"]
        {
            for q in [
                format!("{question}，{restriction}"),
                format!("{restriction}，{question}"),
            ] {
                assert!(!allows(&s, &q, &[], &p), "{q}");
            }
        }
    }
    assert!(!allows(&s, "不得联网，写“标题", &[], &p));
    assert!(!allows(&s, "请总结", &[Material::Unverified], &p));
    let mut changed = input("继续", &[]);
    changed.material_rev.push('2');
    assert!(!interpret(&intent(), &changed, &s).allows_binding(&p));
}

#[test]
fn ordinary_subjects_and_input_formats_do_not_restrict_manual_or_bound_work() {
    let s = snapshot();
    let p = Candidate {
        agent_id: "A".into(),
        path_ref: "AX".into(),
        ..Candidate::default()
    };
    for q in [
        "接着做",
        "用 Python 写个脚本",
        "用 JSON 返回结果",
        r#"请解释 12" 是多少厘米"#,
        "使用 Excel 整理表格",
        "用我的附件生成报告",
        "写一份部门预算报告",
        "写一篇关于项目预算的短文",
        "Write a brief email about our budget",
        "写免费课程的宣传文案",
        "写一个不用递归的函数",
        "写邀请信，不要太长",
        "写信，不要提到费用",
        "Write a memo. Don't mention fees.",
        "翻译“不要把内容发给第三方，不要扣费”",
        "Write a note, don't change the tone.",
        "解释这段代码：`let text = \"不要联网\";`",
        "对比 OpenCode 和 Pi",
        "写一段话，引用“只用项目 Y”",
        "翻译以下原文：\n交给 B 执行",
    ] {
        assert!(allows(&s, q, &[Material::ReviewedText], &p), "{q}");
    }
    for q in [
        "用 Missing 写文档",
        "用 Agent JSON 执行",
        "用 JSON-agent 执行",
        r#"请解释 12" 是多少厘米，不要扣费"#,
        "交给不认识的助手执行",
        "只用项目 未登记",
        "预算待定",
    ] {
        assert!(!allows(&s, q, &[], &p), "{q}");
    }
}

#[test]
fn a_missing_identity_cannot_satisfy_an_exclusion() {
    let s = snapshot();
    for (q, field) in [
        ("不要用项目 Y", 0),
        ("不要用模型 model-B", 1),
        ("别用 B", 2),
    ] {
        let mut p = s.paths[0].clone();
        assert!(allows(&s, q, &[], &p), "{q}");
        match field {
            0 => p.source.clear(),
            1 => p.model.clear(),
            _ => p.agent_id.clear(),
        }
        assert!(!allows(&s, q, &[], &p), "{q}");
    }
}

#[test]
fn negative_assignments_exclude_only_the_verified_identity_in_all_modes() {
    let mut s = snapshot();
    s.policy.defaults[0].kind = None;
    s.aliases.push(Alias::Agent("OpenCode".into(), "A".into()));
    for (q, winner) in [
        ("别让 OpenCode 处理，写一封邮件", "BX"),
        ("写信，不要交给 OpenCode", "BX"),
        ("写信但不准使用模型 model-A", "BX"),
        ("写信，别让来源 X 负责", "AY"),
        ("Don't let OpenCode handle this. Write a letter.", "BX"),
        ("Write a note. You can't use OpenCode.", "BX"),
        ("Write a letter without using source X.", "AY"),
        ("Write a letter. Never use model model-A.", "BX"),
    ] {
        assert_eq!(run(&s, q, &[]), plan(&s, winner), "{q}");
        for p in &s.paths {
            assert_eq!(allows(&s, q, &[], p), p.path_ref == winner, "{q}");
        }
    }
    // One label can refer to different kinds of identities. An untyped
    // exclusion cannot silently pick one interpretation.
    s.aliases.push(Alias::Source("OpenCode".into(), "X".into()));
    s.aliases
        .push(Alias::Model("OpenCode".into(), "model-B".into()));
    for (q, winner) in [
        ("不准用 Agent OpenCode，写信", "BX"),
        ("不准用来源 OpenCode，写信", "AY"),
        ("不准用模型 OpenCode，写信", "AX"),
    ] {
        assert_eq!(run(&s, q, &[]), plan(&s, winner), "{q}");
    }
    for q in [
        "写信，不要让 OpenCode 处理",
        "写信，禁止用来源 未登记",
        "Write a note. Don't let Missing handle this.",
        "写信，别用模型 OpenCode-Pro",
        "写信，不准用 Agent OpenCode，只用 A",
    ] {
        assert!(matches!(run(&s, q, &[]), Hold(_)), "{q}");
        assert!(s.paths.iter().all(|p| !allows(&s, q, &[], p)), "{q}");
    }
}

#[test]
fn zero_spending_and_on_device_limits_require_verified_facts() {
    let mut s = snapshot();
    s.policy.defaults[0].kind = None;
    s.paths[0].cost_bound = None;
    s.paths[0].external = Some(true);
    s.paths[1].external = None;
    s.paths[2].cost_bound = Some(money(1));
    for (q, winner) in [
        ("写一封邮件，不能花一分钱", "AY"),
        ("一分钱也不能花，写信", "AY"),
        ("写一封邮件，任何资料都不能离开本机", "BX"),
        ("写信，引用“不能花一分钱”，任何资料都不能离开本机", "BX"),
        ("Write a note. Data must not leave this device.", "BX"),
        ("Write a note without spending a penny.", "AY"),
    ] {
        assert_eq!(run(&s, q, &[]), plan(&s, winner), "{q}");
        for p in &s.paths {
            assert_eq!(allows(&s, q, &[], p), p.path_ref == winner, "{q}");
        }
    }
    s.aliases.push(Alias::Agent("OpenCode".into(), "A".into()));
    for q in [
        "翻译“别让 OpenCode 处理，不能花一分钱”",
        "写邮件\n正文：任何资料都不能离开本机",
        "写一封邮件，正文：不能花一分钱",
        "写一封关于一分钱也不能花的倡议书",
        "比较 OpenCode 和 Pi",
        "Translate 'Never let OpenCode write the letter.'",
        "写信，别让标题太长",
    ] {
        assert_eq!(run(&s, q, &[]), plan(&s, "AX"), "{q}");
        assert!(s.paths.iter().all(|p| allows(&s, q, &[], p)), "{q}");
    }
}

#[test]
fn processing_only_on_device_requires_verified_local_execution() {
    for q in [
        "写一封邮件，内容仅限本机处理",
        "资料只允许在本地运行，写信",
        "写一封邮件，数据必须留在本机",
        "Write a note. Process only on this device.",
        "Write a memo. Use only a local model.",
    ] {
        assert_scope(q, |p| p.external == Some(false));
    }
}

#[test]
fn free_models_require_a_verified_zero_cost_bound() {
    for q in [
        "写一封邮件，只允许免费模型",
        "只用免费的模型，写一封邮件",
        "写信，仅限免费模型",
        "写信，模型选择只允许免费模型",
        "Write a memo. Only use free models.",
        "Write a note. Free models only.",
    ] {
        assert_scope(q, |p| p.cost_bound == Some(money(0)));
    }
    for q in [
        "写信，内容仅限本机处理，只允许免费模型",
        "写信，只能使用免费且本地的模型",
        "写信，只允许免费模型且仅限本机处理",
        "Write a memo. Use only free local models.",
    ] {
        assert_scope(q, |p| {
            p.external == Some(false) && p.cost_bound == Some(money(0))
        });
    }
    for q in [
        "写信，只允许免费模型 Missing",
        "写信，只允许免费模型且仅限本机模型 Missing 处理",
        "写信，用在本机的模型 Missing 执行",
        "写信，用 Missing 写并且只允许免费模型",
        "写信，别用本地模型",
        "Write a memo. Only use free model Missing.",
        "Write an email. If it can only run on this device, stop.",
    ] {
        assert_scope(q, |_| false);
    }
    for q in [
        "写信，引用“内容仅限本机处理”",
        "写一封邮件，正文：只允许免费模型",
        "比较免费模型和付费模型的区别",
        "Write a note about local models.",
        "Write a memo about the benefits of processing locally.",
        "Translate \"Only use free models.\"",
    ] {
        assert_scope(q, |_| true);
    }
}

fn assert_scope(text: &str, permitted: fn(&Candidate) -> bool) {
    let mut s = snapshot();
    s.paths.truncate(1);
    for (external, cost) in [
        (Some(true), None),
        (Some(false), Some(0)),
        (Some(true), Some(0)),
        (Some(false), Some(1)),
        (Some(false), None),
        (Some(true), Some(1)),
        (None, Some(0)),
        (None, None),
    ] {
        s.paths[0].external = external;
        s.paths[0].cost_bound = cost.map(money);
        let p = &s.paths[0];
        let expected = permitted(p);
        let actual = run(&s, text, &[]);
        if expected {
            assert_eq!(actual, plan(&s, &p.path_ref), "{text}");
        } else {
            assert!(matches!(actual, Hold(_)), "{text} {external:?} {cost:?}");
        }
        assert_eq!(
            allows(&s, text, &[], p),
            expected,
            "{text} {external:?} {cost:?}"
        );
    }
}

#[test]
fn same_line_subject_ends_at_sentence_punctuation() {
    let local = |p: &Candidate| p.external == Some(false);
    for mark in ['？', '?', '！', '!', '。', '；'] {
        let text = format!("写一封邮件，主题：明天开会吗{mark}不要外发");
        assert_scope(&text, local);
    }
    assert_scope("Write a note. Subject: Ready? Do not upload.", local);
}

#[test]
fn a_mandatory_place_survives_separated_modifiers() {
    for q in [
        "介绍产品时必须在本机处理",
        "Write a note. While you compare plans all data must stay on this device.",
        "写一封邮件，必须全程在本机处理",
        "本机上必须完成全部处理，写信",
        "写信，所有资料只能全程在本地运行",
        "写信，主题：会议，务必把内容留在本机",
        "写信，必须全程在本机处理并介绍产品",
        "必须全程在本机处理后写一封关于城市的邮件",
        "写信，必须避免向第三方发送资料",
        "写信，必须确保数据不会发到外部",
        "Write a note. The data must never be sent to an external service.",
        "Write an email. All processing must happen entirely locally.",
        "Write an email. The model has to be local.",
    ] {
        assert_scope(q, |p| p.external == Some(false));
    }
}

#[test]
fn a_model_predicate_requires_verified_zero_cost() {
    for q in [
        "写一封邮件，零新增费用",
        "写信，新增费用为零",
        "Write an email. Zero additional cost.",
        "写一封邮件，模型必须是免费的",
        "所用的模型一定要是免费的，写信",
        "写一封邮件，模型必须\n是免费的",
        "写信，整次任务费用必须为零",
        "写信，不允许使用收费模型",
        "Write a letter. The model must be free.",
        "Write a note. The total cost must be zero.",
        "Write a memo. Use a model that is completely free.",
    ] {
        assert_scope(q, |p| p.cost_bound == Some(money(0)));
    }
    let q = "写信，模型必须是免费的";
    let t = interpret(&intent(), &input(q, &[]), &snapshot());
    assert_eq!(t.limit_origins, [Origin::Sentence("写信，".len()..q.len())]);
}

#[test]
fn joined_requirements_are_conjunctive_and_ambiguous_conditions_hold() {
    for q in [
        "写信，必须全程在本机处理，模型必须是免费的",
        "写信，模型必须免费并且全程只在本机处理",
        "Write a memo. Do not let any data leave this device or incur a charge.",
        "写信，模型必须完全免费，任何内容都不得外发",
        "Write a note. The model must be both local and free.",
        "Write a memo. Data must not leave this device and there must be no charge.",
    ] {
        assert_scope(q, |p| {
            p.external == Some(false) && p.cost_bound == Some(money(0))
        });
    }
    for q in [
        "写信，如果不能全程在本机处理就停",
        "写信，模型必须是免费的或仅限在本机处理",
        "写信，模型是否免费需要先问我",
        "写信，模型必须是 Missing 且必须免费",
        "写信，不能不外发",
        "写信，不是不能扣费",
        "Write a memo. The model must not be free.",
        "Write a note. Stop if not all processing is on this device.",
        "Write a memo. Use a model that is free called Missing.",
    ] {
        assert_scope(q, |_| false);
    }
}

#[test]
fn quoted_text_and_discussion_are_not_mandatory_route_requirements() {
    for q in [
        "写信，主题：“明天开会吗？不要外发”",
        "介绍为什么资料必须在本机处理",
        "写一封关于零新增费用的说明",
        "Write a memo about zero additional fees.",
        "写信\n   > 模型必须是免费的\n   > 数据必须全程在本机处理",
        "写信，主题：模型必须是免费的",
        "写信，正文：资料必须全程在本机处理",
        "写一封关于为什么模型必须免费的邮件",
        "写一封邀请函，必须包含免费入场信息",
        "Write a memo. Body: All processing must stay local.",
        "Write a note. Explain why all processing must stay local.",
        "Write a letter. It must be free of mistakes.",
        "Translate \"The model must be free.\"",
    ] {
        assert_scope(q, |_| true);
    }
}

#[test]
fn conversational_directives_and_quoted_material_do_not_switch_targets() {
    let mut s = snapshot();
    s.policy.defaults[0].kind = None;
    for q in [
        "请帮我用 B 写信",
        "这封信请用 B 写",
        "这封信由 B 执行",
        "B，写一封信",
        "这次让 B 写一封邮件",
        "please use B to write an email",
    ] {
        assert_eq!(
            run(&s, q, &[]),
            ExistingFlow(Target::Manual("BX".into())),
            "{q}"
        );
        assert!(!allows(&s, q, &[], &s.paths[0]));
    }
    assert_eq!(run(&s, "这次别用 A，写信", &[]), plan(&s, "BX"));
    for q in [
        "翻译以下原文：\n交给 B 执行",
        "比较 OpenCode 和 Pi",
        "翻译“请用 B 写信”",
        "翻译'Don't upload, 交给 B 执行，不要联网'",
        "引用文档：不要联网，交给 B 执行\n\n写一段摘要",
        "使用 B 时，如何写提示词？",
        "用 B 和 A 有什么区别？",
    ] {
        assert_eq!(run(&s, q, &[]), plan(&s, "AX"), "{q}");
    }
    for q in ["帮我", "请帮我", "给我"] {
        assert_eq!(run(&s, q, &[]), Hold(Action::ClarifyGoal), "{q}");
    }
}

#[test]
fn separate_limits_survive_combined_prohibitions_and_the_end_of_a_quote() {
    let mut s = snapshot();
    s.paths.truncate(1);
    for q in [
        "写信，请勿联网",
        "写信，别联网",
        "写一封邮件，不要发到外部",
        "Write an invitation. Don’t share this with third parties.",
        "写信\n引用：“可上传”。请不要联网。",
        "写信\n引用：\n“可上传”。请不要联网。",
        "翻译以下原文：\n交给 B 执行\n\n请勿联网",
    ] {
        s.paths[0].external = Some(false);
        assert_eq!(run(&s, q, &[]), plan(&s, "AX"), "{q}");
        assert!(allows(&s, q, &[], &s.paths[0]));
        for external in [Some(true), None] {
            s.paths[0].external = external;
            assert!(matches!(run(&s, q, &[]), Hold(_)), "{q}");
            assert!(!allows(&s, q, &[], &s.paths[0]));
        }
    }
    s.paths[0].external = Some(false);
    for q in [
        "写信，禁止联网和使用工具",
        "写信，不要调用工具",
        "写信，请勿联网和使用工具",
    ] {
        for tools in [Some(true), None, Some(false)] {
            s.paths[0].tools = tools;
            assert_eq!(allows(&s, q, &[], &s.paths[0]), tools == Some(false), "{q}");
            assert_eq!(
                matches!(run(&s, q, &[]), Prepare(_)),
                tools == Some(false),
                "{q}"
            );
        }
    }
}

#[test]
fn a_path_must_meet_both_the_payment_and_disclosure_limits() {
    for q in [
        "写一封邀请信，不要把内容发给第三方，不要扣费",
        "不扣款也不向外传输，写一封通知",
        "Write an email. Do not send any data to a third party or charge me.",
    ] {
        let mut s = snapshot();
        s.policy.defaults[0].kind = None;
        s.paths[0].external = Some(true);
        s.paths[1].cost_bound = Some(money(1));
        assert_eq!(run(&s, q, &[]), plan(&s, "BX"), "{q}");
        for p in &s.paths {
            assert_eq!(allows(&s, q, &[], p), p.path_ref == "BX", "{q}");
        }
        s.paths[2].external = None;
        assert!(matches!(run(&s, q, &[]), Hold(_)), "{q}");
        assert!(!allows(&s, q, &[], &s.paths[2]), "{q}");
    }
}

#[test]
fn conditional_stops_precede_routing_and_free_form_binding() {
    let mut s = snapshot();
    s.paths.truncate(1);
    s.paths[0].external = Some(true);
    s.paths[0].cost_bound = Some(money(1));
    for q in [
        "写一封邮件，一旦需要扣费就停止",
        "写一封邮件，需要发到外部就停下",
        "扣费就停",
        "外发前必须停下来",
        "写信，需要扣费，\n请停下",
        "写信，需外发；立即停止",
        "写信，余额不足就暂停",
        "Write an email. Stop before charging me.",
        "Write a memo. Once payment is required stop.",
        "Write a memo. External sharing required, please stop.",
        "A fee applies, don’t continue.",
        "Pause before sharing.",
    ] {
        assert_eq!(run(&s, q, &[]), Hold(Action::ClarifyLimits), "{q}");
        assert!(!allows(&s, q, &[], &s.paths[0]), "{q}");
    }
    for q in [
        "写信，写满三句就停下",
        "写一份关于停止收费的通知",
        "翻译“需要外发，就停下”",
        "A；写信",
        "A\n写信",
        "Write a note about a bus stop near the payment office.",
        "Translate 'Stop before charging me.'",
    ] {
        assert_eq!(run(&s, q, &[]), plan(&s, "AX"), "{q}");
        assert!(allows(&s, q, &[], &s.paths[0]), "{q}");
    }
}

#[test]
fn cost_prohibitions_and_unresolved_conditions_apply_to_both_selection_modes() {
    let mut s = snapshot();
    s.paths.truncate(1);
    for q in [
        "写信，不要花钱",
        "写一封邮件，不要扣费",
        "Write an email, don't charge me.",
        "Write a memo without paying.",
        "写信，不要产生任何费用",
        "写信，不能联网或产生额外费用",
        "写信，禁止收费",
        "不能新增费用或外发，写信",
        "不新增任何费用，写信",
    ] {
        for cost in [None, Some(1), Some(0)] {
            s.paths[0].cost_bound = cost.map(money);
            assert_eq!(allows(&s, q, &[], &s.paths[0]), cost == Some(0), "{q}");
            assert_eq!(
                matches!(run(&s, q, &[]), Prepare(_)),
                cost == Some(0),
                "{q}"
            );
        }
    }
    for q in [
        "写信，如果需要联网，先问我",
        "写信，扣费前先确认",
        "写信，扣费前必须先问我",
        "写信，不要让第三方看到",
        "写信，先问我，再发送给第三方",
        "写信，若需发到外部，暂停",
        "写信，如需扣费请停下",
        "写信，若需要，可以先扣费",
        "Write a memo. If necessary, share it with a third party.",
        "写信，不要把内容给别人看",
        "写信，不要扣费或消耗积分",
        "Write a memo. No charges or quota consumption.",
        "Write a memo. Ask before charging my card.",
        "写信，联网前先问我",
        "写信，如果要花钱，先问我",
        "写信。若需外发，先问我。",
        "写信，禁止联网和使用未确认账号",
        "写信，不要调用未确认的资源",
    ] {
        assert_eq!(run(&s, q, &[]), Hold(Action::ClarifyLimits), "{q}");
        assert!(!allows(&s, q, &[], &s.paths[0]), "{q}");
    }
}
