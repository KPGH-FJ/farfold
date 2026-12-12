export const READER_SYNTAX_LIMIT = 24 * 1024;
const languages = {
  ts: "typescript",
  mts: "typescript",
  cts: "typescript",
  typescript: "typescript",
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  javascript: "javascript",
  css: "css",
  json: "json",
} as const;
export type ReaderLanguage = (typeof languages)[keyof typeof languages];
export function readerLanguage(name: string): ReaderLanguage | undefined {
  const normalized = name.toLowerCase();
  return Object.hasOwn(languages, normalized)
    ? languages[normalized as keyof typeof languages]
    : undefined;
}
const colors = {
  keyword: "keyword",
  boolean: "literal",
  null: "literal",
  number: "literal",
  constant: "literal",
  string: "string",
  regex: "string",
  char: "string",
  url: "string",
  comment: "comment",
  prolog: "comment",
  property: "name",
  selector: "name",
  function: "name",
  "class-name": "name",
  builtin: "name",
} as const;
export type ReaderColor = (typeof colors)[keyof typeof colors];
export type ReaderSpan = [start: number, end: number, kind: ReaderColor];
export type PrismToken =
  string | PrismToken[] | { type: string; content: PrismToken };
export function readerSpans(text: string, tokens: PrismToken): ReaderSpan[] {
  const spans: ReaderSpan[] = [];
  let offset = 0,
    matches = true;
  function visit(token: PrismToken, color?: ReaderColor) {
    if (typeof token === "string") {
      if (!text.startsWith(token, offset)) matches = false;
      const start = offset;
      offset += token.length;
      if (!color || start === offset) return;
      const last = spans.at(-1);
      if (last && last[1] === start && last[2] === color) last[1] = offset;
      else spans.push([start, offset, color]);
    } else if (Array.isArray(token))
      token.forEach((part) => visit(part, color));
    else
      visit(
        token.content,
        Object.hasOwn(colors, token.type)
          ? colors[token.type as keyof typeof colors]
          : color,
      );
  }
  visit(tokens);
  return matches && offset === text.length && spans.length <= 1800 ? spans : [];
}
