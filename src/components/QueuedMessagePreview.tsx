import type { PromptBlock } from "../runtime/session_types";
import { resourceLabel, savedLinkPath } from "../runtime/attachment_labels";
import { AUDIO_INPUT } from "../runtime/audio_input";
import { COMPOSER_CONTROLS as C } from "../runtime/composer_strings";
import { STRINGS } from "../runtime/strings";
import { useComposerDraft } from "../runtime/drafts";
import type { firstPromptDisplay } from "../runtime/prompt_admission";

export function WaitingFirstMessage({
  prompt,
}: {
  prompt: NonNullable<ReturnType<typeof firstPromptDisplay>>;
}) {
  // A later edit, even one with equal text, is independent of the held input.
  if (useComposerDraft("new") === prompt.input) return null;
  return (
    <div className="queued" data-copy-exclude>
      <span className="q-tag">{C.originalInput}</span>
      <QueuedMessagePreview blocks={prompt.blocks} fullLabel={C.originalFull} />
    </div>
  );
}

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
  fullLabel = C.queuedFull,
}: {
  blocks: readonly PromptBlock[];
  fullLabel?: (summary: string) => string;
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
        case "resource_link": {
          const path = savedLinkPath(block.name, block.uri);
          // Keep the summary short. The saved path belongs in the full view.
          return `[${resourceLabel(block)}]${path ? `\n${path}` : ""}`;
        }
        case "resource":
          return `[${resourceLabel(block)}]`;
      }
    })
    .join("\n");
  if (text.length <= 60 && !text.includes("\n")) return <span>{text}</span>;
  const firstLine = text.trimStart().split(/\r?\n/, 1)[0];
  const summary =
    firstLine.length > 60 ? `${firstLine.slice(0, 60)}…` : firstLine;
  return (
    <details
      className="queue-message-preview"
      onToggle={({ currentTarget }) => {
        if (!currentTarget.open) return;
        // Reveal just this row. Scrolling its ancestors can displace the transcript.
        const item = currentTarget.closest(".queued");
        const list = item?.closest(".queue-items");
        if (!item || !list) return;
        const row = item.getBoundingClientRect();
        const bounds = list.getBoundingClientRect();
        if (row.top < bounds.top || row.bottom > bounds.bottom)
          list.scrollTop += row.top - bounds.top;
      }}
    >
      <summary aria-label={fullLabel(summary)}>{summary}</summary>
      <div className="queue-message-full" tabIndex={0}>
        {text}
      </div>
    </details>
  );
}
