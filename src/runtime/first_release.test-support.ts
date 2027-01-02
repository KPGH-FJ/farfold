import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "../../src-tauri/src");
export const idsPath = resolve(root, "acp_client/first_release.rs");
export const catalogPath = resolve(root, "agent_catalog.rs");
const release = readFileSync(idsPath, "utf8");
export const catalog = readFileSync(catalogPath, "utf8");
const included =
  release.match(/const INCLUDED:[\s\S]*?=\s*&?\[([\s\S]*?)\];/)?.[1] ?? "";
export const ids = [...included.matchAll(/"([a-z0-9-]+)"/g)].map(
  (row) => row[1],
);
const definitions = catalog.slice(
  catalog.indexOf("pub fn builtin_defs()"),
  catalog.indexOf("pub struct RegistryAgent"),
);
export const builtinIds = new Map(
  [...definitions.matchAll(/AgentDef\s*\{([\s\S]*?)\n\s*\}/g)].flatMap(
    (row) => {
      const id = row[1].match(/\bid: "([^"]+)"/)?.[1];
      const registryId = row[1].match(/\bregistry_id: "([^"]+)"/)?.[1];
      return id && registryId ? [[registryId, id] as const] : [];
    },
  ),
);

export const firstRelease = ids.map((registryId) => ({
  registryId,
  id: builtinIds.get(registryId) ?? "registry:" + registryId,
}));
