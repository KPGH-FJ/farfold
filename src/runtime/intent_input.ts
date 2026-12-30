import type { PromptBlock } from "./session_types";
import { resourceDocumentText } from "./prompt_blocks";

// Array identity follows one queue entry, even when two editors submit the
// same words. A restarted queue never recovers a one-shot automatic reference.
type Authority =
  { reference: string; automatic: boolean } | { authorization: string };
const selected = new WeakMap<PromptBlock[], Authority>();
export const bindPreparedIntent = (
  blocks: PromptBlock[],
  reference: string,
  automatic = false,
) => selected.set(blocks, { reference, automatic });

export function automaticFirstSend(blocks: PromptBlock[]) {
  const pending = selected.get(blocks);
  return !!pending && "reference" in pending && pending.automatic;
}

export function clearPreparedIntent(blocks: PromptBlock[], reference: string) {
  const pending = selected.get(blocks);
  if (pending && "reference" in pending && pending.reference === reference)
    selected.delete(blocks);
}

export function clearManualAuthority(blocks: PromptBlock[]) {
  const pending = selected.get(blocks);
  if (!pending || ("reference" in pending && pending.automatic)) return;
  selected.delete(blocks);
  return "reference" in pending ? pending.reference : undefined;
}

export const bindManualAuthority = (
  blocks: PromptBlock[],
  authorization: string,
) => selected.set(blocks, { authorization });

export function localInput(blocks: readonly PromptBlock[]) {
  return blocks.map((block) => {
    switch (block.type) {
      case "text":
        return { type: block.type, text: block.text };
      case "image":
      case "audio":
        return {
          type: block.type,
          data: block.data,
          mimeType: block.mimeType,
          ...(block.type === "image" && block.uri ? { uri: block.uri } : {}),
        };
      case "resource_link":
        return {
          type: block.type,
          name: block.name,
          uri: block.uri,
          ...(block.mimeType ? { mimeType: block.mimeType } : {}),
        };
      case "resource": {
        const local = resourceDocumentText(block)?.local;
        const { uri, text, mimeType } = block.resource;
        return local
          ? { type: "reviewed", name: local.source.name, text, uri }
          : { type: block.type, uri, text, mimeType };
      }
    }
  });
}

export function dispatchInput(blocks: PromptBlock[]) {
  const owner = selected.get(blocks);
  return owner && "reference" in owner
    ? { preparedIntent: owner.reference }
    : {
        draftInput: localInput(blocks),
        ...(owner && { manualAuthorization: owner.authorization }),
      };
}
