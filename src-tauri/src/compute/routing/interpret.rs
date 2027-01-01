use super::limits::any;
use super::*;
use Capability::*;

/// Interpret a read-only draft once. The caller verifies actual material
/// content separately. Neither task nor plan retains the instruction.
pub fn interpret(intent: &Intent, input: &LocalInput, snapshot: &Snapshot) -> Task {
    let mut task = Task {
        intent: intent.clone(),
        policy_revision: snapshot.policy.revision.clone(),
        kinds: BTreeSet::new(),
        goals: Vec::new(),
        required: Vec::new(),
        preferred: BTreeMap::new(),
        metrics: Metrics::None,
        limits: Limits::default(),
        limit_origins: Vec::new(),
        named: Named::default(),
        hold: None,
        goal_issue: None,
        hints: Vec::new(),
    };
    if let Err(action) = parse(&mut task, input, snapshot) {
        task.hold = Some(action);
    }
    task
}

fn parse(task: &mut Task, input: &LocalInput, snapshot: &Snapshot) -> Result<(), Action> {
    if input.text_rev != task.intent.text_rev || input.material_rev != task.intent.material_rev {
        return Err(Action::ReviewDraft);
    }
    for (index, material) in input.materials.iter().enumerate() {
        let (kind, capability) = match material {
            Material::Sheet => (TaskKind::Spreadsheet, ReadSheet),
            Material::Document => (TaskKind::Document, ReadDocument),
            Material::File | Material::Template => (TaskKind::Document, ReadFile),
            Material::ReviewedText => (TaskKind::Document, Text),
            Material::Image => (TaskKind::Media, ReadImage),
            Material::Video => (TaskKind::Media, ReadVideo),
            Material::Audio => (TaskKind::Media, ReadAudio),
            Material::Unverified => return Err(Action::CheckMaterials),
        };
        task.kinds.insert(kind);
        task.required.push((capability, Origin::Material(index)));
    }
    let text = instructions(&input.text)?;
    task.hints = retrieval::hints(&text, &snapshot.cards);
    // Read all restrictions before any goal or attachment inference can
    // short-circuit. A previous turn may already contain the requested file.
    let mut parts = Vec::new();
    for span in clauses(&text) {
        let sentence = text[span.clone()].trim();
        if sentence.is_empty() {
            continue;
        }
        // A clause can also end at an in-sentence qualifier such as
        // "必须" in "扣费前必须先问我". Keep the adjacent condition.
        let tail = text[span.end..]
            .strip_prefix(['，', ','])
            .unwrap_or(&text[span.end..])
            .trim_start_matches([' ', '\t', '\r']);
        let adjacent = first_clause(tail.strip_prefix(['；', ';', '\n']).unwrap_or(tail)).trim();
        // A stop condition can continue on the next line. Never join a name
        // across a line break or semicolon to infer an executor.
        let next = if tail.starts_with(['；', ';', '\n']) {
            ""
        } else {
            adjacent
        };
        let origin = Origin::Sentence(span);
        let restricted = limits::read(sentence, next, adjacent, &origin, task, snapshot)?;
        parts.push((sentence, origin, restricted));
    }
    task.goal_issue = classify(task, parts, &input.materials).err();
    if task.limits.local_only && task.required.iter().any(|(c, _)| *c == Web)
        || task.limits.no_tools && task.required.iter().any(|(c, _)| *c == Tools)
    {
        return Err(Action::ClarifyLimits);
    }
    Ok(())
}

fn classify(
    task: &mut Task,
    parts: Vec<(&str, Origin, bool)>,
    materials: &[Material],
) -> Result<(), Action> {
    let mut metrics = Metrics::None;
    let mut text_only = false;
    let mut forbid_slides = false;
    for (sentence, origin, restricted) in parts {
        let metric = read_metrics(sentence, &mut metrics);
        text_only |= any(
            sentence,
            &[
                "只写大纲",
                "只要大纲",
                "仅需大纲",
                "只输出文字",
                "outline only",
                "text only",
            ],
        );
        if negated(sentence) {
            forbid_slides |= any(
                sentence,
                &["幻灯片", "演示文稿", "ppt", "slides", "powerpoint"],
            );
            if any(
                sentence,
                &[
                    "修改原",
                    "改动原",
                    "覆盖原",
                    "overwrite",
                    "change the original",
                ],
            ) {
                task.required.push((PreserveOriginal, origin));
            }
            continue;
        }
        let optional = any(
            sentence,
            &[
                "尽量",
                "最好",
                "优先",
                "其次",
                "最后考虑",
                "希望",
                "如有可能",
                "prefer",
                "if possible",
                "ideally",
            ],
        );
        let featured = features(task, sentence, &origin, optional, materials)?;
        if optional && featured {
            continue;
        }
        goals(
            task,
            sentence,
            &origin,
            materials,
            restricted || metric || featured,
        )?;
    }
    if text_only && task.goals.iter().any(|g| g.output != Output::Reply)
        || forbid_slides && task.goals.iter().any(|g| g.output == Output::Slides)
    {
        return Err(Action::ClarifyGoal);
    }
    task.metrics = metrics;
    Ok(())
}

// Replace quoted data with spaces of the same UTF-8 length. Locations remain
// offsets into the original draft even across CJK, inline code and code blocks.
fn instructions(input: &str) -> Result<String, Action> {
    let mut text = String::with_capacity(input.len());
    let mut end: Option<&str> = None;
    let mut literal_paragraph = false;
    let word = |c: char| c.is_ascii_alphanumeric();
    let quoted = |s: &str| s.starts_with(['“', '‘', '「', '『', '《', '"', '\'', '`']);
    for line in input.split_inclusive('\n') {
        let mut rest = line;
        if end.is_none() {
            let trimmed = line.trim_start();
            literal_paragraph &= !trimmed.is_empty() && !quoted(trimmed);
            let mut subject = false;
            let data = if literal_paragraph || trimmed.starts_with('>') {
                Some(line)
            } else {
                trimmed.split_once(['：', ':']).and_then(|(label, body)| {
                    let start = label
                        .char_indices()
                        .rev()
                        .find(|&(i, c)| clause_break(label, i, c))
                        .map_or(0, |(i, c)| i + c.len_utf8());
                    let body_label = label[start..].trim();
                    subject = matches!(body_label, "主题" | "邮件主题")
                        || body_label.eq_ignore_ascii_case("subject")
                        || body_label.eq_ignore_ascii_case("email subject");
                    if !subject
                        && !matches!(
                            body_label,
                            "引用" | "引用文档" | "原文" | "资料原文" | "参考材料"
                        )
                        && !matches!(body_label, "正文" | "邮件正文")
                        && !["body", "email body"]
                            .iter()
                            .any(|p| body_label.eq_ignore_ascii_case(p))
                        && !label.ends_with("以下原文")
                        && !label.ends_with("翻译以下文字")
                        && !label.eq_ignore_ascii_case("quoted text")
                        && !label.eq_ignore_ascii_case("reference text")
                    {
                        return None;
                    }
                    // A heading by itself introduces a data paragraph. Paired
                    // quotes on this line end at their own closing delimiter.
                    let value = body.trim_start();
                    literal_paragraph = !subject && value.is_empty();
                    (!quoted(value)).then_some(body)
                })
            };
            if let Some(body) = data {
                text.push_str(&line[..line.len() - body.len()].to_ascii_lowercase());
                // A subject occupies one clause. A following sentence can
                // still contain a separate instruction on the same line.
                let end = if subject {
                    first_clause(body).len()
                } else {
                    body.len()
                };
                let (body, tail) = body.split_at(end);
                text.extend(body.bytes().map(|b| if b == b'\n' { '\n' } else { ' ' }));
                rest = tail;
            }
        }
        while !rest.is_empty() {
            if let Some(close) = end {
                // Don't close a single-quoted translation at a contraction.
                let closing = rest.match_indices(close).find(|&(i, _)| {
                    close != "'" || !rest[..i].ends_with(word) || !rest[i + 1..].starts_with(word)
                });
                let len = if let Some((at, _)) = closing {
                    end = None;
                    at + close.len()
                } else {
                    rest.len()
                };
                text.extend(
                    rest[..len]
                        .bytes()
                        .map(|b| if b == b'\n' { '\n' } else { ' ' }),
                );
                rest = &rest[len..];
            } else if rest.starts_with('"') && text.ends_with(|c: char| c.is_ascii_digit()) {
                // A measurement such as 12" must not swallow a later limit.
                text.push('"');
                rest = &rest[1..];
            } else if rest.starts_with('\'') && !text.ends_with(word) && rest[1..].contains('\'') {
                text.push(' ');
                rest = &rest[1..];
                end = Some("'");
            } else if let Some((open, close)) = [
                ("```", "```"),
                ("`", "`"),
                ("“", "”"),
                ("‘", "’"),
                ("「", "」"),
                ("『", "』"),
                ("《", "》"),
                ("\"", "\""),
            ]
            .into_iter()
            .find(|(open, _)| rest.starts_with(open))
            {
                text.extend(std::iter::repeat_n(' ', open.len()));
                rest = &rest[open.len()..];
                end = Some(close);
            } else {
                let c = rest.chars().next().unwrap();
                text.push(c.to_ascii_lowercase());
                rest = &rest[c.len_utf8()..];
            }
        }
    }
    if end.is_some() {
        return Err(Action::ClarifyGoal);
    }
    Ok(text)
}

// Read a whole amount, never part of a decimal, grouped number or version.
pub(super) fn numeric_zero(s: &str, at: usize) -> Option<(usize, &str)> {
    let numeric = |c: char| c.is_ascii_digit() || matches!(c, '.' | ',' | '_');
    if s[..at].ends_with(numeric) {
        return None;
    }
    let n = s[at..].split(|c| !numeric(c)).next()?;
    matches!(n, "0" | "0.0" | "0.00").then_some((at, n))
}

const SEPARATORS: &[char] = &['，', '；', ';', '。', '！', '!', '？', '?', '\n'];

// Spaces are optional after a sentence. Keep decimal/version components
// and dotted identifiers together unless a new directive is explicit.
fn period_break(before: &str, after: &str) -> bool {
    let digit = |c: char| c.is_ascii_digit();
    if after.starts_with(digit) {
        // A leading fraction like ".50 USD" must stay attached to its
        // budget, including when the amount needs clarification.
        return !before.ends_with(digit)
            && numeric_zero(after, 0).is_some_and(|(_, n)| {
                let rest = &after[n.len()..];
                let tail = rest
                    .split(|c| matches!(c, ',' | '.') || SEPARATORS.contains(&c))
                    .next()
                    .unwrap_or_default();
                limits::cost_noun(&tail.to_ascii_lowercase())
            });
    }
    let label = |c: char| c.is_ascii_alphanumeric() || matches!(c, '-' | '_');
    if !before.ends_with(label) || !after.starts_with(label) {
        return true;
    }
    ["do not ", "please ", "process ", "zero "].iter().any(|p| {
        after
            .get(..p.len())
            .is_some_and(|start| start.eq_ignore_ascii_case(p))
    })
}

// Use the same token boundaries for subject masking and directives.
fn clause_break(text: &str, i: usize, c: char) -> bool {
    let after = &text[i + c.len_utf8()..];
    let digit = |c: char| c.is_ascii_digit();
    match c {
        ',' => !(text[..i].ends_with(digit) && after.starts_with(digit)),
        '.' => period_break(&text[..i], after),
        _ => SEPARATORS.contains(&c),
    }
}

fn first_clause(text: &str) -> &str {
    text.char_indices()
        .find(|&(i, c)| clause_break(text, i, c))
        .map_or(text, |(i, _)| &text[..i])
}

fn wrapped_predicate(before: &str, rest: &str) -> bool {
    let before = before.trim_end();
    let tail = rest.trim_start_matches([' ', '\t']);
    (before.ends_with("必须") || before.ends_with("must") || before.ends_with("must be"))
        && [
            "是", "为", "在", "全程", "免费", "be ", "run ", "stay ", "free", "local",
        ]
        .iter()
        .any(|p| tail.starts_with(p))
}

fn clauses(text: &str) -> Vec<Range<usize>> {
    let mut spans = Vec::new();
    let mut start = 0;
    for (i, c) in text.char_indices() {
        let rest = &text[i..];
        let before = &text[start..i];
        if rest.starts_with("交给") && limits::negates_assignment(before) {
            continue;
        }
        // In "介绍产品时必须…", the introduction is the goal. The clause
        // after the time marker constrains how the work is done.
        let punctuation = clause_break(text, i, c);
        if !punctuation
            && limits::after_topic(before, rest)
            && !first_clause(rest).ends_with("是什么意思")
        {
            spans.push(start..i);
            start = i;
            continue;
        }
        // Keep a requirement attached to its subject, including a wrapped
        // predicate. Do not join names or other directives across lines.
        if (rest.starts_with("必须") || rest.starts_with("must "))
            && limits::predicate(before, first_clause(rest))
            || c == '\n' && wrapped_predicate(before, &rest[1..])
        {
            continue;
        }
        // A leading tool name consumes the initial “用”. Read a later
        // selector independently, just as we would after a comma.
        let tool_qualifier = (rest.starts_with(['只', '仅', '由', '让', '@'])
            || rest.starts_with("限用")
            || rest.starts_with("指定")
            || rest.starts_with("使用")
            || before.ends_with(['且', '并']))
            && !limits::negates_assignment(before)
            && requests_bash_tool(before.trim_start());
        if i > start && (limits::embedded_exclusion(before, rest) || tool_qualifier) {
            spans.push(start..i);
            start = i;
            continue;
        }
        if punctuation {
            if i > start {
                spans.push(start..i);
            }
            start = i + c.len_utf8();
        } else if i > start
            && [
                "只用项目",
                "只能使用项目",
                "仅限项目",
                "只用模型",
                "交给",
                "请用",
                "请让",
                "请指定",
                "只用服务",
                "限用项目",
                "仅用项目",
                "只用账号",
                "只用来源",
                "仅使用",
                "尽量",
                "其次",
                "必须",
                "优先保留",
                "不得外发",
                "仅本地",
                "仅本机",
                "只在本地",
                "不要上传",
                "prefer ",
                "only use ",
                "must ",
                "do not ",
            ]
            .iter()
            .any(|p| rest.starts_with(p))
        {
            spans.push(start..i);
            start = i;
        }
    }
    if start < text.len() {
        spans.push(start..text.len());
    }
    spans
}

fn negated(s: &str) -> bool {
    let s = limits::directive(s);
    [
        "勿",
        "别",
        "不调用",
        "不允许",
        "严禁",
        "不许",
        "不用",
        "不要",
        "无需",
        "不必",
        "不做",
        "不需要",
        "不能",
        "禁止",
        "不得",
        "do not ",
        "don't ",
        "no need ",
        "skip ",
        "without ",
        "must not ",
    ]
    .iter()
    .any(|p| s.starts_with(p))
}

fn read_metrics(s: &str, metrics: &mut Metrics) -> bool {
    use Metrics::*;
    let cost = any(
        s,
        &[
            "便宜",
            "省钱",
            "节省费用",
            "费用低",
            "费用最低",
            "成本最低",
            "低成本",
            "费用优先",
            "优先费用",
            "优先价格",
            "cheap",
            "lower cost",
            "lowest cost",
        ],
    );
    let time = any(
        s,
        &[
            "尽快",
            "更快",
            "最快",
            "耗时短",
            "时间短",
            "耗时最短",
            "省时",
            "速度优先",
            "优先速度",
            "时间优先",
            "优先时间",
            "faster",
            "fastest",
            "quickly",
        ],
    );
    if negated(s) || !cost && !time {
        return false;
    }
    let first = any(s, &["优先", "最重要", "first"]);
    let second = any(s, &["其次", "再考虑", "then "]);
    *metrics = match (*metrics, cost, time) {
        (_, true, true) if any(s, &["费用优先", "优先费用", "便宜优先"]) => {
            CostThenTime
        }
        (_, true, true) if any(s, &["速度优先", "时间优先", "优先速度", "优先时间"]) => {
            TimeThenCost
        }
        (Time, true, _) if second => TimeThenCost,
        (Cost, _, true) if second => CostThenTime,
        (Time, true, _) if first => CostThenTime,
        (Cost, _, true) if first => TimeThenCost,
        (Time, true, _) | (Cost, _, true) | (_, true, true) | (Both, _, _) => Both,
        (_, true, _) => Cost,
        _ => Time,
    };
    true
}

fn features(
    task: &mut Task,
    s: &str,
    origin: &Origin,
    optional: bool,
    materials: &[Material],
) -> Result<bool, Action> {
    let mut found = false;
    for (capability, terms) in [
        (UseTemplate, &["模板", "模版", "template"][..]),
        (
            PreserveFormula,
            &[
                "保留公式",
                "保留所有公式",
                "保留原公式",
                "公式不变",
                "keep formulas",
                "preserve formulas",
            ][..],
        ),
        (
            PreserveLayout,
            &["版式", "排版", "布局", "layout", "formatting"][..],
        ),
        (PreserveNotes, &["备注", "批注", "notes", "comments"][..]),
        (
            PreserveOriginal,
            &[
                "原件不变",
                "保留原件",
                "不覆盖原",
                "原表不变",
                "keep the original",
            ][..],
        ),
    ] {
        if !any(s, terms) {
            continue;
        }
        found = true;
        if optional {
            let level = if any(s, &["优先", "第一", "first"]) {
                0
            } else if any(s, &["其次", "第二", "then "]) {
                2
            } else if s.contains("最后考虑") {
                3
            } else {
                1
            };
            if capability != UseTemplate || materials.contains(&Material::Template) {
                task.preferred
                    .entry(level)
                    .or_default()
                    .push((capability, origin.clone()));
            }
            continue;
        }
        if capability == UseTemplate && !materials.contains(&Material::Template) {
            return Err(Action::AddTemplate);
        }
        if capability == PreserveFormula {
            if !materials.contains(&Material::Sheet) {
                return Err(Action::AddSheet);
            }
            task.kinds.insert(TaskKind::Spreadsheet);
        }
        task.required.push((capability, origin.clone()));
    }
    Ok(found)
}

fn count(s: &str, units: &[&str]) -> Result<Option<u32>, Action> {
    let mut found = None;
    for unit in units {
        for (at, _) in s.match_indices(unit) {
            let prefix = s[..at].trim_end();
            let before = prefix.trim_end_matches(|c: char| {
                c.is_ascii_digit() || "零一二两三四五六七八九十百千".contains(c)
            });
            let number = &prefix[before.len()..];
            if number.is_empty() || before.ends_with('第') {
                continue;
            }
            let digit = |n: &str| -> Option<u32> {
                if n == "两" {
                    return Some(2);
                }
                if n.chars().count() != 1 {
                    return None;
                }
                "零一二三四五六七八九"
                    .chars()
                    .position(|c| n.starts_with(c))
                    .map(|v| v as u32)
            };
            let value = if let Some((high, low)) = number.split_once('十') {
                let high = if high.is_empty() {
                    1
                } else {
                    digit(high).ok_or(Action::ClarifyGoal)?
                };
                let low = if low.is_empty() {
                    0
                } else {
                    digit(low).ok_or(Action::ClarifyGoal)?
                };
                high * 10 + low
            } else {
                digit(number)
                    .or_else(|| number.parse().ok())
                    .ok_or(Action::ClarifyGoal)?
            };
            if value == 0 || found.is_some_and(|old| old != value) {
                return Err(Action::ClarifyGoal);
            }
            found = Some(value);
        }
    }
    Ok(found)
}

// An unqualified "用 Bash 工具" names an operation. A registered executor
// with that name still takes precedence in the binding check.
pub(super) fn requests_bash_tool(sentence: &str) -> bool {
    let s = limits::directive(sentence);
    s.strip_prefix('用')
        .or_else(|| s.strip_prefix("使用"))
        .and_then(|s| s.trim_start().strip_prefix("bash"))
        .and_then(|s| s.trim_start().strip_prefix("工具"))
        .is_some_and(|s| {
            let tail = s.trim_start();
            tail.is_empty()
                || tail.starts_with('在')
                || tail.starts_with("运行")
                || tail.starts_with("执行")
                || tail.starts_with("前台")
        })
}

fn goals(
    task: &mut Task,
    s: &str,
    origin: &Origin,
    materials: &[Material],
    modifier: bool,
) -> Result<(), Action> {
    let mut required = BTreeSet::new();
    let mut kinds = BTreeSet::new();
    let mut outputs = BTreeSet::new();
    let has_sheet = materials.contains(&Material::Sheet);
    let formula = task
        .required
        .iter()
        .any(|(c, at)| *c == PreserveFormula && at == origin);
    let sheet = formula
        || any(
            s,
            &[
                "表格",
                "原表",
                "样表",
                "工作簿",
                "电子表",
                "数据表",
                "xlsx",
                "excel",
                "spreadsheet",
                "workbook",
            ],
        );
    let document = any(
        s,
        &[
            "文档", "文件", "文章", "报告", "合同", "document", "docx", "pdf",
        ],
    );
    let read = any(
        s,
        &[
            "读取",
            "读懂",
            "总结",
            "阅读",
            "查看",
            "提取",
            "分析",
            "概括",
            "解读",
            "read ",
            "summarize",
            "extract",
            "analyze",
        ],
    );
    let write = formula
        || any(
            s,
            &[
                "生成",
                "写",
                "新建",
                "创建",
                "制作",
                "做",
                "交回",
                "导出",
                "另存",
                "副本",
                "修改",
                "编辑",
                "保留公式",
                "copy",
                "create",
                "write",
                "edit",
                "make ",
                "generate",
                "save ",
                "return ",
            ],
        );
    let response = any(
        s,
        &[
            "大纲",
            "摘要",
            "解释",
            "邮件",
            "回复",
            "文案",
            "比较",
            "对比",
            "回答",
            "翻译",
            "outline",
            "summary",
            "explain",
            "compare",
            "translate",
            "reply",
        ],
    );
    // A required format can occupy a separate clause from the writing verb.
    let delivery = any(s, &["输出", "交付"])
        || ["格式为", "最终格式为", "必须是", "最终要"]
            .iter()
            .any(|p| s.starts_with(p));
    let file = formula
        || delivery && s.contains("文档") && !response
        || any(
            s,
            &[
                "另存",
                "导出",
                "副本",
                "可编辑",
                "文件",
                "xlsx",
                "docx",
                "pptx",
                "html",
                "editable",
                "copy",
                "save ",
                "export",
                "file ",
            ],
        );
    let slides = any(s, &["幻灯片", "演示文稿", "ppt", "slides", "powerpoint"]);
    let write = write || (file || slides) && delivery;
    let project = any(
        s,
        &[
            "项目代码",
            "代码仓库",
            "代码库",
            "工程文件",
            "修复",
            "重构",
            "repository",
            "codebase",
            "refactor",
            "fix ",
        ],
    );
    let code = project
        || any(s, &["代码", "编程", "函数", "脚本", "程序", "debug"])
        || s.split(|c: char| !c.is_ascii_alphanumeric())
            .any(|word| matches!(word, "code" | "script" | "program"));
    let research = any(
        s,
        &[
            "研究",
            "调研",
            "查找",
            "查证",
            "搜索",
            "检索",
            "搜集",
            "查资料",
            "research",
            "search ",
            "look up",
        ],
    );
    let web = any(
        s,
        &[
            "联网查",
            "上网",
            "网页搜索",
            "访问网页",
            "浏览网页",
            "打开网页",
            "网络搜索",
            "web search",
            "browse ",
            "online search",
        ],
    );
    let tools = !any(
        s,
        &[
            "不要使用工具",
            "不调用工具",
            "不用工具",
            "no tools",
            "without tools",
            "do not use tools",
        ],
    ) && any(
        s,
        &[
            "调用工具",
            "使用工具",
            "运行命令",
            "操作网页",
            "use tools",
            "run the command",
        ],
    );
    let tools = tools || requests_bash_tool(s);
    let html = any(
        s,
        &[
            "html",
            "生成网页",
            "制作网页",
            "创建网页",
            "做网页",
            "生成网站",
            "web page",
        ],
    );
    let image = any(
        s,
        &[
            "读图",
            "图中",
            "图片内容",
            "图像内容",
            "这张图",
            "看图",
            "the image",
            "this image",
        ],
    );
    let audio = any(s, &["音频", "录音", "语音", "audio"]);
    let video = any(s, &["视频", "video"]);
    let original_sheet = any(
        s,
        &[
            "原表",
            "样表",
            "原工作簿",
            "original sheet",
            "sample spreadsheet",
        ],
    );
    if original_sheet && !has_sheet {
        return Err(Action::AddSheet);
    }
    if any(s, &["附件", "附表", "所附", "attached", "attachment"]) && materials.is_empty() {
        return Err(Action::CheckMaterials);
    }
    if image && !materials.contains(&Material::Image)
        || audio && !materials.contains(&Material::Audio)
        || video && !materials.contains(&Material::Video)
    {
        return Err(Action::CheckMaterials);
    }
    if image || audio || video {
        kinds.insert(TaskKind::Media);
    }
    if read || document {
        kinds.insert(TaskKind::Document);
    }
    if sheet || has_sheet && file {
        kinds.insert(TaskKind::Spreadsheet);
        if read || original_sheet {
            required.insert(ReadSheet);
        }
        if write && (file || !response) {
            outputs.insert(Output::Sheet);
            required.insert(EditableSheet);
        }
    }
    if document && read && !sheet && !materials.contains(&Material::ReviewedText) {
        required.insert(ReadDocument);
    }
    if slides && !response && (write || file) {
        outputs.insert(Output::Slides);
        kinds.insert(TaskKind::Document);
        required.insert(Slides);
    }
    if html && write {
        kinds.insert(TaskKind::WebTools);
        outputs.insert(Output::Html);
        required.insert(Html);
    }
    if code {
        kinds.insert(TaskKind::Programming);
        required.insert(Code);
        if project && (write || any(s, &["修复", "重构", "refactor", "fix "])) {
            outputs.insert(Output::ProjectChange);
            required.insert(ModifyProject);
        }
    }
    if research {
        kinds.insert(TaskKind::Research);
        required.insert(Research);
    }
    if web || tools {
        kinds.insert(TaskKind::WebTools);
        if web {
            required.insert(Web);
        }
        if tools {
            required.insert(Tools);
        }
    }
    if outputs.is_empty() && write && file {
        if document || any(s, &["可编辑", "editable"]) {
            outputs.insert(Output::Document);
            required.insert(EditableDocument);
            kinds.insert(TaskKind::Document);
        } else {
            outputs.insert(Output::File);
        }
    }
    if !outputs.is_empty() {
        required.insert(WriteFile);
    } else if response || read || write || !kinds.is_empty() || !modifier && conversational(s) {
        outputs.insert(Output::Reply);
        required.insert(Text);
        if kinds.is_empty() {
            kinds.insert(TaskKind::Writing);
        }
    } else if !modifier {
        // A fixed target may handle a free-form request. An automatic draft
        // must have an identifiable goal; arbitrary text is not a permission.
        return Ok(());
    }
    let pages = count(s, &["页", "page"])?;
    let copies = count(s, &["份", "copies"])?;
    task.kinds.extend(kinds);
    task.required
        .extend(required.into_iter().map(|cap| (cap, origin.clone())));
    for output in outputs {
        if task.goals.iter().any(|g| {
            g.output == output
                && (g.pages.zip(pages).is_some_and(|(a, b)| a != b)
                    || g.copies.zip(copies).is_some_and(|(a, b)| a != b))
        }) {
            return Err(Action::ClarifyGoal);
        }
        task.goals.push(Deliverable {
            output,
            pages,
            copies,
            origin: origin.clone(),
        });
    }
    Ok(())
}

fn conversational(s: &str) -> bool {
    !limits::directive(s).is_empty()
        && any(
            s,
            &[
                "你好",
                "您好",
                "请问",
                "怎么",
                "什么",
                "为什么",
                "如何",
                "多少",
                "说说",
                "帮我",
                "给我",
                "介绍",
                "推荐",
                "说明",
                "回答",
                "hello",
                "hi ",
                "what ",
                "why ",
                "how ",
                "tell me ",
                "describe ",
            ],
        )
}
