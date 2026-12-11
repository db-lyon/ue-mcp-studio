/**
 * A streaming reply as markdown that is safe to render before it is complete
 * (#177). The reply streamed as plain text, so every `**`, backtick and link
 * showed raw until the turn ended, and a renderer fed the partial text would
 * show an unclosed marker raw until its closer arrived. This closes an open
 * code fence, closes the inline spans still open in the last paragraph, drops
 * a marker that has nothing after it yet, and shows an unfinished link as its
 * text. Studio and Studio for Android both render the streaming reply through
 * it, with the same markdown renderer as the finished reply.
 */

/** Whether a `*` at `i` opens a list item rather than emphasis: first on its line, after spaces, before a space. */
function listMarker(s: string, i: number): boolean {
  if (s[i + 1] !== " ") return false;
  for (let j = i - 1; j >= 0 && s[j] !== "\n"; j--) if (s[j] !== " ") return false;
  return true;
}

/** The inline spans still open at the end of `para`, oldest first, with where each opened. */
function openSpans(para: string): Array<{ marker: string; at: number }> {
  const stack: Array<{ marker: string; at: number }> = [];
  const top = () => stack[stack.length - 1]?.marker;
  for (let i = 0; i < para.length; i++) {
    const c = para[i];
    if (c === "\\") {
      i++;
      continue;
    }
    if (c === "`") {
      if (top() === "`") stack.pop();
      else stack.push({ marker: "`", at: i });
      continue;
    }
    if (top() === "`" || c !== "*") continue;
    if (para[i + 1] === "*") {
      if (top() === "**") stack.pop();
      else stack.push({ marker: "**", at: i });
      i++;
      continue;
    }
    if (listMarker(para, i)) continue;
    if (top() === "*") stack.pop();
    else stack.push({ marker: "*", at: i });
  }
  return stack;
}

export function provisionalMarkdown(text: string): string {
  // An open fence: close it, and leave what is inside it alone.
  const fences = text.match(/^ {0,3}```/gm)?.length ?? 0;
  if (fences % 2 === 1) return text.endsWith("\n") ? `${text}\`\`\`` : `${text}\n\`\`\``;

  const cut = text.lastIndexOf("\n\n");
  const head = cut >= 0 ? text.slice(0, cut + 2) : "";
  let para = cut >= 0 ? text.slice(cut + 2) : text;

  // An unfinished link shows as its text: "[label](partial" and "[label" alike.
  para = para.replace(/!?\[([^\]\n]*)\]\([^)\n]*$/, "$1").replace(/!?\[([^\]\n]*)$/, "$1");

  let spans = openSpans(para);
  // A marker with nothing after it yet is dropped rather than closed into an empty span.
  while (spans.length > 0) {
    const last = spans[spans.length - 1];
    if (para.slice(last.at + last.marker.length).trim() !== "") break;
    para = para.slice(0, last.at).replace(/\s+$/, (ws) => (last.at === 0 ? "" : ws));
    spans = openSpans(para);
  }
  // Close the rest, newest first, after any trailing space so the closer touches the text.
  const trailing = para.match(/\s*$/)?.[0] ?? "";
  const body = para.slice(0, para.length - trailing.length);
  const closers = spans.map((s) => s.marker).reverse().join("");
  return head + body + closers + trailing;
}
