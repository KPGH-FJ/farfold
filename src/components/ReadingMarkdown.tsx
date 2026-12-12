import { highlightReader } from "./reader_highlights";
import "./ReadingMarkdown.css";
import {
  useId,
  memo,
  createContext,
  useContext,
  type CSSProperties,
} from "react";
import ReactMarkdown, {
  type Components,
  type ExtraProps,
} from "react-markdown";
import remarkGfm from "remark-gfm";

type Element = NonNullable<ExtraProps["node"]>;
type Child = Element["children"][number];
type Heading = { id: string; title: string; level: number; occurrence: number };
export type MarkdownRange = { start: number; end: number };

type Section = Heading & { indent: number; duplicate: boolean };
const lists = new WeakMap<Element, Section[]>();
type Comment = (range: MarkdownRange) => void;
const CommentContext = createContext<Comment | undefined>(undefined);

// micromark omits the leading BOM from its UTF-16 position offsets. The
// original file still includes those bytes, as well as CRLF and any markup.
export function markdownSourceRange(
  text: string,
  position: Element["position"],
): MarkdownRange | null {
  if (position?.start.offset === undefined || position.end.offset === undefined)
    return null;
  const bom = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const start = position.start.offset + bom,
    end = position.end.offset + bom;
  return start >= 0 && end > start && end <= text.length
    ? { start, end }
    : null;
}

function label(node: Child): string {
  if (node.type === "text") return node.value;
  if (node.type !== "element") return "";
  if (node.tagName === "img") return String(node.properties.alt ?? "");
  if (node.tagName === "br") return " ";
  return node.children.map(label).join("");
}

// This plugin receives the same parsed document that ReactMarkdown renders.
// No second parser or matching headings by visible text.
export function readingOutline(id: string) {
  return () => (root: { children: Child[] }) => {
    const headings: (Heading & { node: Element })[] = [];
    const counts = new Map<string, number>();
    function visit(node: Child) {
      if (
        node.type !== "element" ||
        node.properties.dataFootnotes !== undefined
      )
        return;
      if (/^h[1-6]$/.test(node.tagName) && node.position) {
        const title = label(node).trim().replace(/\s+/gu, " ");
        if (!title) return;
        const target = id + "-heading-" + headings.length;
        const occurrence = (counts.get(title) ?? 0) + 1;
        counts.set(title, occurrence);

        headings.push({
          node,
          id: target,
          title,
          level: Number(node.tagName[1]),
          occurrence,
        });
      } else if (!["pre", "code", "table"].includes(node.tagName))
        node.children.forEach(visit);
    }
    root.children.forEach(visit);
    const sections =
      headings[0]?.level === 1 &&
      headings.slice(1).every((row) => row.level > 1)
        ? headings.slice(1)
        : headings;
    const body: Element = {
      type: "element",
      tagName: "article",
      properties: {
        className: ["artifact-document", "markdown-body", "md-reading-prose"],
      },
      children: root.children,
    };
    root.children = [body];
    if (sections.length < 2) return;
    for (const row of sections) {
      row.node.properties.id = row.id;
      row.node.properties.tabIndex = -1;
    }
    const shallowest = sections.reduce(
      (depth, row) => Math.min(depth, row.level),
      6,
    );
    const nav: Element = {
      type: "element",
      tagName: "nav",
      properties: {},
      children: [],
    };
    lists.set(
      nav,
      sections.map((row) => ({
        ...row,
        indent: Math.min(3, row.level - shallowest),
        duplicate: counts.get(row.title)! > 1,
      })),
    );
    root.children.unshift(nav);
  };
}

function Contents({ node }: ExtraProps) {
  const sections = node && lists.get(node);
  if (!sections) return null;
  return (
    <nav
      aria-label="文档目录"
      className="md-reading-nav"
      data-many={sections.length >= 5 || undefined}
    >
      <details
        onKeyDown={(event) => {
          if (event.key === "Escape" && event.currentTarget.open) {
            event.preventDefault();
            event.stopPropagation();
            event.currentTarget.open = false;
            event.currentTarget.querySelector("summary")?.focus();
          }
        }}
        onBlur={(event) => {
          if (
            !event.currentTarget.contains(event.relatedTarget) &&
            !(
              sections.length >= 5 &&
              (event.currentTarget
                .closest(".md-reading-layout")
                ?.getBoundingClientRect().width ?? 0) >= 852
            )
          )
            event.currentTarget.open = false;
        }}
      >
        <summary>目录</summary>
        <ol>
          {sections.map((row) => (
            <li key={row.id}>
              <button
                type="button"
                aria-controls={row.id}
                style={{ "--md-level": row.indent } as CSSProperties}
                onClick={(event) => {
                  const layout =
                    event.currentTarget.closest(".md-reading-layout");
                  const target =
                    event.currentTarget.ownerDocument.getElementById(row.id);
                  if (!target || !layout?.contains(target)) return;
                  const details = event.currentTarget.closest("details");
                  const reader = layout.closest<HTMLElement>(
                    ".artifact-file-content",
                  );
                  if (
                    details &&
                    !(
                      sections.length >= 5 &&
                      layout.getBoundingClientRect().width >= 852
                    )
                  )
                    details.open = false;
                  target.focus({ preventScroll: true });
                  if (reader && reader.scrollHeight > reader.clientHeight) {
                    const bounds = reader.getBoundingClientRect();
                    const scale = reader.offsetHeight
                      ? bounds.height / reader.offsetHeight
                      : 1;
                    reader.scrollTop +=
                      (target.getBoundingClientRect().top - bounds.top) /
                        (scale || 1) -
                      44;
                  } else
                    target.scrollIntoView({
                      block: "nearest",
                      inline: "nearest",
                      container: "nearest",
                    } as ScrollIntoViewOptions);
                }}
              >
                {row.title}
                {row.duplicate && <small>第 {row.occurrence} 处</small>}
              </button>
            </li>
          ))}
        </ol>
      </details>
    </nav>
  );
}

export function ReadingMarkdown({
  text,
  outline = false,
  onComment,
}: {
  text: string;
  outline?: boolean;
  onComment?: (range: MarkdownRange) => void;
}) {
  return (
    <CommentContext.Provider value={onComment}>
      <MarkdownBody
        text={text}
        outline={outline}
        commentable={Boolean(onComment)}
      />
    </CommentContext.Provider>
  );
}
const MarkdownBody = memo(function MarkdownBody({
  text,
  outline,
  commentable,
}: {
  text: string;
  outline: boolean;
  commentable: boolean;
}) {
  const id = useId();
  const components: Components = {
    a: ({ children }) => <span>{children}</span>,
    img: ({ alt }) => <span>{alt}</span>,
    nav: Contents,
    code: ({ className, children }) => (
      <code
        className={className}
        ref={(node) => {
          const lang = className?.match(
            /(?:^|\s)language-([a-z]+)(?=\s|$)/i,
          )?.[1];
          if (node && lang && typeof children === "string")
            return highlightReader(node, lang, children);
        }}
      >
        {children}
      </code>
    ),
  };
  if (commentable)
    components.p = function Paragraph({ node, children }) {
      const comment = useContext(CommentContext);
      const range = node && markdownSourceRange(text, node.position);
      if (!node || !range) return <p>{children}</p>;
      const { start, end } = range;
      const preview = Array.from(label(node).trim().replace(/\s+/gu, " "))
        .slice(0, 36)
        .join("");
      return (
        <p
          className="md-note-paragraph"
          onPointerUp={(event) => {
            if (
              event.pointerType === "touch" &&
              !(event.target as HTMLElement).closest("button") &&
              !event.currentTarget.ownerDocument.getSelection()?.toString()
            )
              event.currentTarget
                .querySelector("button")
                ?.focus({ preventScroll: true });
          }}
        >
          {children}
          <button
            type="button"
            className="md-paragraph-note"
            aria-label={"对这段提意见 · " + preview}
            onClick={() => {
              comment?.({ start, end });
            }}
          >
            提意见
          </button>
        </p>
      );
    };
  const body = (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      rehypePlugins={outline ? [readingOutline(id)] : []}
      components={components}
      skipHtml
      urlTransform={() => ""}
    >
      {text}
    </ReactMarkdown>
  );
  return (
    <div className="md-workspace-doc">
      <div className="md-reading-layout" data-notes={commentable || undefined}>
        {outline ? (
          body
        ) : (
          <article className="artifact-document markdown-body md-reading-prose">
            {body}
          </article>
        )}
      </div>
    </div>
  );
});
