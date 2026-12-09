function hasLegacyAgentKey(agentId: string): boolean {
  return (
    (agentId !== "registry" && !agentId.includes(":")) ||
    /^registry:[a-z0-9-]+$/u.test(agentId)
  );
}

function hasLegacyDirectoryKey(cwd: string): boolean {
  const drive = /^(?:[\\]{2}\?[\\])?[A-Za-z]:[/\\]/u.exec(cwd);
  return !(drive ? cwd.slice(drive[0].length) : cwd).includes(":");
}

/** One key across the index, draft storage, and conversation controls. */
export function conversationKey(
  agentId: string,
  cwd: string,
  nativeSessionId: string,
): string {
  if (
    hasLegacyAgentKey(agentId) &&
    hasLegacyDirectoryKey(cwd) &&
    !nativeSessionId.includes(":")
  )
    return `${agentId}:${cwd}:${nativeSessionId}`;

  // Existing keys always contain colons. The escaped v2 form contains none.
  const escape = (part: string) =>
    part.replaceAll("%", "%25").replaceAll("|", "%7C").replaceAll(":", "%3A");
  return `v2.${[agentId, cwd, nativeSessionId].map(escape).join("|")}`;
}

/** A legacy key locates possibly related work, without proving its owner. */
export function legacyConversationKey(current: string): string | undefined {
  if (!current.startsWith("v2.")) return;
  const parts = current
    .slice(3)
    .split("|")
    .map((part) =>
      part.replaceAll("%3A", ":").replaceAll("%7C", "|").replaceAll("%25", "%"),
    );
  const [agent, cwd, native] = parts;
  if (
    agent === undefined ||
    cwd === undefined ||
    native === undefined ||
    parts.length !== 3
  )
    return;
  if (conversationKey(agent, cwd, native) !== current) return;
  return parts.join(":");
}
