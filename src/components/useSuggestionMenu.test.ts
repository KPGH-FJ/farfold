import { expect, it } from "vitest";
import { fitSuggestions } from "./useSuggestionMenu";

function menuAt(bottom: number, optionTop: number, scrollTop = 0) {
  const menu = {
    style: { maxHeight: "" },
    offsetParent: {
      getBoundingClientRect: () => ({ top: bottom + 6, bottom: bottom + 196 }),
    },
    ownerDocument: { documentElement: { clientHeight: 600 } },
    below: false,
    toggleAttribute(name: string, below: boolean) {
      if (name === "data-below") this.below = below;
    },
    scrollTop,
    getBoundingClientRect() {
      const height = Math.min(240, parseFloat(this.style.maxHeight) || 240);
      const top = this.below ? bottom + 202 : bottom - height;
      return { top, bottom: top + height };
    },
    closest: () => ({
      getBoundingClientRect: () => ({ top: 20, bottom: 580 }),
    }),
    querySelector: () => ({
      getBoundingClientRect: () => {
        const top =
          menu.getBoundingClientRect().top + optionTop - menu.scrollTop;
        return { top, bottom: top + 28 };
      },
    }),
  };
  return menu as unknown as HTMLDivElement;
}

it("fits above an expanded queue and reveals the selected file at the end", () => {
  const menu = menuAt(150, 420);
  fitSuggestions(menu);
  expect(menu.getBoundingClientRect().top).toBeGreaterThanOrEqual(20);
  const option = menu.querySelector(".pm.on")!.getBoundingClientRect();
  expect(option.bottom).toBeLessThanOrEqual(150);
  expect(option.top).toBeGreaterThanOrEqual(20);
});

it("wraps back to the first command without scrolling past the start", () => {
  const menu = menuAt(400, 6, 300);
  fitSuggestions(menu);
  expect(menu.scrollTop).toBeGreaterThanOrEqual(0);
  expect(menu.scrollTop).toBeLessThanOrEqual(6);
});

it("keeps the scroll offset when the highlighted row is already visible", () => {
  const menu = menuAt(360, 200, 150);
  fitSuggestions(menu);
  expect(menu.scrollTop).toBe(150);
});

it("uses available space below a new editor when the header would clip the first row", () => {
  const menu = menuAt(60, 35);
  fitSuggestions(menu);
  const option = menu.querySelector(".pm.on")!.getBoundingClientRect();
  expect(menu.getBoundingClientRect().top).toBeGreaterThanOrEqual(256);
  expect(option.top).toBeGreaterThanOrEqual(menu.getBoundingClientRect().top);
  expect(option.bottom).toBeLessThanOrEqual(580);
});
