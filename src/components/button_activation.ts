import type { KeyboardEvent } from "react";

export function isActivationKey(key: string) {
  return key === "Enter" || key === " ";
}

// A dialog can restore focus to a different action before the key is up.
export function guardRepeatedActivation(event: KeyboardEvent<HTMLElement>) {
  const { target } = event;
  if (
    event.repeat &&
    isActivationKey(event.key) &&
    target instanceof HTMLElement &&
    target.tagName === "BUTTON" &&
    event.currentTarget.contains(target)
  )
    event.preventDefault();
}
