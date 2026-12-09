import type { retainedLegacyWork } from "../runtime/drafts";
import { fileBasename, localFileUriPath } from "../runtime/file_paths";
import { MESSAGE_ATTACHMENTS } from "../runtime/message_attachment_strings";
import { promptText } from "../runtime/prompt_blocks";
import { REDESIGN as R } from "../runtime/redesign_strings";
import type { PromptBlock } from "../runtime/session_types";

function names(blocks: readonly PromptBlock[]): string[] {
  return blocks.flatMap((block) => {
    switch (block.type) {
      case "audio":
      case "image":
        return [MESSAGE_ATTACHMENTS.kindNames[block.type]];
      case "resource_link":
        return [block.name];
      case "resource": {
        const path = localFileUriPath(block.resource.uri);
        return [path ? fileBasename(path) : R.legacyUnnamedAttachment];
      }
      case "text":
        return [];
    }
  });
}

export function RetainedLegacyWork({
  entries,
}: {
  entries: ReturnType<typeof retainedLegacyWork>;
}) {
  if (!entries.length) return null;
  return (
    <details className="file-feedback-drafts">
      <summary>{R.legacyUnsentWork(entries.length)}</summary>
      <p>{R.legacyUnsentHint}</p>
      {entries.map(({ key, composers, queue }) => (
        <section key={key}>
          {composers.map(({ kind, draft }) => (
            <div key={kind}>
              <strong>{R.legacyUnsentLabels[kind]}</strong>
              {draft.text && <pre>{draft.text}</pre>}
              {draft.attachments.map((attachment) => (
                <div key={attachment.id}>{attachment.name}</div>
              ))}
              {draft.sendPending && <p>{R.legacyUncertainMessage}</p>}
            </div>
          ))}
          {queue?.outcomeUnknown && <p>{R.legacyUnknownOutcome}</p>}
          {queue?.blocks.length ? (
            <>
              <strong>{R.legacyQueuedMessages}</strong>
              <ol>
                {queue.blocks.map((blocks, index) => {
                  const text = promptText(blocks);
                  return (
                    <li key={index}>
                      {text && <pre>{text}</pre>}
                      {names(blocks).map((name, position) => (
                        <div key={position}>{name}</div>
                      ))}
                      {index === queue.uncertainIndex && (
                        <p>{R.legacyUncertainMessage}</p>
                      )}
                    </li>
                  );
                })}
              </ol>
            </>
          ) : null}
        </section>
      ))}
    </details>
  );
}
