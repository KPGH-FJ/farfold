import type { PromptBlock } from "./session_types";
import { resourceDocumentText } from "./prompt_blocks";

// Array identity follows one queue entry, even when two editors submit the
// same words. A restarted queue never recovers a one-shot automatic reference.
const selected = new WeakMap<PromptBlock[], string>();
export const bindPreparedIntent = (blocks: PromptBlock[], reference: string) =>
  selected.set(blocks, reference);

export function clearPreparedIntent(blocks: PromptBlock[], reference: string) {
  if (selected.get(blocks) === reference) selected.delete(blocks);
}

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
  const reference = selected.get(blocks);
  return reference
    ? { preparedIntent: reference }
    : { draftInput: localInput(blocks) };
}
