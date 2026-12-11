import type { ClipboardEvent } from "react";
import { markdownOf, type CopyNode } from "@ue-mcp-studio/client-core";

/**
 * A copy of part of a reply (#675): the selection's markdown as text, so it
 * pastes into a doc, an issue or another chat with its headings, lists,
 * tables, links and code, and the rendered selection as HTML for editors that
 * take formatting. The selection is wrapped in shallow copies of its
 * ancestors up to the reply, so part of a list item still reads as a list
 * item and part of a code block as a fenced block.
 */
export function copySelectionAsMarkdown(e: ClipboardEvent<HTMLElement>): void {
  const root = e.currentTarget;
  const sel = root.ownerDocument.getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount === 0 || !e.clipboardData) return;
  const range = sel.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) return;
  let holder: Node = range.cloneContents();
  for (let at: Node | null = range.commonAncestorContainer; at && at !== root; at = at.parentNode) {
    if (at.nodeType !== Node.ELEMENT_NODE) continue;
    const shell = at.cloneNode(false);
    shell.appendChild(holder);
    holder = shell;
  }
  const box = root.ownerDocument.createElement("div");
  box.appendChild(holder);
  const text = markdownOf(box as unknown as CopyNode);
  if (!text) return;
  e.clipboardData.setData("text/plain", text);
  e.clipboardData.setData("text/html", box.innerHTML);
  e.preventDefault();
}
