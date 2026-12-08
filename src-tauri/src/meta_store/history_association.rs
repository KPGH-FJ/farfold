use super::SessionRow;

/// One saved identity may outlive a change in the folder reported by its Agent.
/// When the same native ID has several saved owners, only the exact folder
/// distinguishes them. A failed match must never pick by order or recency.
pub(crate) fn saved_history_row<'a>(
    index: &'a [SessionRow],
    agent_id: &str,
    native_id: &str,
    cwd: &str,
) -> Result<Option<&'a SessionRow>, &'static str> {
    let mut matches = index
        .iter()
        .filter(|row| {
            row.agent_id == agent_id && row.native_session_id.as_deref() == Some(native_id)
        })
        .peekable();
    let Some(first) = matches.next() else {
        return Ok(None);
    };
    if matches.peek().is_none() {
        return Ok(Some(first));
    }
    let mut exact = std::iter::once(first)
        .chain(matches)
        .filter(|row| row.cwd == cwd);
    match (exact.next(), exact.next()) {
        (Some(row), None) => Ok(Some(row)),
        _ => Err("有多个已加入的对话使用同一标识，请核对原文件夹。"),
    }
}
