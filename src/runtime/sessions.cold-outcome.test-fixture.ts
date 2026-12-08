import { Children, isValidElement, type ReactNode } from "react";
import { expect, vi, type Mock } from "vitest";

type ProbeHarness = {
  exitCursor: number;
  exitEffects: (() => void | (() => void))[];
  exitListeners: ReadonlyMap<string, unknown>;
  invoke: Mock;
  prompts: readonly unknown[];
  settings: Map<string, unknown>;
};

function buttonByText(
  node: ReactNode,
  label: string,
): (() => void) | undefined {
  for (const child of Children.toArray(node)) {
    if (!isValidElement<{ children?: ReactNode; onClick?: () => void }>(child))
      continue;
    if (child.type === "button" && child.props.children === label)
      return child.props.onClick;
    const nested = buttonByText(child.props.children, label);
    if (nested) return nested;
  }
}

export function createColdOutcomeProbe(h: ProbeHarness) {
  async function mountExitProbe() {
    const { DraftStartup } = await import("../components/DraftStartup");
    const { EXIT_IMPACT } = await import("./exit_impact");
    const render = () => {
      h.exitCursor = 0;
      return DraftStartup({ children: null });
    };
    let saved: typeof h.settings | undefined;
    const baseInvoke = h.invoke.getMockImplementation()!;
    h.invoke.mockImplementation((command, args) => {
      if (command === "app_exit_after_save")
        saved = structuredClone(h.settings);
      return baseInvoke(command, args);
    });
    render();
    const cleanup = h.exitEffects.splice(0).map((effect) => effect());
    return {
      ready: () =>
        vi.waitFor(() =>
          expect(h.exitListeners.has("app:exit-deferred")).toBe(true),
        ),
      button: (label: "stay" | "exit") =>
        buttonByText(render(), EXIT_IMPACT[label]),
      saved: () => saved,
      dispose: () => cleanup.forEach((dispose) => dispose?.()),
    };
  }

  function expectNoColdDispatch(promptCount: number): void {
    expect(h.prompts).toHaveLength(promptCount);
    expect(
      h.invoke.mock.calls.filter(([command]) =>
        [
          "session_cancel",
          "session_prompt_cancel",
          "session_set_config",
          "session_set_mode",
        ].includes(command),
      ),
    ).toEqual([]);
  }

  return { mountExitProbe, expectNoColdDispatch };
}
