import { COMPOSER_CONTROLS as C } from "../runtime/composer_strings";
import { isThoughtConfigOption } from "../runtime/protected_config";
import { configValueLabel, type ThreadState } from "../runtime/sessions";
import { ConfigurationOptionEditor } from "./ConfigurationChangeReview";
import { WorkspacePopover } from "./WorkspacePopover";

export const isReasoningOption = isThoughtConfigOption;

/** Draft and established conversations use the same reported choices. */
export function ReasoningControl({
  thread,
  inactive = false,
  onApply,
}: {
  thread: ThreadState;
  inactive?: boolean;
  onApply?: (id: string, value: unknown) => Promise<void>;
}) {
  const option = thread.configOptions.find(isReasoningOption);
  if (!option) return null;
  const value = configValueLabel(option) || "尚未确认";
  const label = (
    <>
      <span>{C.thinking}</span>
      <span className="workspace-identity-model">{value}</span>
    </>
  );
  if (
    option.type !== "boolean" &&
    !(option.type === "select" && option.options.length)
  )
    return (
      <span
        className="composer-reasoning fixed"
        title={option.description}
        aria-label={`${C.reasoning}：${value}`}
      >
        {label}
      </span>
    );
  return (
    <WorkspacePopover title={C.reasoning} label={label} disabled={inactive}>
      {(close) => (
        <ConfigurationOptionEditor
          key={option.id}
          thread={thread}
          option={option}
          label={C.reasoning}
          onApply={onApply}
          onSaved={close}
        />
      )}
    </WorkspacePopover>
  );
}
