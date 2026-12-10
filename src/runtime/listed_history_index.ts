import type { IndexRow } from "./sessions";
import type { DiscoveredConversation } from "./history_import";

export function listedHistoryIndex(rows: readonly IndexRow[], agentId: string) {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const byNativeId = new Map<string, IndexRow[]>();
  for (const row of rows) {
    if (row.agentId !== agentId || !row.nativeSessionId) continue;
    const owners = byNativeId.get(row.nativeSessionId);
    if (owners) owners.push(row);
    else byNativeId.set(row.nativeSessionId, [row]);
  }
  return {
    byId,
    accepts(row: DiscoveredConversation, savedId: string | undefined) {
      const owners = byNativeId.get(row.nativeSessionId);
      if (!owners || owners.length < 2) return true;
      const exact = owners.filter((owner) => owner.cwd === row.cwd);
      return exact.length === 1 && exact[0].id === savedId;
    },
  };
}
