use super::*;

#[test]
fn an_unspaced_period_ends_a_subject_before_a_disclosure_limit() {
    for text in [
        "写一封邮件，主题：明天开会.不要外发",
        "写信，主题：发布 1.2.0.不要外发",
        "写信，主题：example.org.不要外发",
        "Write a note. Subject: Ready.Do not share this externally.",
    ] {
        assert_scope(text, |p| p.external == Some(false));
    }
}

#[test]
fn an_unspaced_period_ends_a_subject_before_a_cost_limit() {
    for text in [
        "写一封邮件，主题：明天开会.零新增费用",
        "写信，主题：会议.0 新增费用",
        "Write a note. Subject: Ready.0.00 additional charges.",
    ] {
        assert_scope(text, |p| p.cost_bound == Some(money(0)));
    }
}

#[test]
fn device_processing_can_take_an_object() {
    for text in [
        "写一封邮件，请在本机处理所有资料",
        "写信，在本机上处理所有内容",
        "写信，在这台电脑上执行这个任务",
        "Write a note. Process all data on this device.",
        "Write a note. Subject: Ready.Process all data on this device.",
    ] {
        assert_scope(text, |p| p.external == Some(false));
    }
}

#[test]
fn chinese_zero_amount_can_precede_the_cost() {
    for text in [
        "写一封邮件，0 新增费用",
        "写信，0新增费用",
        "写信，0.00 元新增费用",
    ] {
        assert_scope(text, |p| p.cost_bound == Some(money(0)));
    }
}

#[test]
fn english_zero_amount_can_precede_the_cost() {
    for text in [
        "Write an email. 0 additional charges.",
        "Write a note. $0.00 extra cost.",
    ] {
        assert_scope(text, |p| p.cost_bound == Some(money(0)));
    }
}

#[test]
fn decimal_budgets_and_descriptive_subjects_keep_their_meaning() {
    for text in ["写信，最多.5元", "Write an email. At most .50 USD."] {
        assert_scope(text, |_| false);
    }
    for text in ["写信，费用不超过0.50元", "Write a note. Budget CNY 0.25."] {
        assert_scope(text, |p| p.cost_bound.is_some());
    }
    for text in [
        "写信，主题：v1.0.0 不要外发",
        "写信，主题：example.org 零新增费用",
        "写信，主题：0 新增费用",
        "写信，主题：在本机处理所有资料",
        "写信，主题：“明天开会.不要外发”",
        "写信，介绍在本机处理资料的好处",
        "写信，说明0新增费用的含义",
        "写信，比较10元和0.50元的费用",
        "Write a memo about 0 additional charges.",
    ] {
        assert_scope(text, |_| true);
    }
}

#[test]
fn bash_tool_does_not_name_an_executor_or_relax_binding_limits() {
    let mut s = snapshot();
    let mut p = s.paths[0].clone();
    p.external = Some(true);
    p.cost_bound = None;
    let command = "请用 Bash 工具在当前工作文件夹前台运行一次检查";
    assert!(allows(&s, command, &[], &p));
    assert!(allows(&s, "使用 Bash 工具", &[], &p));
    let task = interpret(&intent(), &input(command, &[]), &s);
    assert!(task.required().iter().any(|(c, _)| *c == Tools));
    for restriction in [
        "不得外发",
        "零新增费用",
        "交给 B 执行",
        "只用项目 Y",
        "不调用工具",
    ] {
        let q = format!("{command}，{restriction}");
        assert!(!allows(&s, &q, &[], &p), "{q}");
    }
    for q in [
        "用 Bash 执行",
        "指定 Bash 工具",
        "请用 Bash-Agent 工具",
        "使用模型 Bash 工具",
        "不用 Bash 工具",
    ] {
        assert!(!allows(&s, q, &[], &p), "{q}");
    }
    assert!(matches!(run(&s, command, &[]), Hold(_)));
    s.paths[0].methods[0].capabilities.push(Tools);
    assert_eq!(run(&s, command, &[]), plan(&s, "AX"));
    s.aliases.push(Alias::Agent("Bash".into(), "B".into()));
    assert!(!allows(&s, command, &[], &p));
}

#[test]
fn a_bash_tool_request_does_not_override_an_assignment_in_the_same_clause() {
    let mut s = snapshot();
    s.paths[0].methods[0].capabilities.push(Tools);
    for (constraint, wanted) in [("只由 B 执行", "BX"), ("只能使用计费项目 Y", "AY")] {
        let q = format!("请用 Bash 工具运行检查且{constraint}");
        assert!(!allows(&s, &q, &[], &s.paths[0]), "{q}");
        let separated = format!("请用 Bash 工具运行检查，{constraint}");
        assert_eq!(run(&s, &q, &[]), run(&s, &separated, &[]), "{q}");
        let mut eligible = s.clone();
        let p = eligible
            .paths
            .iter_mut()
            .find(|p| p.path_ref == wanted)
            .unwrap();
        p.methods[0].capabilities.push(Tools);
        let expected = match wanted {
            "BX" => ExistingFlow(Target::Manual("BX".into())),
            _ => plan(&eligible, wanted),
        };
        assert_eq!(run(&eligible, &q, &[]), expected, "{q}");
    }
}
