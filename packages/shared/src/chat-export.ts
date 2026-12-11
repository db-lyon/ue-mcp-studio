/**
 * Export a chat (#22): Markdown to read, JSON with everything (messages,
 * tool calls with their inputs and outputs, subagent threads, timings, the
 * model). Secrets are redacted in both, and file contents can be stripped.
 *
 *   GET /v1/ext/studio/sessions/:id/export?format=markdown|json&files=strip -> ChatExport
 */
import type { ToolCallRecord, TranscriptEntry } from "./index.js";

export type ChatExportFormat = "markdown" | "json";

export interface ChatExportOptions {
  format: ChatExportFormat;
  /** Leave out what files held: what read_file returned and what write_file and edit_file wrote. */
  stripFiles?: boolean;
}

/** The answer of the export route: the file's suggested name and its text. */
export interface ChatExport {
  fileName: string;
  mimeType: string;
  text: string;
  /** How many secrets were replaced. */
  redactions: number;
}

/** What an export reads of a session. */
export interface ExportableSession {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  model?: string;
  mode?: string;
  tokens?: Record<string, number>;
  transcript: TranscriptEntry[];
}

export const REDACTED = "[REDACTED]";

/**
 * The token shapes redacted wherever they appear. Each keeps a few leading
 * characters (the vendor prefix) so a reader can tell what kind of key it was.
 */
const TOKEN_SHAPES: ReadonlyArray<{ name: string; re: RegExp; keep?: number }> = [
  { name: "private key", re: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g },
  { name: "anthropic", re: /\bsk-ant-[A-Za-z0-9_-]{16,}/g, keep: 7 },
  { name: "openai", re: /\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}/g, keep: 3 },
  { name: "github", re: /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})/g, keep: 4 },
  { name: "google", re: /\bAIza[0-9A-Za-z_-]{35}\b/g, keep: 4 },
  { name: "google oauth", re: /\bya29\.[0-9A-Za-z_-]{20,}/g, keep: 5 },
  { name: "aws key id", re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, keep: 4 },
  { name: "slack", re: /\bxox[abposr]-[A-Za-z0-9-]{10,}/g, keep: 5 },
  { name: "stripe", re: /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}/g, keep: 8 },
  { name: "huggingface", re: /\bhf_[A-Za-z0-9]{30,}/g, keep: 3 },
  { name: "jwt", re: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, keep: 3 },
  { name: "bearer", re: /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{16,}/g },
  { name: "url credentials", re: /\b([a-z][a-z0-9+.-]*:\/\/)[^\s:/@]+:[^\s@/]+@/gi },
  // key = value and "key": "value" where the key names a secret.
  { name: "assignment", re: /\b((?:api[_-]?key|apikey|secret|token|password|passwd|access[_-]?key|auth[_-]?token|client[_-]?secret)["']?\s*[:=]\s*["']?)([^\s"',;]{8,})/gi },
];

/** Text with every secret shape replaced, and how many were. */
export function redactSecrets(text: string): { text: string; count: number } {
  let count = 0;
  let out = text;
  for (const shape of TOKEN_SHAPES) {
    out = out.replace(shape.re, (m: string, ...groups: unknown[]) => {
      if (m.includes(REDACTED)) return m;
      count++;
      if (shape.name === "bearer" || shape.name === "url credentials") return `${String(groups[0])}${shape.name === "bearer" ? " " : ""}${REDACTED}${shape.name === "url credentials" ? "@" : ""}`;
      if (shape.name === "assignment") return `${String(groups[0])}${REDACTED}`;
      return shape.keep ? `${m.slice(0, shape.keep)}${REDACTED}` : REDACTED;
    });
  }
  return { text: out, count };
}

/** Every string in a value redacted, and the count. */
function redactDeep(v: unknown, tally: { n: number }): unknown {
  if (typeof v === "string") {
    const r = redactSecrets(v);
    tally.n += r.count;
    return r.text;
  }
  if (Array.isArray(v)) return v.map((x) => redactDeep(x, tally));
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, redactDeep(x, tally)]));
  return v;
}

const FILE_TOOLS = new Set(["read_file", "write_file", "edit_file"]);
const stripped = (s: string) => `[file contents stripped, ${s.length} characters]`;

/** A call with what files held left out: read_file's result, write_file's content, edit_file's strings. */
export function stripFileContents(call: ToolCallRecord): ToolCallRecord {
  if (!FILE_TOOLS.has(call.name)) return call;
  const input = { ...((call.input ?? {}) as Record<string, unknown>) };
  for (const k of ["content", "old_string", "new_string", "oldString", "newString", "text"]) if (typeof input[k] === "string") input[k] = stripped(input[k] as string);
  const result = call.name === "read_file" && typeof call.result === "string" ? stripped(call.result) : call.result;
  return { ...call, input, ...(result !== undefined ? { result } : {}) };
}

const exportedEntries = (s: ExportableSession, o: ChatExportOptions): TranscriptEntry[] =>
  o.stripFiles ? s.transcript.map((t) => (t.kind === "tool" ? { ...t, call: stripFileContents(t.call) } : t)) : s.transcript;

/** A safe file name from the title: "Ease the doors open" gives ease-the-doors-open. */
export function exportFileName(s: Pick<ExportableSession, "title" | "id">, format: ChatExportFormat): string {
  const base = s.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || `session-${s.id.slice(0, 8)}`;
  return `${base}.${format === "markdown" ? "md" : "json"}`;
}

const fence = (text: string, lang = ""): string => {
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map((m) => m[0].length));
  const ticks = "`".repeat(longest + 1);
  return `${ticks}${lang}\n${text}\n${ticks}`;
};

const callLabel = (c: ToolCallRecord): string => {
  const i = (c.input ?? {}) as Record<string, unknown>;
  if (c.name === "ue_mcp" && typeof i.category === "string") return `ue_mcp ${i.category}.${String(i.method ?? i.action ?? "")}`;
  if (c.name === "agent") return `Subagent: ${String(i.description ?? "task")}`;
  const p = i.path ?? i.file_path ?? i.command ?? i.pattern;
  return typeof p === "string" ? `${c.name} ${p.split("\n")[0]}` : c.name;
};

const duration = (c: ToolCallRecord): string => {
  if (!c.endedAt) return "";
  const ms = Date.parse(c.endedAt) - Date.parse(c.startedAt);
  return Number.isFinite(ms) && ms >= 0 ? `, ${ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`}` : "";
};

const anchor = (id: string) => `subagent-${id.replace(/[^A-Za-z0-9_-]/g, "")}`;

function entryMarkdown(t: TranscriptEntry, out: string[]): void {
  switch (t.kind) {
    case "user":
      out.push(`### You (${t.at})`, "", t.text, "");
      return;
    case "assistant":
      out.push(`### Agent (${t.at})`, "", t.text, "");
      return;
    case "thinking":
      out.push(`<details><summary>Thinking${t.seconds ? ` (${t.seconds} s)` : ""}</summary>`, "", t.text, "", "</details>", "");
      return;
    case "note":
      out.push(`> ${t.text.replace(/\n/g, "\n> ")}`, "");
      return;
    case "tool": {
      const c = t.call;
      out.push(`#### ${callLabel(c)} (${c.outcome}${duration(c)})`, "");
      if (c.name === "agent") out.push(`Thread: [${callLabel(c)}](#${anchor(c.id)})`, "");
      out.push("Input:", "", fence(JSON.stringify(c.input ?? {}, null, 2), "json"), "");
      if (c.result !== undefined) out.push("Output:", "", fence(c.result), "");
      else if (c.resultSize !== undefined) out.push(`Output: ${c.resultSize} characters, not kept in the session.`, "");
      return;
    }
    case "compaction":
      out.push("---", "", `*The conversation was compacted here (${t.at}).*`, "");
      return;
    case "flow":
      out.push(`#### Flow ${t.name} (${t.state})`, "", ...(t.summary ? [t.summary, ""] : []));
      return;
    case "dialog":
      out.push(`#### Editor dialog: ${t.dialog.title}`, "");
      return;
    default:
      return;
  }
}

/** Markdown to read: the main thread, then each subagent's thread as a section the agent call links to. */
export function sessionMarkdown(s: ExportableSession, o: Omit<ChatExportOptions, "format"> = {}): string {
  const entries = exportedEntries(s, { format: "markdown", ...o });
  const out: string[] = [`# ${s.title}`, "", `- Session: ${s.id}`, `- Started: ${s.createdAt}`, `- Last activity: ${s.updatedAt}`];
  if (s.model) out.push(`- Model: ${s.model}`);
  if (s.mode && s.mode !== "agent") out.push(`- Mode: ${s.mode}`);
  if (s.tokens && Object.keys(s.tokens).length) out.push(`- Tokens: ${Object.values(s.tokens).reduce((a, b) => a + b, 0)}`);
  if (o.stripFiles) out.push("- File contents: stripped");
  out.push("");
  for (const t of entries) if (!t.parent) entryMarkdown(t, out);
  const agents = entries.filter((t): t is Extract<TranscriptEntry, { kind: "tool" }> => t.kind === "tool" && t.call.name === "agent");
  for (const a of agents) {
    const thread = entries.filter((t) => t.parent === a.call.id);
    out.push(`## <a id="${anchor(a.call.id)}"></a>${callLabel(a.call)}`, "");
    if (thread.length === 0) out.push("*No steps were kept for this subagent.*", "");
    for (const t of thread) entryMarkdown(t, out);
    if (a.call.result !== undefined) out.push("Result:", "", fence(a.call.result), "");
  }
  return out.join("\n");
}

/** JSON with everything the session keeps, subagent threads by their agent call. */
export function sessionJson(s: ExportableSession, o: Omit<ChatExportOptions, "format"> = {}): string {
  const entries = exportedEntries(s, { format: "json", ...o });
  const subagents = entries
    .filter((t): t is Extract<TranscriptEntry, { kind: "tool" }> => t.kind === "tool" && t.call.name === "agent")
    .map((a) => ({ callId: a.call.id, task: (a.call.input as { description?: unknown })?.description ?? null, transcript: entries.filter((t) => t.parent === a.call.id) }));
  return JSON.stringify(
    {
      format: "ue-mcp-studio.chat",
      version: 1,
      exportedAt: new Date().toISOString(),
      session: { id: s.id, title: s.title, createdAt: s.createdAt, updatedAt: s.updatedAt, model: s.model ?? null, mode: s.mode ?? "agent", tokens: s.tokens ?? {}, fileContentsStripped: !!o.stripFiles },
      transcript: entries.filter((t) => !t.parent),
      subagents,
    },
    null,
    2,
  );
}

/** The export a route answers: built, then every secret redacted. */
export function exportSession(s: ExportableSession, o: ChatExportOptions): ChatExport {
  if (o.format === "json") {
    const tally = { n: 0 };
    // Redacted value by value, so a replacement never breaks the JSON's quoting.
    const parsed = JSON.parse(sessionJson(s, o)) as unknown;
    const text = JSON.stringify(redactDeep(parsed, tally), null, 2);
    return { fileName: exportFileName(s, "json"), mimeType: "application/json", text, redactions: tally.n };
  }
  const r = redactSecrets(sessionMarkdown(s, o));
  return { fileName: exportFileName(s, "markdown"), mimeType: "text/markdown", text: r.text, redactions: r.count };
}
