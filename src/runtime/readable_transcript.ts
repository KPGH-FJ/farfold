const controls = new Set([
  "BUTTON",
  "INPUT",
  "TEXTAREA",
  "SELECT",
  "SVG",
  "SCRIPT",
  "STYLE",
  "AUDIO",
  "VIDEO",
]);
const preservedWhitespace = new Set(["pre", "pre-wrap", "break-spaces"]);
const blocks = new Set([
  "DIV",
  "SECTION",
  "ARTICLE",
  "P",
  "H1",
  "H2",
  "H3",
  "H4",
  "LI",
  "PRE",
  "SUMMARY",
  "SMALL",
  "FIGURE",
  "FIGCAPTION",
  "TR",
]);

/** Copy the currently rendered conversation only, never stored or unloaded
 * history. Offscreen scroll content remains readable; collapsed detail does not. */
export function readableTranscript(
  root: Element | null,
  title: string,
): string {
  if (!root) return title;
  const parts: { text: string; literal: boolean }[] = [];
  const append = (text: string, literal: boolean) => {
    if (!text) return;
    const last = parts.at(-1);
    if (last?.literal === literal) last.text += text;
    else parts.push({ text, literal });
  };
  const read = (node: Node, inheritedLiteral: boolean): void => {
    if (node.nodeType === 3) {
      append(node.textContent ?? "", inheritedLiteral);
      return;
    }
    if (node.nodeType !== 1) return;
    const element = node as HTMLElement;
    if (
      element.hidden ||
      element.getAttribute("aria-hidden") === "true" ||
      element.hasAttribute("data-copy-exclude") ||
      element.hasAttribute("data-delivery-pending") ||
      controls.has(element.tagName)
    )
      return;
    const style = element.ownerDocument.defaultView?.getComputedStyle(element);
    if (
      style?.display === "none" ||
      style?.visibility === "hidden" ||
      style?.visibility === "collapse"
    )
      return;
    if (element.tagName === "BR") {
      append("\n", inheritedLiteral);
      return;
    }
    const literal =
      element.tagName === "PRE" ||
      (style?.whiteSpace
        ? preservedWhitespace.has(style.whiteSpace)
        : inheritedLiteral);
    const block = blocks.has(element.tagName);
    if (block) append("\n", false);
    const children =
      element.tagName === "DETAILS" && !element.hasAttribute("open")
        ? Array.from(element.children).filter(
            (child) => child.tagName === "SUMMARY",
          )
        : element.childNodes;
    for (const child of children) read(child, literal);
    if (element.tagName === "TD" || element.tagName === "TH")
      append("\t", false);
    else if (block) append("\n", false);
  };
  read(root, false);
  const body = parts
    .map(({ text, literal }, index) => {
      if (literal) return text;
      let compact = text.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n");
      if (index === 0) compact = compact.replace(/^\n+/, "");
      else if (parts[index - 1].text.endsWith("\n"))
        compact = compact.replace(/^\n\n/, "\n");
      if (index === parts.length - 1) compact = compact.replace(/\n+$/, "");
      else if (parts[index + 1].text.startsWith("\n"))
        compact = compact.replace(/\n\n$/, "\n");
      return compact;
    })
    .join("");
  return [title, body].filter(Boolean).join("\n\n");
}
