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

fn identify(
    s: &str,
    next: &str,
    snapshot: &Snapshot,
    named: &mut Named,
    limits: &mut Limits,
) -> Result<bool, Action> {
    // The noun is the subject of a comparison, not an execution directive.
    if ["比较", "对比", "介绍", "说明", "compare ", "explain "]
        .iter()
        .any(|p| s.starts_with(p))
    {
        return Ok(false);
    }
    let mut rest = s;
    let mut directive = false;
    let mut exclude = false;
    let mut strict = false;
    for prefix in [
        "禁止用",
        "不得用",
        "不能用",
        "不许用",
        "别用",
        "不允许使用",
        "勿用",
        "勿使用",
        "不要使用",
        "不得使用",
        "禁止使用",
        "不能使用",
        "不要用",
        "不用",
        "禁用",
        "排除",
        "do not use ",
        "don't use ",
        "exclude ",
    ] {
        if let Some(tail) = rest.strip_prefix(prefix) {
            rest = tail.trim_start();
            directive = true;
            exclude = true;
            break;
        }
    }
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
        if prohibition(before) {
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
        (
            Name::Model,
            &["模型 ", "模型:", "模型：", "model ", "model:"][..],
        ),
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
            ][..],
        ),
    ] {
        if let Some(tail) = prefixes.iter().find_map(|p| rest.strip_prefix(p)) {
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
        // A disclosed but absent executor is never replaced. Ordinary input
        // nouns such as "用公开样表" and "不用做幻灯片" are not selectors.
        let object = rest.strip_prefix("我的").unwrap_or(rest);
        let format = object.split(|c: char| !c.is_ascii_alphanumeric()).next();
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
    if s.starts_with(['别', '勿', '禁']) {
        return true;
    }
    any(
        s,
        &[
            "禁止",
            "禁用",
            "别用",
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
            "不使用",
            "不用",
            "do not ",
            "don't ",
            "must not ",
            "never ",
            "without ",
            "no ",
        ],
    )
}

fn local_only(s: &str, prohibited: bool) -> bool {
    prohibited
        && any(
            s,
            &[
                "联网",
                "上网",
                "网络",
                "互联网",
                "上传",
                "外发",
                "云服务",
                "发给外部",
                "对外发送",
                "internet",
                "network",
                "upload",
                "cloud",
                "online",
                "external",
            ],
        )
        || any(
            s,
            &[
                "仅本地",
                "仅在本地",
                "仅本机",
                "仅在本机",
                "只在本地",
                "只在本机",
                "只用本机",
                "仅用本机",
                "只用本地",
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
    origin: &Origin,
    task: &mut Task,
    snapshot: &Snapshot,
) -> Result<bool, Action> {
    let s = directive(sentence);
    let k = &mut task.limits;
    let denied = prohibition(s);
    let local = local_only(s, denied);
    let no_tools =
        denied && any(s, &["用工具", "任何工具", "tools"]) || any(s, &["不调用工具", "禁止工具"]);
    let free = s == "免费"
        || denied
            && any(
                s,
                &[
                    "花钱",
                    "收费",
                    "付费",
                    "产生费用",
                    "产生任何费用",
                    "新增费用",
                    "新增任何费用",
                    "额外费用",
                ],
            )
        || any(
            s,
            &[
                "零成本",
                "不付费",
                "不额外付费",
                "不花钱",
                "必须免费",
                "只用免费",
                "零费用",
                "no extra cost",
                "no new charges",
                "no extra charge",
                "no additional cost",
                "no paid",
                "no charge",
                "no cost",
                "free only",
                "do not pay",
            ],
        );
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
    let target = identify(s, next, snapshot, &mut task.named, k)?;
    found |= target;
    // A recognized restriction must not hide an unresolved second one.
    let unresolved = denied
        && (!local && any(s, &["分享", "隐私", "云", "send", "share"])
            || !target && any(s, &["账号", "账户", "资源", "account"])
            || !target && !local && any(s, &["服务", "接口", "api"])
            || !no_tools && any(s, &["调用", "工具", "tool"])
            || !free && any(s, &["付费", "pay"]));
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
