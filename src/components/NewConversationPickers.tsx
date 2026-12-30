import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { Check, Plus, X } from "@phosphor-icons/react";
import type { AgentCardModel } from "../runtime/agents";
import { isAgentPresentable } from "../runtime/agent_directory";
import { useDraftRouteRevisions } from "../runtime/session_hooks";
import type { ConfigOptionView } from "../runtime/session_types";
import {
  getServiceCapabilities,
  listCredentials,
  subscribeCredentialChanges,
  type Credential,
  type ServiceCapability,
} from "../runtime/credentials";
import type { UiNotice } from "../runtime/ui_error";
import {
  configurationApplyNotice,
  isConfigurationRestoreNotice,
} from "../runtime/configuration_restore_feedback";
import { NEW_CONVERSATION_PICKER_STRINGS as S } from "../runtime/new_conversation_picker_strings";
import { STRINGS } from "../runtime/strings";
import { emptyServiceGuidance } from "../runtime/service_capability";
import { agentStatus } from "../runtime/agent_status";
import { ACCESS_STRINGS as A } from "../runtime/access_strings";
import { WORKSPACE_STRINGS as W } from "../runtime/workspace_strings";
import { ErrorNotice } from "./ErrorNotice";
import { useModalDialog } from "./useModalDialog";
import { AgentLogo } from "./AgentLogo";
import type { EmptyStateProps } from "./EmptyStateProps";
import { usableAgents } from "./AgentPick";
import { availableServices, type ServiceChoice } from "./ServicePicker";
import { modelChoiceView } from "../runtime/model_choice_view";
import "../new-conversation-pickers.css";

const welcomeAgentOrder = {
  connected: 0,
  installed: 0,
  discovered: 2,
  none: 3,
};

const directLocal = (card: AgentCardModel) =>
  card.status === "discovered" &&
  card.registerable &&
  card.localScanComplete !== false &&
  !!card.discoveredPath;
const canPrepare = (card: AgentCardModel) =>
  card.status === "connected" ||
  card.status === "installed" ||
  card.registerable ||
  card.installable;
const welcomeRank = (card: AgentCardModel) =>
  directLocal(card) ? 1 : canPrepare(card) ? welcomeAgentOrder[card.status] : 4;

function welcomeAgentSuggestions(cards: AgentCardModel[]) {
  return cards
    .filter(
      (card) =>
        isAgentPresentable(card) &&
        (card.status !== "none" || card.installable || card.registerable),
    )
    .sort((a, b) => welcomeRank(a) - welcomeRank(b))
    .slice(0, 3);
}

function welcomeGuidance(
  cards: AgentCardModel[],
  discovery: EmptyStateProps["discovery"],
): { message: string; retry?: () => Promise<void> } {
  const local = cards.find(directLocal);
  if (discovery?.loading || discovery?.scanning)
    return { message: local ? W.welcomeFound(local.name) : W.welcomeScanning };
  if (discovery?.loadError || discovery?.errors.__scan)
    return { message: W.welcomeScanFailed, retry: discovery.rescan };
  if (discovery?.directoryRefresh?.status === "unavailable")
    return {
      message: local
        ? W.welcomeLocal(local.name)
        : cards.some(
              (card) =>
                card.status === "connected" || card.status === "installed",
            )
          ? W.welcomeSaved
          : W.welcomeNoDirectory,
      retry: discovery.rescan,
    };
  if (discovery?.directoryRefresh?.status === "cached")
    return { message: W.welcomeCached, retry: discovery.rescan };
  if (local) return { message: W.welcomeFound(local.name) };
  if (!cards.some(canPrepare)) return { message: W.welcomeBrowse };
  return {
    message: cards.some(
      (card) =>
        (card.status === "none" || card.status === "discovered") &&
        card.installable,
    )
      ? W.welcomeInstall
      : W.welcomeHint,
  };
}

export function NewConversationAgentSuggestions({
  cards: available,
  discovery,
  needsAuth,
  onPrepare,
}: {
  cards: AgentCardModel[];
  discovery?: EmptyStateProps["discovery"];
  needsAuth: (id: string) => boolean;
  onPrepare: (id?: string) => void;
}) {
  const cards = welcomeAgentSuggestions(available);
  const { message, retry } = welcomeGuidance(cards, discovery);
  return (
    <div className="workspace-welcome">
      <h2>{W.welcomeTitle}</h2>
      <p role="status">{message}</p>
      {cards.map((card) => (
        <button
          key={card.id}
          type="button"
          className="workspace-welcome-card"
          onClick={() => onPrepare(card.id)}
        >
          <AgentLogo card={card} />
          <span>{card.name}</span>
          <small>
            {
              agentStatus({
                card,
                authRequired: needsAuth(card.id),
                localScanFailed: !!discovery?.errors.__scan,
              }).label
            }
          </small>
          <strong>
            {!canPrepare(card)
              ? A.viewAccess
              : card.status === "discovered" && !card.registerable
                ? A.viewInstall
                : W.welcomeConnect}
          </strong>
        </button>
      ))}
      <div className="workspace-welcome-actions">
        {retry && (
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => void retry()}
          >
            {W.welcomeRetry}
          </button>
        )}
        <button
          type="button"
          className={cards.length || retry ? "btn btn-text" : "btn btn-ghost"}
          onClick={() => onPrepare()}
        >
          {W.browseAgents}
        </button>
      </div>
    </div>
  );
}

function PickerDialog({
  title,
  titleId,
  children,
  searchField,
  footer,
  busy = false,
  initialFocusRef,
  returnFocusRef,
  onClose,
}: {
  title: string;
  titleId: string;
  children: ReactNode;
  searchField?: ReactNode;
  footer?: ReactNode;
  busy?: boolean;
  initialFocusRef?: RefObject<HTMLElement | null>;
  returnFocusRef?: RefObject<HTMLElement | null>;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { onCancel, onClick } = useModalDialog({
    dialogRef: dialog,
    busy,
    onDismiss: onClose,
    returnFocusRef,
    initialFocusRef,
    backdropDismiss: true,
  });
  const content = (
    <dialog
      ref={dialog}
      className="new-choice-dialog"
      aria-labelledby={titleId}
      aria-busy={busy}
      onCancel={onCancel}
      onClick={onClick}
      onKeyDown={(event) => {
        if (
          event.key === "Escape" &&
          (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)
        ) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
    >
      <header>
        <h2 id={titleId}>{title}</h2>
        <button
          type="button"
          className="icon-btn"
          aria-label={S.close}
          disabled={busy}
          onClick={onClose}
        >
          <X size={18} />
        </button>
      </header>
      {searchField && <div className="new-choice-search">{searchField}</div>}
      <div className="new-choice-body">{children}</div>
      {footer && <footer>{footer}</footer>}
    </dialog>
  );
  // The composer moves into its prepared conversation without a React remount.
  // Moving an open native dialog removes its modal state, so keep its DOM host
  // stable while the opener and the preserved draft move between containers.
  return typeof document === "undefined"
    ? content
    : createPortal(content, document.body);
}

export function NewConversationAgentDialog({
  cards,
  picked,
  prepared,
  needsAuth,
  onPick,
  onPrepare,
  onClose,
  returnFocusRef,
}: {
  cards: AgentCardModel[];
  picked: string | null;
  prepared: (id: string) => boolean;
  needsAuth?: (id: string) => boolean;
  onPick: (id: string) => void;
  onPrepare: (id?: string) => void;
  onClose: () => void;
  returnFocusRef?: RefObject<HTMLElement | null>;
}) {
  const [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const usable = usableAgents(cards, prepared);
  const visible = usable.filter((card) =>
    card.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
  );
  return (
    <PickerDialog
      title={S.agentTitle}
      titleId="new-agent-choice-title"
      onClose={onClose}
      initialFocusRef={search}
      returnFocusRef={returnFocusRef}
    >
      <input
        ref={search}
        className="new-agent-search"
        aria-label={S.agentSearch}
        placeholder={S.agentSearchPlaceholder}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      <div className="new-agent-choices">
        {visible.map((card) => (
          <button
            key={card.id}
            type="button"
            aria-pressed={card.id === picked}
            onClick={() => {
              if (prepared(card.id)) onPick(card.id);
            }}
          >
            <AgentLogo card={card} />
            <span>
              <strong>{card.name}</strong>
              <small>
                {
                  agentStatus({
                    card,
                    authRequired: needsAuth?.(card.id),
                    prepared: prepared(card.id),
                  }).label
                }
              </small>
            </span>
            {card.id === picked && <Check size={16} />}
          </button>
        ))}
        {!usable.length && (
          <p className="new-choice-empty" role="status">
            {S.agentNone}
          </p>
        )}
        {!visible.length && usable.length > 0 && (
          <div className="new-choice-empty">
            <strong role="status">{S.agentEmpty}</strong>
            <button
              type="button"
              className="btn btn-text"
              onClick={() => {
                setQuery("");
                search.current?.focus();
              }}
            >
              {S.clearSearch}
            </button>
          </div>
        )}
      </div>
      <button
        type="button"
        className="new-agent-discover"
        onClick={() => onPrepare()}
      >
        <Plus size={16} />
        {usable.length ? S.addAgent : S.agentExplore}
      </button>
    </PickerDialog>
  );
}

export interface NewConversationModelChoice {
  service: ServiceChoice | null;
  /** Only an existing-settings option, never an API model id. */
  modelValue: string | null;
}

/** Keep the same safe failure notice on the composer and its open model picker. */
export function newConversationPreparationError(
  error: UiNotice | null,
): UiNotice | null {
  return error
    ? {
        ...error,
        message: `${STRINGS.empty.openFailed}：${error.message}`,
      }
    : null;
}

export function NewConversationModelDialog({
  agent,
  value,
  existingOption,
  readingModels = false,
  readError = null,
  existingModelsUnavailable,
  existingSourceHint = S.existingHint,
  onRetryExistingModels,
  onApply,
  onPrepare,
  onManageServices,
  onClose,
  returnFocusRef,
}: {
  agent: AgentCardModel;
  value: NewConversationModelChoice;
  existingOption: ConfigOptionView | null;
  readingModels?: boolean;
  readError?: UiNotice | null;
  existingModelsUnavailable?: string;
  existingSourceHint?: string;
  onRetryExistingModels?: () => void;
  onApply: (choice: NewConversationModelChoice) => Promise<void>;
  onPrepare: () => void;
  onManageServices?: () => void;
  onClose: () => void;
  returnFocusRef?: RefObject<HTMLElement | null>;
}) {
  const [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const selectedItem = useRef<HTMLButtonElement>(null);
  const [selection, setSelection] = useState<NewConversationModelChoice>(
    () => ({
      service: value.service ? { ...value.service } : null,
      modelValue: value.modelValue,
    }),
  );
  const [revision, refresh] = useState(0);
  const route = useDraftRouteRevisions([agent.id]);
  const key = JSON.stringify([agent.id, route, revision]);
  const [lookup, setLookup] = useState<{
    key: string;
    result: [Credential[], ServiceCapability] | null;
  } | null>(null);
  const result = lookup?.key === key ? lookup.result : undefined;
  const loading = result === undefined;
  const loadError = result === null;
  const [records, capability] = result ?? [[], null];
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<UiNotice | null>(null);
  const live = useRef(true);
  const saving = useRef(false);
  const edited = useRef(false);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  useEffect(() => subscribeCredentialChanges(() => refresh((v) => v + 1)), []);
  useEffect(() => {
    if (
      !edited.current &&
      !value.service &&
      typeof existingOption?.currentValue === "string"
    )
      setSelection({ service: null, modelValue: existingOption.currentValue });
  }, [existingOption?.currentValue]);
  useEffect(() => {
    let current = true;
    void Promise.all([
      listCredentials(),
      getServiceCapabilities(agent.id, true),
    ])
      .then((result) => {
        if (current) setLookup({ key, result });
      })
      .catch(() => {
        if (current) setLookup({ key, result: null });
      });
    return () => {
      current = false;
    };
  }, [agent.id, key]);
  const services = availableServices(records, capability);
  const options = modelChoiceView(
    ["option", existingOption?.id ?? ""],
    existingOption?.type === "select" ? existingOption.options : [],
  );
  const term = query.trim().toLocaleLowerCase();
  const matches = (...values: string[]) =>
    !term || values.some((text) => text.toLocaleLowerCase().includes(term));
  const visibleOptions = options.filter((model) =>
    matches(...model.searchTerms, S.existingTitle(agent.name)),
  );
  const visibleServices = services
    .map((item) => ({
      ...item,
      choices: modelChoiceView(
        ["service", item.id, item.revision],
        item.models.map((value) => ({ value, name: value })),
      ).filter((model) => matches(...model.searchTerms, item.label)),
    }))
    .filter((item) => item.choices.length > 0);
  const showCurrent =
    options.length === 0 &&
    !existingModelsUnavailable &&
    matches(S.currentModel, S.existingTitle(agent.name));
  const currentChoice = { service: null, modelValue: null };
  /** W3-1：与 ModelPicker 同一交互——单击或 Enter 即提交，不再有单独确认步。 */
  const flat: { key: string; choice: NewConversationModelChoice }[] = [
    ...visibleOptions.map((model) => ({
      key: model.key,
      choice: {
        service: null,
        modelValue: model.value,
      } as NewConversationModelChoice,
    })),
    ...(options.length === 0 && showCurrent
      ? [
          {
            key: "current",
            choice: currentChoice,
          },
        ]
      : []),
    ...visibleServices.flatMap((item) =>
      item.choices.map((model) => ({
        key: model.key,
        choice: {
          service: { id: item.id, revision: item.revision, model: model.value },
          modelValue: null,
        } as NewConversationModelChoice,
      })),
    ),
  ];
  const flatIndex = new Map(flat.map((item, index) => [item.key, index]));
  const [keyboardKey, setKeyboardKey] = useState<string | null>(null);
  // Pin the first visible search match just like a row chosen with the arrows.
  const firstMatch = term ? flat[0]?.key : undefined;
  useEffect(() => {
    if (keyboardKey === null && firstMatch) setKeyboardKey(firstMatch);
  }, [firstMatch, keyboardKey]);
  const keyboardIndex =
    keyboardKey === null ? undefined : flatIndex.get(keyboardKey);
  const selectedIndex = flat.findIndex(({ choice }) =>
    choice.service
      ? choice.service.id === selection.service?.id &&
        choice.service.model === selection.service.model &&
        choice.service.revision === selection.service.revision
      : !selection.service && choice.modelValue === selection.modelValue,
  );
  // A lost selection must not redirect Enter to a different model or source.
  const defaultIndex = term
    ? 0
    : selection.service ||
        selection.modelValue !== null ||
        existingModelsUnavailable
      ? selectedIndex
      : Math.max(selectedIndex, 0);
  const hiIndex = keyboardKey === null ? defaultIndex : (keyboardIndex ?? -1);
  useEffect(() => {
    if (!term && keyboardIndex === undefined)
      selectedItem.current?.scrollIntoView({ block: "nearest" });
  }, [term, keyboardIndex, loading, readingModels, existingOption, selection]);
  const groups = useRef<HTMLDivElement>(null);
  // After an API failure, switching back requests a fresh list without using a stale model.
  const issueFor = (choice: NewConversationModelChoice) =>
    choice.service
      ? loading || loadError
        ? loading
          ? S.loadingServices
          : S.loadFailed
        : services.some(
              (item) =>
                item.id === choice.service!.id &&
                item.revision === choice.service!.revision &&
                item.models.includes(choice.service!.model),
            )
          ? null
          : S.serviceChanged
      : readError && (!value.service || choice.modelValue !== null)
        ? readError.message || S.applyFailed
        : readingModels
          ? S.readingModels
          : choice.modelValue !== null &&
              !options.some((item) => item.value === choice.modelValue)
            ? S.modelChanged
            : null;
  const issue = issueFor(selection);
  const unavailableReason =
    !capability?.apiTypes.length && capability?.unavailableReason;
  const serviceIssueShown =
    selection.service && (loadError || unavailableReason);
  const applyChoice = async (choice: NewConversationModelChoice) => {
    if (saving.current) return;
    saving.current = true;
    setApplying(true);
    setError(null);
    try {
      await onApply(choice);
      if (live.current) onClose();
    } catch (reason) {
      if (live.current)
        setError(configurationApplyNotice(reason, S.applyFailed));
    } finally {
      saving.current = false;
      if (live.current) setApplying(false);
    }
  };
  const commit = (next: NewConversationModelChoice) => {
    if (saving.current) return;
    edited.current = true;
    setSelection(next);
    setError(null);
    // A stale choice is highlighted with its issue but never written.
    if (issueFor(next)) return;
    void applyChoice(next);
  };
  const onSearchKey = (event: React.KeyboardEvent) => {
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)
      return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next = Math.min(
        Math.max(hiIndex + (event.key === "ArrowDown" ? 1 : -1), 0),
        flat.length - 1,
      );
      if (!flat[next]) return;
      setKeyboardKey(flat[next].key);
      groups.current
        ?.querySelector(`[data-idx="${next}"]`)
        ?.scrollIntoView({ block: "nearest" });
      return;
    }
    if (event.key === "Enter" && flat[hiIndex]) {
      event.preventDefault();
      commit(flat[hiIndex].choice);
    }
  };
  return (
    <PickerDialog
      title={S.modelTitle}
      titleId="new-model-choice-title"
      busy={applying}
      initialFocusRef={search}
      returnFocusRef={returnFocusRef}
      searchField={
        <>
          <input
            ref={search}
            className="new-agent-search"
            aria-label={S.modelSearch}
            placeholder={S.modelSearchPlaceholder}
            value={query}
            disabled={applying}
            onChange={(event) => {
              setQuery(event.target.value);
              setKeyboardKey(null);
            }}
            onKeyDown={onSearchKey}
          />
          {error && (
            <ErrorNotice message={error.message} detail={error.detail} />
          )}
        </>
      }
      onClose={() => {
        if (!saving.current) onClose();
      }}
      footer={
        <>
          <button
            type="button"
            className="btn btn-text"
            disabled={applying}
            onClick={onPrepare}
          >
            {isConfigurationRestoreNotice(readError)
              ? S.checkModelSettings
              : S.prepare}
          </button>
          {onManageServices && (
            <button
              type="button"
              className="btn btn-text"
              disabled={applying}
              onClick={onManageServices}
            >
              {S.manageServices}
            </button>
          )}
        </>
      }
    >
      <div className="new-model-groups" ref={groups}>
        <h3>{S.existingTitle(agent.name)}</h3>
        <p>{existingSourceHint}</p>
        {readError && (
          <>
            <ErrorNotice
              message={readError.message}
              detail={readError.detail}
            />
            {onRetryExistingModels && (
              <button
                type="button"
                className="btn btn-text"
                disabled={applying || readingModels}
                onClick={onRetryExistingModels}
              >
                {S.retry}
              </button>
            )}
          </>
        )}
        {existingModelsUnavailable && !readingModels && !readError && (
          <p role="status">{existingModelsUnavailable}</p>
        )}
        {options.length ? (
          visibleOptions.map((model) => (
            <button
              key={model.value}
              ref={
                !selection.service && selection.modelValue === model.value
                  ? selectedItem
                  : undefined
              }
              type="button"
              aria-pressed={
                !selection.service && selection.modelValue === model.value
              }
              data-idx={flatIndex.get(model.key)}
              className={
                (!selection.service && selection.modelValue === model.value
                  ? "selected"
                  : "") + (flatIndex.get(model.key) === hiIndex ? " hi" : "")
              }
              disabled={applying || readingModels || !!readError}
              onClick={() => commit({ service: null, modelValue: model.value })}
            >
              <span
                title={[model.name, model.detail].filter(Boolean).join(" · ")}
              >
                {model.name}
                {model.detail && <small> · {model.detail}</small>}
              </span>
              {!selection.service && selection.modelValue === model.value && (
                <Check size={16} />
              )}
            </button>
          ))
        ) : (
          <>
            {showCurrent && (
              <button
                ref={
                  !selection.service && selection.modelValue === null
                    ? selectedItem
                    : undefined
                }
                type="button"
                aria-pressed={
                  !selection.service && selection.modelValue === null
                }
                data-idx={flatIndex.get("current")}
                className={
                  (!selection.service && selection.modelValue === null
                    ? "selected"
                    : "") + (flatIndex.get("current") === hiIndex ? " hi" : "")
                }
                disabled={applying || !!issueFor(currentChoice)}
                onClick={() => commit(currentChoice)}
              >
                <span>{S.currentModel}</span>
                {!selection.service && selection.modelValue === null && (
                  <Check size={16} />
                )}
              </button>
            )}
            {readingModels && !readError && (
              <p role="status">{S.readingModels}</p>
            )}
            {value.service && <p>{S.modelsAfterSource}</p>}
          </>
        )}
        <h3>{S.savedServices}</h3>
        {loading ? (
          <p role="status">{S.loadingServices}</p>
        ) : loadError ? (
          <p role="alert">
            {S.loadFailed}{" "}
            <button
              type="button"
              className="btn btn-text"
              onClick={() => refresh((v) => v + 1)}
            >
              {S.retry}
            </button>
          </p>
        ) : services.length ? (
          visibleServices.map((item) => (
            <section key={item.id}>
              <small>{item.label}</small>
              {item.choices.map((model) => {
                const selected =
                  selection.service?.id === item.id &&
                  selection.service.model === model.value &&
                  selection.service.revision === item.revision;
                return (
                  <button
                    key={model.value}
                    ref={selected ? selectedItem : undefined}
                    type="button"
                    aria-pressed={selected}
                    data-idx={flatIndex.get(model.key)}
                    className={
                      (selected ? "selected" : "") +
                      (flatIndex.get(model.key) === hiIndex ? " hi" : "")
                    }
                    disabled={applying}
                    onClick={() =>
                      commit({
                        service: {
                          id: item.id,
                          revision: item.revision,
                          model: model.value,
                        },
                        modelValue: null,
                      })
                    }
                  >
                    <span>{model.name}</span>
                    {selected && <Check size={16} />}
                  </button>
                );
              })}
            </section>
          ))
        ) : (
          <p role={serviceIssueShown ? "alert" : undefined}>
            {capability?.apiTypes.length
              ? emptyServiceGuidance(capability, records).message
              : unavailableReason || S.servicesUnavailable}
          </p>
        )}
        {term &&
          !loading &&
          !loadError &&
          !readingModels &&
          !readError &&
          !visibleOptions.length &&
          !visibleServices.length &&
          !showCurrent && <p role="status">{S.modelEmpty}</p>}
        {issue &&
          !serviceIssueShown &&
          !loading &&
          !readingModels &&
          (selection.service || !readError) && <p role="alert">{issue}</p>}
      </div>
      <p className="new-choice-help">{S.fixedAfterSend}</p>
    </PickerDialog>
  );
}
