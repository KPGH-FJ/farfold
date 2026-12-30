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
