import {
  AirplaneTiltIcon,
  BookOpenIcon,
  PencilLineIcon,
} from "@phosphor-icons/react";
import { WORKSPACE_STRINGS as W } from "../runtime/workspace_strings";
import { composerDrafts } from "../runtime/drafts";

const suggestionIcons = [AirplaneTiltIcon, PencilLineIcon, BookOpenIcon];

export function NewConversationExamples({
  focusComposer,
}: {
  focusComposer: () => void;
}) {
  const useExample = (text: string) => {
    composerDrafts.update("new", (draft) => ({
      ...draft,
      text: draft.text ? `${draft.text}\n${text}` : text,
    }));
    focusComposer();
  };
  return (
    <details className="workspace-examples">
      <summary>{W.exampleTasks}</summary>
      <div className="workspace-suggestions">
        {W.suggestions.map(({ label, text }, index) => {
          const Icon = suggestionIcons[index];
          return (
            <button key={label} type="button" onClick={() => useExample(text)}>
              <Icon size={16} />
              {label}
            </button>
          );
        })}
      </div>
    </details>
  );
}
