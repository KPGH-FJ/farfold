//! Restrictions can narrow an authorized set, never grant access. Resolve
//! only anchored directives against the supplied, verified local vocabulary.
use super::*;

pub(super) fn any(s: &str, parts: &[&str]) -> bool {
    parts.iter().any(|part| s.contains(part))
}

/// Strip only leading request words. A name inside the subject of a sentence
/// must never turn into the selected executor.
pub(super) fn directive(mut s: &str) -> &str {
    while let Some(tail) = ["请", "帮我", "给我", "这次", "本次", "please "]
        .iter()
        .find_map(|p| s.strip_prefix(p))
    {
        s = tail.trim_start();
    }
    s
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Name {
    Agent,
    Model,
    Source,
}

fn names(snapshot: &Snapshot) -> impl Iterator<Item = (Name, &str, &str)> {
    let ids = snapshot.paths.iter().flat_map(|p| {
        [
            (Name::Agent, p.agent_id.as_str(), p.agent_id.as_str()),
            (Name::Model, p.model.as_str(), p.model.as_str()),
            (Name::Source, p.source.as_str(), p.source.as_str()),
        ]
    });
    ids.chain(snapshot.aliases.iter().map(|a| match a {
        Alias::Agent(s, id) => (Name::Agent, s.as_str(), id.as_str()),
        Alias::Model(s, id) => (Name::Model, s.as_str(), id.as_str()),
        Alias::Source(s, id) => (Name::Source, s.as_str(), id.as_str()),
    }))
}

fn single<T: Eq>(target: &mut Option<T>, value: T) -> Result<(), Action> {
    if target.as_ref().is_some_and(|prior| prior != &value) {
        return Err(Action::ClarifyLimits);
    }
    *target = Some(value);
    Ok(())
}

// Keep the negation attached to the selector. In particular "不要交给"
// cannot be split into an unrelated denial and a positive assignment.
const DENIALS: &[&str] = &[
    "不要",
    "不准",
    "不许",
    "不允许",
    "不得",
    "不能",
    "不可",
    "禁止",
    "严禁",
    "切勿",
    "勿",
    "别",
    "禁",
    "不",
];

pub(super) fn negates_assignment(before: &str) -> bool {
    DENIALS.iter().any(|p| before.trim_end().ends_with(p))
}

pub(super) fn embedded_exclusion(before: &str, rest: &str) -> bool {
    // Keep constructions such as "写一个不用递归的函数" in one clause.
    let boundary = rest.starts_with(['别', '勿', '禁', '严', '切', '排'])
        || rest.starts_with('不')
            && (!rest.starts_with("不用") || before.ends_with(['但', '也', '且']))
        || before.ends_with(char::is_whitespace)
            && rest.starts_with(|c: char| c.is_ascii_alphabetic());
    boundary && exclusion(rest).is_some()
}

fn exclusion(s: &str) -> Option<&str> {
    for (denials, verbs) in [
        (DENIALS, &["使用", "用", "让", "由", "交给", "指定"][..]),
        (
            &[
                "do not ",
                "don't ",
                "don’t ",
                "cannot ",
                "can't ",
                "can’t ",
                "never ",
                "must not ",
                "without ",
            ][..],
            &[
                "use ",
                "using ",
                "let ",
                "ask ",
                "have ",
                "assign to ",
                "assign this to ",
                "assign this task to ",
                "delegate to ",
                "delegate this to ",
                "give this task to ",
            ][..],
        ),
    ] {
        if let Some(rest) = denials.iter().find_map(|p| s.strip_prefix(p))
            && let Some(object) = verbs.iter().find_map(|v| rest.trim_start().strip_prefix(v))
        {
            return Some(object.trim_start());
        }
    }
    s.strip_prefix("排除")
        .or_else(|| s.strip_prefix("exclude "))
        .map(str::trim_start)
}

fn identify(
    s: &str,
    next: &str,
    snapshot: &Snapshot,
    named: &mut Named,
    limits: &mut Limits,
    model_class: &str,
) -> Result<bool, Action> {
    // The noun is the subject of a comparison, not an execution directive.
    if ["比较", "对比", "介绍", "说明", "compare ", "explain "]
        .iter()
        .any(|p| s.starts_with(p))
    {
        return Ok(false);
    }
    let excluded = exclusion(s);
    if limits.no_new_charges
        && matches!(
            excluded,
            Some("收费模型" | "付费模型" | "paid model" | "paid models")
        )
    {
        return Ok(false);
    }
    let mut rest = excluded.unwrap_or(s);
    let exclude = excluded.is_some();
    let mut directive = exclude;
    let mut strict = false;
    if !directive {
        for prefix in [
            "限用",
            "仅限使用",
            "仅使用",
            "只允许使用",
            "只允许用",
            "只能使用",
            "只能用",
            "仅用",
            "只用",
            "只限",
            "仅限",
            "only use ",
            "use only ",
            "必须使用",
            "指定使用",
            "指定",
            "交给",
            "请让",
            "只由",
            "由",
            "让",
            "请用",
            "使用",
            "用",
            "use ",
            "ask ",
            "@",
        ] {
            if let Some(tail) = rest.strip_prefix(prefix) {
                rest = tail.trim_start();
                directive = true;
                strict = !matches!(prefix, "用" | "请用" | "使用" | "use " | "由" | "指定");
                break;
            }
        }
    }
    // An explicit assignment can follow the object in the same clause.
    if !directive
        && (s.ends_with("执行") || s.ends_with("负责"))
        && let Some((before, subject)) = s
            .rsplit_once(['由', '让'])
            .or_else(|| s.rsplit_once("并请"))
        && !subject.trim_start().starts_with('谁')
    {
        if negates_assignment(before) || prohibition(before) {
            return Err(Action::ClarifyLimits);
        }
        rest = subject.trim_start();
        directive = true;
        strict = true;
    }
    let mut expected = None;
    for (kind, prefixes) in [
        (
            Name::Agent,
            &["agent ", "agent:", "agent：", "执行者", "代理 "][..],
        ),
        (Name::Model, &["模型", "model ", "model:"][..]),
        (
            Name::Source,
            &[
                "计费项目",
                "项目",
                "账号",
                "来源",
                "账户",
                "资源",
                "服务",
                "project ",
                "account ",
                "source ",
                "source:",
                "account:",
                "project:",
            ][..],
        ),
    ] {
        if let Some(tail) = prefixes.iter().find_map(|p| rest.strip_prefix(p)) {
            if !directive
                && kind == Name::Model
                && (limits.local_only || limits.no_new_charges)
                && ["必须", "只能", "一定要", "must "]
                    .iter()
                    .any(|p| tail.trim_start().starts_with(p))
            {
                return Ok(false);
            }
            if !directive && !any(s, &["执行", "处理", "指定", "负责", ":", "："]) {
                return Ok(false);
            }
            expected = Some(kind);
            directive = true;
            strict = true;
            rest = tail.trim_start_matches([' ', ':', '：']);
            break;
        }
    }
    // A generic selection can begin with a registered label, e.g. the
    // article in "use only a local model" and an Agent named A.
    if expected.is_none()
        && !exclude
        && (!model_class.is_empty() && rest == model_class
            || limits.local_only && rest.starts_with('在') && device_processing(rest))
    {
        return Ok(false);
    }
    let addressed = next.starts_with('写') || next.starts_with("帮我");
    if !directive && !addressed && !any(s, &["帮我", "执行", "负责"]) {
        return Ok(false);
    }
    let mut matched = BTreeSet::new();
    let mut longest = 0;
    for (kind, label, id) in names(snapshot) {
        if expected.is_some_and(|e| e != kind)
            || label.trim().is_empty()
            || id.trim().is_empty()
            || label.len() < longest
            || !rest
                .get(..label.len())
                .is_some_and(|p| p.eq_ignore_ascii_case(label))
        {
            continue;
        }
        let following = &rest[label.len()..];
        if !directive {
            let verb = following.trim_start();
            if kind != Name::Agent
                || !(verb.starts_with("帮我")
                    || matches!(verb, "执行" | "负责")
                    || addressed && verb.is_empty())
            {
                continue;
            }
        }
        if following.starts_with(|c: char| {
            c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.' | '/' | '+')
        }) {
            continue;
        }
        if label.len() > longest {
            longest = label.len();
            matched.clear();
        }
        matched.insert((kind, id));
    }
    if matched.len() > 1 {
        return Err(Action::ManualChoice);
    }
    let Some((kind, id)) = matched.first().copied() else {
        if !directive {
            return Ok(false);
        }
        if interpret::requests_bash_tool(s) {
            return Ok(false);
        }
        // A disclosed but absent executor is never replaced. Ordinary input
        // nouns such as "用公开样表" and "不用做幻灯片" are not selectors.
        let object = rest.strip_prefix("我的").unwrap_or(rest);
        if exclude
            && expected.is_none()
            && (["me ", "the subject ", "exclamation "]
                .iter()
                .any(|p| object.starts_with(p))
                || word(object, &["data", "material", "files"])
                    && word(object, &["leave", "leaving"]))
        {
            return Ok(false);
        }
        let format = object
            .split(|c: char| {
                !c.is_ascii_alphanumeric() && !matches!(c, '_' | '-' | '.' | '/' | '+')
            })
            .next();
        if expected.is_none()
            && !strict
            && matches!(
                format,
                Some(
                    "python"
                        | "rust"
                        | "javascript"
                        | "typescript"
                        | "sql"
                        | "json"
                        | "excel"
                        | "word"
                        | "markdown"
                        | "html"
                )
            )
        {
            return Ok(false);
        }
        if expected.is_none()
            && ([
                "公开样表",
                "这个",
                "本次",
                "提供的",
                "已有的",
                "原表",
                "模板",
                "文档",
                "表格",
                "样表",
                "大纲",
                "幻灯片",
                "附件",
                "工具",
                "本地",
                "本机",
                "图片",
                "代码",
                "资料",
                "格式",
                "材料",
                "文本",
                "中文",
                "英文",
                "slides",
                "template",
                "file",
                "sheet",
                "local",
                "tools",
                "the internet",
                "network",
                "internet",
                "the network",
                "cloud",
                "the cloud",
                "external",
                "网络",
                "互联网",
                "云服务",
                "任何工具",
                "any tools",
            ]
            .iter()
            .any(|prefix| object.starts_with(prefix))
                || exclude && (rest.starts_with(['做', '写']) || rest.starts_with("生成")))
        {
            return Ok(false);
        }
        if strict
            || expected.is_some()
            || rest.is_empty()
            || any(
                rest,
                &[
                    "执行", "负责", "处理", "模型", "agent ", "完成", "生成", "回答",
                ],
            )
            || rest.starts_with(|c: char| c.is_ascii_alphanumeric())
        {
            return Err(if expected == Some(Name::Source) {
                Action::ClarifyLimits
            } else {
                Action::ManualChoice
            });
        }
        return Ok(false);
    };
    let tail = rest[longest..].trim_start();
    if exclude
        && (tail.starts_with("这个名字") || tail.starts_with("这个词"))
        && any(tail, &["出现", "提到"])
    {
        return Ok(false);
    }
    let question = tail == "时" && (next.starts_with("如何") || next.starts_with("怎么"))
        || tail.starts_with('能') && tail.ends_with('吗');
    if !strict && !exclude && question {
        return Ok(false);
    }
    if ["和", "与", "或", "或者", "and ", "or "]
        .iter()
        .any(|p| tail.starts_with(p))
    {
        if !strict && !exclude && any(tail, &["比", "区别", "差异", "compare"]) {
            return Ok(false);
        }
        return Err(Action::ClarifyLimits);
    }
    match (kind, exclude) {
        (Name::Agent, true) => {
            limits.excluded_agents.insert(id.into());
        }
        (Name::Model, true) => {
            limits.excluded_models.insert(id.into());
        }
        (Name::Source, true) => {
            limits.excluded_sources.insert(id.into());
        }
        (Name::Agent, false) => single(&mut named.agent, id.into())?,
        (Name::Model, false) => single(&mut named.model, id.into())?,
        (Name::Source, false) => single(&mut limits.source, id.into())?,
    }
    Ok(true)
}

// A number without a known denomination, an ambiguous range, and partial
// parsing (e.g. "0.001" silently rounded up) must never enlarge a budget.
fn budget(s: &str) -> Option<Money> {
    let s = s.trim_end_matches('.');
    let start = s.find(|c: char| c.is_ascii_digit())?;
    let before = s[..start].trim_end();
    if before.ends_with('.')
        || before.contains(['-', '−'])
        || any(
            s,
            &[
                "cents",
                "美分",
                "每次",
                "每个",
                "每千",
                "per ",
                "/token",
                "不低于",
                "at least",
                ">=",
            ],
        )
    {
        return None;
    }
    let tail = &s[start..];
    let end = tail
        .find(|c: char| !c.is_ascii_digit() && c != '.')
        .unwrap_or(tail.len());
    let after = tail[end..].trim_start();
    if after.chars().any(|c| c.is_ascii_digit()) {
        return None;
    }
    let cny = ["¥", "￥", "cny", "人民币"]
        .iter()
        .any(|n| before.ends_with(n))
        || ["元", "人民币", "cny", "yuan"]
            .iter()
            .any(|n| after.starts_with(n));
    let usd = ["$", "usd", "美元"].iter().any(|n| before.ends_with(n))
        || ["美元", "usd", "dollar"]
            .iter()
            .any(|n| after.starts_with(n));
    let currency = match (cny, usd) {
        (true, false) => "CNY",
        (false, true) => "USD",
        _ => return None,
    };
    let amount = &tail[..end];
    let (whole, fraction) = amount.split_once('.').unwrap_or((amount, ""));
    let cents = match fraction.len() {
        0 if !amount.contains('.') => 0,
        1 => fraction.parse::<u64>().ok()?.checked_mul(10)?,
        2 => fraction.parse().ok()?,
        _ => return None,
    };
    let mut minor = whole
        .parse::<u64>()
        .ok()?
        .checked_mul(100)?
        .checked_add(cents)?;
    if any(
        before,
        &["低于", "少于", "小于", "under", "below", "less than"],
    ) || before.contains('<') && !before.contains("<=")
    {
        minor = minor.checked_sub(1)?;
    }
    Some(Money {
        currency: currency.into(),
        minor,
    })
}

fn budget_requested(s: &str) -> bool {
    // A document about budgeting doesn't set the price of this request.
    if s.match_indices("预算").any(|(i, word)| {
        let tail = &s[i + word.len()..];
        !(tail.starts_with(['表', '报', '案'])
            || tail.starts_with("说明")
            || s[..i].contains("关于") && tail.starts_with('的'))
    }) || s.match_indices("budget").any(|(i, word)| {
        let tail = &s[i + word.len()..];
        !(tail.starts_with(" report") || s[..i].contains("about ") && tail.is_empty())
    }) {
        return true;
    }
    any(
        s,
        &[
            "费用上限",
            "最高费用",
            "最多花",
            "最多付",
            "限额",
            "预算上限",
            "max cost",
            "spending limit",
            "cost ceiling",
        ],
    ) || any(
        s,
        &[
            "元",
            "人民币",
            "￥",
            "¥",
            "$",
            "usd",
            "cny",
            "yuan",
            "dollar",
            "费用",
            "cost",
            "花费",
            "英镑",
            "欧元",
            "€",
            "£",
            "eur",
        ],
    ) && any(
        s,
        &[
            "以内",
            "不超过",
            "不能超过",
            "不得超过",
            "不高于",
            "不大于",
            "低于",
            "少于",
            "小于",
            "最多",
            "上限",
            "≤",
            "<",
            "at most ",
            "maximum ",
            "no more than ",
            "not exceed",
            "up to ",
            "under ",
            "less than ",
            "below ",
            "limit ",
        ],
    )
}

fn prohibition(s: &str) -> bool {
    if s.starts_with(['别', '勿', '禁']) || s.ends_with("不花") {
        return true;
    }
    any(
        s,
        &[
            "禁止",
            "禁用",
            "别用",
            "别扣",
            "别发",
            "不得",
            "不能",
            "不许",
            "不可",
            "不允许",
            "不要",
            "不准",
            "严禁",
            "切勿",
            "请勿",
            "不产生",
            "不新增",
            "不扣",
            "不收取",
            "不发",
            "不把",
            "不向",
            "不对外",
            "不外传",
            "不分享",
            "不外泄",
            "不传",
            "不计费",
            "不收费",
            "不付",
            "不花钱",
            "不花一",
            "不花1",
            "不离开",
            "不使用",
            "不用",
            "do not ",
            "don't ",
            "don’t ",
            "cannot ",
            "can't ",
            "can’t ",
            "must not ",
            "never ",
            "without ",
            "no ",
        ],
    )
}

fn word(s: &str, terms: &[&str]) -> bool {
    s.split(|c: char| !c.is_ascii_alphanumeric())
        .any(|w| terms.contains(&w))
}

// Use the same subjects for conditional approvals and prohibitions. When a
// subject is clear but the requested boundary isn't, stop before selection.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Subject {
    Absent,
    Unclear,
    Explicit,
}

fn disclosure(s: &str) -> Subject {
    let transfer = any(
        s,
        &[
            "发送", "发给", "发到", "发往", "转发", "转交", "分享", "共享",
        ],
    ) || any(s, &["传输", "传给", "传到", "传送", "提供给"])
        || word(
            s,
            &[
                "send",
                "sending",
                "sent",
                "share",
                "sharing",
                "shared",
                "forward",
                "forwarding",
                "transfer",
                "transmit",
                "disclose",
                "disclosing",
            ],
        );
    let recipient = any(
        s,
        &[
            "第三方",
            "别人",
            "他人",
            "外人",
            "任何人",
            "third part",
            "third-part",
        ],
    ) || word(s, &["others", "anyone"]);
    let outside = recipient
        || any(
            s,
            &["外部", "对外", "向外", "外面", "外网", "云端", "outside"],
        );
    if transfer && outside
        || any(
            s,
            &[
                "离开本机",
                "离开本地",
                "离开这台电脑",
                "离开我的电脑",
                "离开设备",
            ],
        )
        || word(s, &["leave", "leaving"]) && word(s, &["device", "computer", "machine"])
        || recipient && any(s, &["提供", "透露"])
        || any(
            s,
            &[
                "联网",
                "上网",
                "网络",
                "互联网",
                "上传",
                "外发",
                "外传",
                "云服务",
                "internet",
                "network",
                "upload",
                "cloud",
                "online",
                "external",
            ],
        )
    {
        Subject::Explicit
    } else if transfer
        || outside
            && (any(s, &["给", "让", "看到", "提交", "处理", "访问"])
                || word(s, &["pass", "submit", "access"]))
        || any(
            s,
            &[
                "外部",
                "向外",
                "外界",
                "发出去",
                "传出去",
                "隐私",
                "透露",
                "泄露",
                "泄密",
                "外泄",
                "云",
                "disclos",
            ],
        )
    {
        Subject::Unclear
    } else {
        Subject::Absent
    }
}

fn payment(s: &str) -> Subject {
    // A writing instruction can describe a fee. Strip only an unambiguous
    // object at the end, keeping any preceding prohibition in force.
    let s = [
        "提到费用",
        "提到扣费",
        "提费用",
        "mention costs",
        "mention fees",
        "charge the battery",
    ]
    .into_iter()
    .find_map(|suffix| s.strip_suffix(suffix))
    .unwrap_or(s);
    // Free execution is not proof that an allowance won't be debited.
    if any(s, &["余额", "额度", "积分", "点数", "太贵", "花太多"])
        || word(s, &["balance", "credits", "quota"])
    {
        Subject::Unclear
    } else if s.contains("费用") && any(s, &["产生", "新增", "额外", "收取", "扣", "付"])
        || s.contains('扣') && s.contains('钱')
        || any(s, &["一分钱", "1分钱", "一毛钱"])
            && (any(s, &["花一", "花1", "付一", "收一"]) || s.ends_with('花'))
        || word(s, &["spend", "spending"]) && word(s, &["cent", "penny"])
        || any(
            s,
            &[
                "花钱",
                "收费",
                "付费",
                "扣费",
                "扣款",
                "计费",
                "付钱",
                "no extra cost",
                "no additional cost",
                "no cost",
                "spend money",
                "spending money",
            ],
        )
        || word(s, &["incur", "incurring", "anything", "nothing"]) && word(s, &["cost", "costs"])
        || word(
            s,
            &[
                "charge", "charges", "charging", "charged", "fee", "fees", "bill", "billing",
                "pay", "paying", "payment", "payments", "paid",
            ],
        )
    {
        Subject::Explicit
    } else if any(s, &["开销", "开支", "支付", "扣除", "扣减"])
        || word(s, &["spend", "spending", "deduct", "debit"])
        || (any(s, &["费用", "花费"]) || word(s, &["cost", "costs"])) && !budget_requested(s)
    {
        Subject::Unclear
    } else {
        Subject::Absent
    }
}

fn asks_first(s: &str) -> bool {
    any(
        s,
        &[
            "先问我",
            "先确认",
            "先向我",
            "先征求",
            "经我同意",
            "未经",
            "ask first",
            "ask me",
            "ask before",
            "confirm before",
            "confirm first",
        ],
    )
}

fn stop_requested(s: &str) -> bool {
    let s = directive(s);
    // Match a command or consequence, not a noun such as "bus stop" or
    // a subject such as "停止收费的通知". Quoted material is already masked.
    if s.ends_with('停')
        || any(s, &["不要继续", "别继续"])
        || ["停下", "停止", "暂停", "中止", "终止"].iter().any(|verb| {
            s.match_indices(verb).any(|(at, _)| {
                let before = s[..at].trim_end();
                before.is_empty()
                    || at + verb.len() == s.len()
                    || before.ends_with(['就', '即', '则', '前', '时', '先', '请'])
                    || ["必须", "立即", "立刻", "马上"]
                        .iter()
                        .any(|p| before.ends_with(p))
            })
        })
    {
        return true;
    }
    let condition = ["when ", "once ", "as soon as "]
        .iter()
        .any(|p| s.starts_with(p));
    let mut command = true;
    let mut negative = false;
    s.split_whitespace().any(|w| {
        let stop = (command || condition) && matches!(w, "stop" | "pause" | "halt" | "abort")
            || negative && matches!(w, "continue" | "proceed");
        command = matches!(w, "then" | "please" | "must" | "immediately" | "and")
            || w.ends_with([':', '—', '-']);
        negative = matches!(w, "not" | "don't" | "don’t");
        stop
    })
}

fn gated(s: &str, next: &str, adjacent: &str, data: Subject, cost: Subject, scoped: bool) -> bool {
    let conditional = any(
        s,
        &[
            "如果",
            "一旦",
            "若",
            "假如",
            "如需",
            "必要时",
            "除非",
            "的话",
            "unless ",
            "if ",
        ],
    ) || s
        .match_indices("要是")
        .any(|(at, _)| !s[..at].ends_with("一定"));
    let sensitive = scoped
        || data != Subject::Absent
        || cost != Subject::Absent
        || any(
            s,
            &[
                "授权",
                "允许",
                "可用",
                "账号",
                "预算",
                "budget",
                "权限",
                "同意",
                "account",
                "permission",
                "allowed",
                "available",
                "free",
            ],
        );
    let approval = conditional || asks_first(s);
    let stop = stop_requested(s);
    if sensitive {
        return approval || stop || asks_first(next) || stop_requested(adjacent);
    }
    let related = if stop {
        adjacent
    } else if approval {
        next
    } else {
        return false;
    };
    disclosure(related) != Subject::Absent
        || payment(related) != Subject::Absent
        || location(related)
        || zero_cost(related)
}

// The modifier may refer to the content ("内容仅限…") or the model class.
fn exclusive(lead: &str) -> bool {
    let lead = lead.trim_end();
    let prefix = ["使用", "用", "选择", "选", "留在", "在", "由"]
        .iter()
        .find_map(|p| lead.strip_suffix(p))
        .unwrap_or(lead)
        .trim_end();
    prefix.ends_with(['只', '仅'])
        || prefix == "限"
        || ["仅限", "只限", "内容限", "资料限", "数据限"]
            .iter()
            .any(|p| prefix.ends_with(p))
        || ["只能", "只允许", "仅允许", "仅可", "只可", "只准", "必须"]
            .iter()
            .any(|p| prefix.ends_with(p))
}

#[derive(Default)]
struct ModelClass<'a> {
    local: bool,
    free: bool,
    phrase: &'a str,
}

// Keep the exact generic phrase so a separate named selection in the
// same sentence still has to resolve.
fn model_scope(s: &str) -> Result<ModelClass<'_>, Action> {
    for (at, marker) in s.match_indices("模型").chain(s.match_indices(" model")) {
        let mut tail = &s[at + marker.len()..];
        if marker == " model" {
            tail = tail.strip_prefix('s').unwrap_or(tail);
        }
        let class = model_at(s, at, tail)?;
        if class.local || class.free {
            return Ok(class);
        }
    }
    Ok(ModelClass::default())
}

fn model_at<'a>(s: &'a str, at: usize, tail: &str) -> Result<ModelClass<'a>, Action> {
    let mut lead = &s[..at];
    let (mut local, mut free) = (false, false);
    loop {
        let mut part = lead.trim_end_matches([' ', '的']);
        if local || free {
            part = part
                .strip_suffix(" and")
                .unwrap_or(part)
                .trim_end_matches(['且', '和']);
            if let Some(before) = ["完全", "全程", "completely", "entirely"]
                .iter()
                .find_map(|p| part.strip_suffix(p))
            {
                lead = before;
                part = before.trim_end();
            }
        }
        if let Some(rest) = ["免费", "零费用", "零成本", "不收费", "free", "zero-cost"]
            .iter()
            .find_map(|v| part.strip_suffix(v))
        {
            free = true;
            lead = rest;
        } else if let Some(rest) = ["本地", "本机", "local", "on-device"]
            .iter()
            .find_map(|v| part.strip_suffix(v))
        {
            local = true;
            lead = rest;
        } else {
            break;
        }
    }
    if !(free || local) {
        return Ok(ModelClass::default());
    }
    let tail = tail.trim();
    let lead = lead.trim_end();
    let lead = lead
        .strip_suffix(" a")
        .or_else(|| lead.strip_suffix(" an"))
        .unwrap_or(lead);
    let phrase = s[lead.len()..].trim_start();
    if exclusion(s) == Some(phrase) {
        return Err(Action::ClarifyLimits);
    }
    let suffix = matches!(tail, "only" | "exclusively" | "限定");
    let restricted = exclusive(lead)
        || matches!(lead, "用" | "使用" | "use")
        || ["only", "only use", "only allow", "must use"]
            .iter()
            .any(|p| lead.ends_with(p))
        || lead.is_empty() && suffix;
    if !restricted {
        return Ok(ModelClass::default());
    }
    if !suffix
        && !matches!(
            tail,
            "" | "allowed" | "are allowed" | "is allowed" | "may be used"
        )
        && !["写", "来", "执行", "处理", "完成", "回答", "生成", "to "]
            .iter()
            .any(|p| tail.starts_with(p))
        && !tail
            .strip_prefix(['且', '并'])
            .is_some_and(|rest| local_only(rest) && device_processing(rest))
    {
        return Err(Action::ClarifyLimits);
    }
    Ok(ModelClass {
        local,
        free,
        phrase,
    })
}

const DEVICES: &[&str] = &["本机", "本地", "这台电脑", "此设备", "我的电脑", "我的设备"];

fn location(s: &str) -> bool {
    any(s, DEVICES)
        || s.contains("离线")
        || word(s, &["local", "locally", "offline"])
        || word(s, &["device", "computer", "machine"])
            && (word(s, &["this", "my"]) || s.contains("on-device"))
}

pub(super) fn cost_noun(s: &str) -> bool {
    any(s, &["费用", "成本"]) || word(s, &["cost", "costs", "fee", "fees", "charge", "charges"])
}

// A stated zero amount sets a ceiling without a modal. A bare adjective
// such as "free" can also describe the content to be written.
fn zero_bound(s: &str) -> bool {
    if !cost_noun(s) {
        return false;
    }
    let amounts = s
        .match_indices('0')
        .filter_map(|(at, _)| interpret::numeric_zero(s, at));
    s.match_indices('零')
        .chain(s.match_indices("zero"))
        .chain(amounts)
        .any(|(at, number)| {
            let before = s[..at].trim_end();
            let after = s[at + number.len()..].trim_start();
            if ["解释", "说明", "讨论", "explain", "discuss", "about"]
                .iter()
                .any(|verb| before.ends_with(verb))
            {
                return false;
            }
            number != "零"
                || after.is_empty()
                || before.ends_with(['为', '是'])
                || ["费用", "成本", "新增", "额外"]
                    .iter()
                    .any(|p| after.starts_with(p))
        })
}

fn zero_cost(s: &str) -> bool {
    zero_bound(s)
        || s.contains("免费")
        || any(s, &["no cost", "cost nothing", "free of charge"])
        || word(s, &["free"]) && (!s.contains("free of ") || word(s, &["cost", "costs"]))
}

pub(super) fn predicate(before: &str, part: &str) -> bool {
    // Keep explicit executor and format directives independently resolvable.
    !part.starts_with("必须使用")
        && (zero_cost(part)
            || location(part)
            || location(before)
            || any(before, &["费用", "成本", " cost"])
            || before.ends_with("模型")
            || before.trim_end().ends_with("model"))
}

// Only attribute a restriction to a writing topic when the topic starts
// first and no independent directive follows.
fn discussion(s: &str) -> bool {
    let embedded_topic = ["的邮件", "的说明", "的文章", "的通知"]
        .iter()
        .any(|p| s.ends_with(p));
    let zh = [
        "提到",
        "提及",
        "讲清楚",
        "介绍",
        "比较",
        "对比",
        "主题为",
        "主题是",
        "内容是",
        "正文是",
    ];
    let en = ["mention ", "compare ", "the words ", "about whether"];
    let report = [
        "说明为什么",
        "解释为什么",
        "explain why",
        "explaining why",
        "about why",
    ];
    let Some(at) = zh
        .iter()
        .chain(&en)
        .chain(&report)
        .chain(["关于", "说明", "为什么"].iter().filter(|_| embedded_topic))
        .filter_map(|p| s.find(p))
        .min()
    else {
        return false;
    };
    let (before, topic) = s.split_at(at);
    !(location(before)
        || zero_cost(before)
        || any(topic, &["但", "且", "并", " but ", " and must "])
        || !embedded_topic
            && topic
                .split_once("必须")
                .is_some_and(|(lead, _)| lead.contains('的')))
}

pub(super) fn after_topic(before: &str, rest: &str) -> bool {
    let timed = before.ends_with('时')
        || before.ends_with("时候")
        || before.ends_with("期间")
        || rest.starts_with("must ") && word(before, &["when", "while"]);
    timed
        && !rest.starts_with(['的', '间', '候'])
        && discussion(before)
        && !any(before, &["为什么", "why "])
}

fn inverted(s: &str) -> bool {
    s.match_indices('不').any(|(i, _)| {
        let rest = &s[i + '不'.len_utf8()..];
        let tail = ["是说", "是", "能", "得", "要", "必", "准", "允许", "需要"]
            .iter()
            .find_map(|v| rest.strip_prefix(v))
            .unwrap_or(rest)
            .trim_start();
        tail.starts_with(['不', '非']) || tail.starts_with("免费") || tail.starts_with("本地")
    }) || any(
        s,
        &[
            "非免费",
            "非本地",
            "不确定",
            "不一定",
            "不能保证",
            "无法保证",
            "无法确认",
            "not be free",
            "not be local",
            "not free",
            "not local",
            "non-free",
            "not not ",
            "not have to ",
            "cannot guarantee",
        ],
    )
}

// A modal governs its subject across adverbs and a copula. Keep the
// binding unresolved when the polarity, model or alternatives are unclear.
fn requirements(
    s: &str,
    data: Subject,
    cost: Subject,
    device: bool,
    zero: bool,
) -> Result<(bool, bool), Action> {
    if !device && !zero && data == Subject::Absent && cost == Subject::Absent {
        return Ok((false, false));
    }
    let modal = [
        "须",
        "一定要",
        "一定得",
        "务必",
        "只能",
        "仅能",
        "只允许",
        "仅限",
        "全程",
    ];
    let control = [
        "整个过程",
        "要求",
        "确保",
        "保证",
        "模型要",
        "only models ",
        "use a model that ",
    ];
    let english = [
        "have to ",
        "has to ",
        "needs to ",
        "required to ",
        "make sure ",
        "must ",
        "ensure ",
    ];
    let required = any(s, &modal) || any(s, &control) || any(s, &english);
    let execution = any(
        s,
        &[
            "模型",
            "过程",
            "处理",
            "运行",
            "执行",
            "费用",
            "成本",
            "本次",
            "全程",
            "写信",
            "写一封",
        ],
    ) || word(
        s,
        &[
            "model",
            "models",
            "processing",
            "run",
            "cost",
            "costs",
            "task",
        ],
    );
    let generic = [
        "必须",
        "务必",
        "只能",
        "一定要",
        "must ",
        "it must ",
        "it has to ",
    ]
    .iter()
    .any(|p| s.starts_with(p));
    let local = device
        && required
        && (execution
            || generic
            || any(s, DEVICES)
            || word(s, &["device", "machine", "computer", "locally", "offline"]));
    let free = zero
        && (zero_bound(s)
            || required && (execution || generic && !any(s, &["包含", "入场", "写明"])));
    let alternatives = s
        .split_once('或')
        .or_else(|| s.split_once(" or "))
        .is_some_and(|(a, b)| location(a) != location(b) || zero_cost(a) != zero_cost(b))
        && !(data == Subject::Explicit && cost == Subject::Explicit && prohibition(s));
    let named = s.contains("模型")
        && ["模型必须是", "模型必须为", "免费的 ", "本地的 "]
            .iter()
            .filter_map(|p| s.split_once(p))
            .any(|(_, tail)| {
                tail.trim_start()
                    .starts_with(|c: char| c.is_ascii_alphabetic())
            })
        || word(s, &["model", "models"]) && word(s, &["named", "called"]);
    if inverted(s)
        || required && cost == Subject::Unclear && !free && !budget_requested(s)
        || (device || zero)
            && (alternatives
                || any(s, &["只有", "才可以", "才能", "是否"])
                || required && named
                || device
                    && data == Subject::Absent
                    && cost == Subject::Absent
                    && s.contains("must not "))
    {
        return Err(Action::ClarifyLimits);
    }
    Ok((local, free))
}

fn device_processing(s: &str) -> bool {
    let end = ["处理", "运行", "执行"]
        .iter()
        .filter_map(|p| s.find(p))
        .min()
        .unwrap_or(s.len());
    let place = s[..end].trim_end().trim_end_matches('上');
    DEVICES.iter().any(|device| place.ends_with(device))
}

fn local_only(s: &str) -> bool {
    let device = DEVICES.iter().any(|place| {
        s.match_indices(place).any(|(at, _)| {
            let lead = &s[..at];
            let topic = lead
                .rsplit_once("关于")
                .is_some_and(|(_, part)| !part.contains('的') && s[at..].contains('的'));
            exclusive(lead) && !topic
        })
    });
    let directed = word(s, &["only", "must"]) || s.starts_with("process ");
    if device
        || s.starts_with('在') && device_processing(s)
        || any(s, &["this device", "this computer", "on-device"])
            && (directed || word(s, &["keep"]) || s.contains("restricted to "))
        || word(s, &["locally"]) && directed
        || s.starts_with("keep ") && s.ends_with(" local")
    {
        return true;
    }
    any(
        s,
        &[
            "不外发",
            "不上传",
            "不联网",
            "不上网",
            "禁网",
            "离线处理",
            "断网",
            "完全离线",
            "必须离线",
            "全程离线",
            "只能本地",
            "本地处理",
            "数据不出",
            "local only",
            "local-only",
            "local processing only",
            "must stay local",
            "offline only",
            "strictly offline",
            "on device only",
            "on-device only",
            "network access forbidden",
        ],
    )
}

pub(super) fn read(
    sentence: &str,
    next: &str,
    adjacent: &str,
    origin: &Origin,
    task: &mut Task,
    snapshot: &Snapshot,
) -> Result<bool, Action> {
    let s = directive(sentence);
    let k = &mut task.limits;
    let data = disclosure(s);
    let cost = payment(s);
    let denied = prohibition(s)
        || (data != Subject::Absent || cost != Subject::Absent)
            && (any(s, &["避免", "防止", "杜绝", "无任何", "不会", "不让"])
                || word(s, &["not", "avoid", "prevent", "nothing"]));
    let device = location(s);
    let zero = zero_cost(s);
    let topic = (device || zero) && discussion(s);
    let (place, fee) = if topic {
        (false, false)
    } else {
        requirements(s, data, cost, device, zero)?
    };
    let mut class = model_scope(s)?;
    if (place || fee) && (s.starts_with("用的模型") || s.starts_with("use a model that ")) {
        class.phrase = s
            .strip_prefix('用')
            .or_else(|| s.strip_prefix("use "))
            .unwrap_or_default();
    }
    let local =
        !topic && (local_only(s) || place) || class.local || denied && data == Subject::Explicit;
    if gated(
        s,
        next,
        adjacent,
        data,
        cost,
        local || class.free || !topic && (zero || device),
    ) {
        return Err(Action::ClarifyLimits);
    }
    let no_tools =
        denied && any(s, &["用工具", "任何工具", "tools"]) || any(s, &["不调用工具", "禁止工具"]);
    let free = s == "免费"
        || fee
        || class.free
        || denied && cost == Subject::Explicit
        || any(s, &["不额外付费", "只用免费", "free only"]);
    k.local_only |= local;
    k.no_tools |= no_tools;
    k.no_new_charges |= free;
    let mut found = local || no_tools || free;
    if budget_requested(s) {
        let cap = budget(s).ok_or(Action::ClarifyLimits)?;
        if let Some(old) = &k.budget {
            if old.currency != cap.currency {
                return Err(Action::ClarifyLimits);
            }
            if cap.minor < old.minor {
                k.budget = Some(cap);
            }
        } else {
            k.budget = Some(cap);
        }
        found = true;
    }
    let target = identify(s, next, snapshot, &mut task.named, k, class.phrase)?;
    found |= target;
    // A recognized restriction must not hide an unresolved second one.
    let unresolved = denied
        && (data == Subject::Unclear
            || cost == Subject::Unclear
            || !target && any(s, &["账号", "账户", "资源", "account"])
            || !target && !local && any(s, &["服务", "接口", "api"])
            || !no_tools && any(s, &["调用", "工具", "tool"]));
    if unresolved
        || k.source
            .as_ref()
            .is_some_and(|s| k.excluded_sources.contains(s))
        || task
            .named
            .agent
            .as_ref()
            .is_some_and(|a| k.excluded_agents.contains(a))
        || task
            .named
            .model
            .as_ref()
            .is_some_and(|m| k.excluded_models.contains(m))
    {
        return Err(Action::ClarifyLimits);
    }
    if found {
        task.limit_origins.push(origin.clone());
    }
    Ok(found)
}
