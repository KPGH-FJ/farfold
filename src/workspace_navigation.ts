import type { AgentHubOrigin } from "./components/AgentHub";
import type { LibraryReturnFocus } from "./components/ConversationLibrary";
import type { SettingsTab } from "./components/SettingsPage";
import type { ServiceEditRequest } from "./runtime/credentials";
import type { IndexRow, SidebarRow } from "./runtime/sessions";

export type View = (
  | { kind: "start"; draftFocus?: () => void }
  | { kind: "thread"; key: string }
  | { kind: "library"; returnFocus?: LibraryReturnFocus }
  | { kind: "agents"; entry?: AgentHubOrigin }
  | { kind: "settings"; tab?: SettingsTab; editService?: ServiceEditRequest }
) & { historyImport?: true };

export type OpenRow = IndexRow | SidebarRow;
export type OpenRowIntent = {
  focusDestination?: boolean;
  libraryReturn?: LibraryReturnFocus;
};
