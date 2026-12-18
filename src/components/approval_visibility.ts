import { isActivationKey } from "./button_activation";
import type { KeyboardEvent } from "react";
import type {
  PendingPermission,
  PermissionOption,
} from "../runtime/session_types";

function visiblePart(part: Element | null) {
  if (!part) return false;
  const { left, top, width, height } = part.getBoundingClientRect();
  if (width < 2 || height < 2) return false;
  const x = left + width / 2;
  const y = top + height / 2;
  const hit = (x: number, y: number) =>
    part.contains(part.ownerDocument.elementFromPoint(x, y));
  return (
    hit(x, y) &&
    hit(x, top + 1) &&
    hit(x, top + height - 1) &&
    hit(left + 1, y) &&
    hit(left + width - 1, y)
  );
}

// The transcript can clip a scrolled card or an individual row of options.
// Check the rendered action, not just whether its request is still pending.
export function visibleShortcutOptions(
  card: HTMLElement | null,
  permission: PendingPermission,
): Set<PermissionOption> {
  const visible = new Set<PermissionOption>();
  if (!card) return visible;
  for (const button of card.querySelectorAll<HTMLButtonElement>(
    "button[data-shortcut-index]",
  )) {
    const option = permission.options[Number(button.dataset.shortcutIndex)];
    if (!option || button.disabled) continue;
    if (
      visiblePart(button.querySelector("span:first-child")) &&
      visiblePart(button.querySelector(".kbd"))
    )
      visible.add(option);
  }
  return visible;
}

// A held key can follow focus onto a newly enabled or different action.
// Space activates a native button on release, so recheck after scrolling
// even if the action was still in view on keydown.
export function guardApprovalKey(event: KeyboardEvent<HTMLButtonElement>) {
  if (
    isActivationKey(event.key) &&
    (event.repeat ||
      !visiblePart(event.currentTarget.querySelector("span:first-child")))
  )
    event.preventDefault();
}
