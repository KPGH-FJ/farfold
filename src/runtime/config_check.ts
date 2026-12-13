import type { ConfigOptionView, ThreadState } from "./session_types";
import { STRINGS } from "./strings";
import { configChangeBusy, protectedConfigOptions } from "./protected_config";
import { composerDrafts } from "./drafts";

import {
  ownsConfigurationPause,
  markConfigurationPause,
  forgetConfigurationPause,
} from "./configuration_pause";
export {
  ownsConfigurationPause,
  markConfigurationPause,
} from "./configuration_pause";
export function configurationInputBusy(s: ThreadState): boolean {
  return [`session:${s.key}`, `queue-edit:${s.key}`, `resend:${s.key}`].some(
    (key) => {
      const draft = composerDrafts.read(key);
      return Boolean(
        draft.sendPending || draft.queueEdit || draft.pendingConversation,
      );
    },
  );
}
export function sameConfigurationSnapshot(
  left: unknown,
  right: unknown,
): boolean {
  if (Object.is(left, right)) return true;
  if (!left || !right || typeof left !== "object" || typeof right !== "object")
    return false;
  if (Array.isArray(left) || Array.isArray(right))
    return (
      Array.isArray(left) &&
      Array.isArray(right) &&
      left.length === right.length &&
      left.every((value, index) =>
        sameConfigurationSnapshot(value, right[index]),
      )
    );
  const keys = Object.keys(left);
  return (
    keys.length === Object.keys(right).length &&
    keys.every(
      (key) =>
        Object.hasOwn(right, key) &&
        sameConfigurationSnapshot(
          (left as Record<string, unknown>)[key],
          (right as Record<string, unknown>)[key],
        ),
    )
  );
}
export class SendConfigurationChanged extends Error {
  constructor() {
    super(STRINGS.repair.sendConfigChanged);
  }
}

/** Bind the send to the model and options selected before asynchronous work. */
export function captureDraftConfiguration(
  state: ThreadState,
  scope: "all" | "modelAndEffort" = "all",
) {
  const configuration = () => {
    // On an existing thread a permission change has its own queue pause.
    // Only follow the model and reasoning choices here, including legacy IDs.
    const options =
      scope === "all"
        ? state.configOptions
        : protectedConfigOptions(
            state.configOptions,
            state.configCheck?.protectedIds,
          );
    const current = state.configCheck?.current ?? null;
    // A permission-only receipt may introduce an empty model check.
    const emptyCheck =
      scope === "modelAndEffort" &&
      !options.length &&
      (sameConfigurationSnapshot(current, {}) ||
        sameConfigurationSnapshot(current, { choices: [] }));
    return {
      connection: state.connectionId,
      current: emptyCheck ? null : current,
      options: Object.fromEntries(
        options.map(({ id, currentValue }) => [id, currentValue]),
      ),
    };
  };
  const selected = structuredClone(configuration());
  return () =>
    (scope === "modelAndEffort" || !state.configuring) &&
    sameConfigurationSnapshot(selected, configuration());
}

/** Only an explicit, confirmed action may release its own empty configuration pause. */
export function releaseConfigurationPause(s: ThreadState): void {
  if (
    !ownsConfigurationPause(s) ||
    s.configCheck?.status !== "ready" ||
    s.modelDrift ||
    s.queued.length ||
    configurationInputBusy(s) ||
    configChangeBusy({ ...s, configuring: false }) ||
    (s.permissionConfigId && s.permissionState !== "ready")
  )
    return;
  forgetConfigurationPause(s);
  s.queuePaused = null;
}

export interface ConfigCheck {
  status: "ready" | "blocked" | "confirmation_required" | "record_failed";
  issues: {
    id?: string;
    category: "model" | "thought_level";
    reason: "changed" | "missing" | "unrecorded" | "unknown";
    expected: string | null;
    current: string | null;
  }[];
  current: unknown;
  protectedIds?: string[];
  explicitModelApply?: boolean;
}
export function confirmingMissingModel(check: ConfigCheck | null): boolean {
  return (
    check?.status === "confirmation_required" &&
    check.issues.some(
      (issue) => issue.category === "model" && issue.reason === "unrecorded",
    )
  );
}

export function configurationConfirmationBusy(s: ThreadState): boolean {
  return (
    configChangeBusy(s) ||
    (confirmingMissingModel(s.configCheck) &&
      (!s.resumed ||
        !s.connectionId ||
        s.historicalOutcomeUnknown === true ||
        s.permissionState !== "ready" ||
        configurationInputBusy(s)))
  );
}

export function applyConfigCheck(s: ThreadState, check: ConfigCheck): void {
  s.configCheck = check;
  s.modelDrift = check.status !== "ready";
  ownsConfigurationPause(s);
  if (s.modelDrift && s.queuePaused === null) {
    s.queuePaused = "unavailable";
    markConfigurationPause(s);
  }
}
export function configCheckMessage(
  check: ConfigCheck | null,
  options: ConfigOptionView[] = [],
): string | null {
  if (!check || check.status === "ready") return null;
  if (check.status === "record_failed")
    return STRINGS.repair.configRecordFailed;
  const details = check.issues.map((issue) => {
    const option = options.find((option) => option.id === issue.id);
    const publicName = option?.name;
    const name =
      (publicName &&
      issue.id &&
      options.some(
        (other) => other.id !== issue.id && other.name === publicName,
      )
        ? `${publicName}（${issue.id}）`
        : publicName) ??
      issue.id ??
      (issue.category === "model"
        ? STRINGS.repair.model
        : STRINGS.repair.thoughtLevel);
    if (issue.reason === "unknown")
      return issue.id
        ? `${name}：${STRINGS.repair.configUnconfirmed}`
        : STRINGS.repair.configUnconfirmed;
    if (issue.reason === "unrecorded")
      return `${STRINGS.repair.unrecordedConfig}${name}${issue.current === null ? "" : `（${STRINGS.repair.currentConfig}：${issue.current}）`}`;
    return `${name}：${issue.expected ?? STRINGS.repair.unknownModel} → ${issue.current ?? STRINGS.repair.unknownModel}`;
  });
  return `${details.join("；")}。${check.status === "confirmation_required" ? STRINGS.repair.confirmConfigHint : STRINGS.repair.configBlocked}`;
}
