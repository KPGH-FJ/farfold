import { basename, type PromptBlock } from "../runtime/sessions";
import { AUDIO_INPUT } from "../runtime/audio_input";
import { COMPOSER_CONTROLS as C } from "../runtime/composer_strings";
import { STRINGS } from "../runtime/strings";

const identities = new WeakMap<readonly PromptBlock[], number>();
let nextIdentity = 0;

export function queuedMessageKey(blocks: readonly PromptBlock[]) {
  let id = identities.get(blocks);
  if (id === undefined) {
    id = ++nextIdentity;
    identities.set(blocks, id);
  }
  return id;
}

export function QueuedMessagePreview({
  blocks,
}: {
  blocks: readonly PromptBlock[];
}) {
  const text = blocks
    .map((block) => {
      switch (block.type) {
        case "text":
          return block.text;
        case "audio":
          return AUDIO_INPUT.title;
        case "image":
          return STRINGS.composer.imageChip;
        case "resource":
          return `[${basename(block.resource.uri)}]`;
        default:
          return `[${block.name}]`;
      }
    })
    .join("\n");
  if (text.length <= 60 && !text.includes("\n")) return <span>{text}</span>;
  const firstLine = text.trimStart().split(/\r?\n/, 1)[0];
  const summary =
    firstLine.length > 60 ? `${firstLine.slice(0, 60)}…` : firstLine;
  return (
    <details className="queue-message-preview">
      <summary aria-label={C.queuedFull(summary)}>{summary}</summary>
      <div className="queue-message-full">{text}</div>
    </details>
  );
}
