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

/** The text a code block holds, without the line break a fence leaves at its end. */
export function codeBlockText(node: TextNode | undefined): string {
  const walk = (n: TextNode | undefined): string => (!n ? "" : n.type === "text" ? n.value ?? "" : (n.children ?? []).map(walk).join(""));
  return walk(node).replace(/\n$/, "");
}
