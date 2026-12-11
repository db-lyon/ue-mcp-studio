/**
 * Copying out of the chat, the same on every client: a reply as the markdown
 * the agent wrote, so headings, lists, tables and code survive the paste, and
 * a fenced code block as its code alone.
 */

export const COPY_REPLY = {
  /** The reply's copy control, for a screen reader and as its tooltip. */
  reply: "Copy as markdown",
  replied: "Copied as markdown",
  /** A code block's copy control. */
  code: "Copy",
  coded: "Copied",
} as const;

/** How long a copy control says it copied. */
export const COPIED_MS = 1200;

/** A hast node as react-markdown and rehype hand it over: enough to read its text. */
export interface TextNode {
  type?: string;
  value?: string;
  children?: TextNode[];
}

/**
 * A rendered node as the browser's DOM hands it over: enough to write it back
 * as markdown. A DOM Node satisfies it; client-core itself never touches the DOM.
 */
export interface CopyNode {
  nodeType: number;
  nodeName: string;
  nodeValue: string | null;
  childNodes: ArrayLike<CopyNode>;
  previousSibling?: CopyNode | null;
  getAttribute?: (name: string) => string | null;
}

/** Marks a control inside a reply, such as a copy button, that a copied selection leaves out. */
export const NO_COPY_ATTR = "data-no-copy";

const TEXT_NODE = 3;
const ELEMENT_NODE = 1;
const kids = (n: CopyNode): CopyNode[] => Array.from(n.childNodes);
const attr = (n: CopyNode, name: string): string | null => (n.getAttribute ? n.getAttribute(name) : null);
const tag = (n: CopyNode): string => n.nodeName.toUpperCase();
const skipped = (n: CopyNode): boolean => n.nodeType === ELEMENT_NODE && (attr(n, NO_COPY_ATTR) !== null || tag(n) === "SVG");

/** The plain text under a node, without the controls a copy leaves out. */
function plain(n: CopyNode): string {
  if (n.nodeType === TEXT_NODE) return n.nodeValue ?? "";
  if (skipped(n)) return "";
  return kids(n).map(plain).join("");
}

const wrap = (inner: string, mark: string): string => {
  const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(inner)!;
  return m[2] ? `${m[1]}${mark}${m[2]}${mark}${m[3]}` : inner;
};

/** Inline code in enough backticks that a backtick inside it stays literal. */
function inlineCode(text: string): string {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((r) => r.length));
  const fence = "`".repeat(longest + 1);
  return longest ? `${fence} ${text} ${fence}` : `${fence}${text}${fence}`;
}

const block = (s: string): string => `\n\n${s}\n\n`;

function listItem(li: CopyNode, marker: string): string {
  let box = "";
  const parts: string[] = [];
  for (const c of kids(li)) {
    if (c.nodeType === ELEMENT_NODE && tag(c) === "INPUT" && attr(c, "type") === "checkbox") box = attr(c, "checked") !== null ? "[x] " : "[ ] ";
    else parts.push(md(c));
  }
  // A tight item: its paragraphs and a nested list follow on the next line.
  const body = tidy(parts.join("")).replace(/\n\n/g, "\n");
  const pad = " ".repeat(marker.length);
  return `${marker}${box}${body.split("\n").map((l, i) => (i && l ? pad + l : l)).join("\n")}`;
}

function table(t: CopyNode): string {
  const rows: string[][] = [];
  const walk = (n: CopyNode) => {
    for (const c of kids(n)) {
      if (c.nodeType !== ELEMENT_NODE) continue;
      if (tag(c) === "TR") rows.push(kids(c).filter((x) => x.nodeType === ELEMENT_NODE && (tag(x) === "TH" || tag(x) === "TD")).map((x) => tidy(md(x)).replace(/\n+/g, " ").replace(/\|/g, "\\|")));
      else walk(c);
    }
  };
  walk(t);
  if (!rows.length) return "";
  const width = Math.max(...rows.map((r) => r.length));
  const line = (r: string[]) => `| ${Array.from({ length: width }, (_, i) => r[i] ?? "").join(" | ")} |`;
  return block([line(rows[0]), line(Array(width).fill("---")), ...rows.slice(1).map(line)].join("\n"));
}

function md(n: CopyNode): string {
  if (n.nodeType === TEXT_NODE) {
    const v = n.nodeValue ?? "";
    // remark-breaks leaves the source's line break after each <br>; the <br> already is the break.
    return n.previousSibling && n.previousSibling.nodeType === ELEMENT_NODE && tag(n.previousSibling) === "BR" ? v.replace(/^\n/, "") : v;
  }
  if (n.nodeType !== ELEMENT_NODE && n.nodeType !== 11 && n.nodeType !== 9) return "";
  if (skipped(n)) return "";
  const inner = () => kids(n).map(md).join("");
  const t = n.nodeType === ELEMENT_NODE ? tag(n) : "";
  switch (t) {
    case "BR": return "\n";
    case "P": return block(inner().trim());
    case "H1": case "H2": case "H3": case "H4": case "H5": case "H6": return block(`${"#".repeat(Number(t[1]))} ${inner().trim()}`);
    case "STRONG": case "B": return wrap(inner(), "**");
    case "EM": case "I": return wrap(inner(), "*");
    case "DEL": case "S": return wrap(inner(), "~~");
    case "CODE": return inlineCode(plain(n));
    case "PRE": {
      const code = kids(n).find((c) => c.nodeType === ELEMENT_NODE && tag(c) === "CODE");
      const lang = (attr(code ?? n, "class") ?? "").split(/\s+/).find((c) => c.startsWith("language-"))?.slice(9) ?? "";
      return block(`\`\`\`${lang}\n${plain(n).replace(/\n$/, "")}\n\`\`\``);
    }
    case "A": {
      const href = attr(n, "href");
      const text = inner();
      return href && text.trim() ? `[${text}](${href})` : text;
    }
    case "IMG": return `![${attr(n, "alt") ?? ""}](${attr(n, "src") ?? ""})`;
    case "UL": case "OL": {
      const start = Number(attr(n, "start") ?? "1") || 1;
      const items = kids(n).filter((c) => c.nodeType === ELEMENT_NODE && tag(c) === "LI");
      return block(items.map((li, i) => listItem(li, t === "OL" ? `${start + i}. ` : "- ")).join("\n"));
    }
    case "LI": return listItem(n, "- ");
    case "BLOCKQUOTE": return block(tidy(inner()).split("\n").map((l) => (l ? `> ${l}` : ">")).join("\n"));
    case "TABLE": return table(n);
    case "TR": case "THEAD": case "TBODY": return table({ ...n, nodeName: "TABLE", childNodes: [n] });
    case "HR": return block("---");
    case "INPUT": return "";
    default: return inner();
  }
}

const tidy = (s: string): string => s.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();

/**
 * Rendered reply markdown written back as markdown: what a copied selection
 * puts on the clipboard as text, so a part of a reply pastes with its
 * headings, lists, tables, links and code the way the whole reply's Copy as
 * markdown does. `root` holds the selection, wrapped in its ancestors up to
 * the reply so a list item still reads as one.
 */
export function markdownOf(root: CopyNode): string {
  return tidy(md(root));
}

/** The text a code block holds, without the line break a fence leaves at its end. */
export function codeBlockText(node: TextNode | undefined): string {
  const walk = (n: TextNode | undefined): string => (!n ? "" : n.type === "text" ? n.value ?? "" : (n.children ?? []).map(walk).join(""));
  return walk(node).replace(/\n$/, "");
}
