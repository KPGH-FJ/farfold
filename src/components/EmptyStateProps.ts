import type { ReactNode } from "react";
import type { AgentCardModel, AgentsState } from "../runtime/agents";
import type { ServiceChoice } from "./ServicePicker";
import type {
  DraftPreparationNavigation,
  PreparedConversationTransition,
  StartedConversationNavigation,
} from "./usePreparedComposerOwner";

export interface EmptyStateProps {
  onNewDraft?: () => void;
  onRestoreDraft?: (key: string) => Promise<boolean>;
  availableFeedbackOwners?: ReadonlySet<string>;
  onPreparedKey?: (key: string | null) => void;
  onPreparedComposerOwner?: (current: (() => boolean) | null) => void;
  onPreparedSaved?: PreparedConversationTransition;
  composerTarget?: HTMLElement | null;
  header?: ReactNode;
  active?: boolean;
  agents: AgentCardModel[];
  discovery?: Pick<
    AgentsState,
    | "loading"
    | "scanning"
    | "directoryRefresh"
    | "errors"
    | "loadError"
    | "rescan"
  >;
  /** Explicit selection from Agent discovery. */
  initialAgentId?: string | null;
  initialAgentRevision?: number;
  initialSelection?: {
    requiresReview?: boolean;
    service: ServiceChoice | null;
    config: Record<string, unknown>;
  };
  onGoSettings: DraftPreparationNavigation;
  onManageServices?: () => void;
  onStarted: StartedConversationNavigation;
  onProjectChange: (cwd: string | null) => void;
}
