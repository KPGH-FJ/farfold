import { useState } from "react";
import {
  composerDrafts,
  draftTextEdit,
  type ComposerDraft,
} from "../runtime/drafts";
import type { ComposerAction } from "../runtime/commands";

type Choice = { kind: "file"; cwd: string; path: string } | ComposerAction;
type Suggestions = {
  owner: string;
  mentionAt?: number;
  dismissed?: boolean;
  choice?: Choice;
  target?: string;
  asked?: boolean;
};

// Navigation can unmount the editor. Keep the user's intent with this exact
// live draft only. Scans, DOM nodes and callbacks never survive a switch.
const suggestions = new WeakMap<object, Suggestions>();

export function useDraftSuggestions(
  owner: string,
  input: ComposerDraft,
  target: string,
) {
  const [, refresh] = useState(0);
  const edit = draftTextEdit(input);
  const saved = suggestions.get(edit);
  const state = saved?.owner === owner ? saved : undefined;
  const choice = state?.choice;

  function update(next: Suggestions | undefined) {
    if (composerDrafts.read(owner) !== input) return;
    if (next) suggestions.set(edit, next);
    else suggestions.delete(edit);
    refresh((n) => n + 1);
  }

  function selectedIndex(
    actions: readonly ComposerAction[],
    files: readonly string[],
    cwd: string | null,
  ) {
    if (!choice) return 0;
    if (choice.kind === "file")
      return cwd === choice.cwd ? files.indexOf(choice.path) : -1;
    if (state.target !== target) return -1;
    return actions.findIndex(
      (item) =>
        item.kind === choice.kind &&
        item.label === choice.label &&
        item.insert === choice.insert,
    );
  }

  return {
    mentionAt: state?.mentionAt ?? -1,
    dismissed: state?.dismissed ?? false,
    dismiss: () => update({ owner, dismissed: true }),
    close: () => update(undefined),
    select: (item: Choice) => update({ ...state, owner, target, choice: item }),
    hasCommandChoice: !!choice && choice.kind !== "file",
    requestFolder: (ask: () => void) => {
      const current = suggestions.get(edit);
      if (
        composerDrafts.read(owner) !== input ||
        current?.owner !== owner ||
        current.mentionAt === undefined ||
        current.asked
      )
        return;
      current.asked = true;
      ask();
    },
    selectedIndex,
    // A deliberate retry starts a new search. A return to the editor
    // instead resolves the old path against the newly loaded results.
    resetChoice: () => update({ ...state, owner, choice: undefined }),
  };
}

export function withMention(owner: string, draft: ComposerDraft, at: number) {
  if (at >= 0) {
    const previous = suggestions.get(draftTextEdit(composerDrafts.read(owner)));
    const asked =
      previous?.owner === owner && previous.mentionAt === at && previous.asked;
    suggestions.set(draftTextEdit(draft), { owner, mentionAt: at, asked });
  }
  return draft;
}
