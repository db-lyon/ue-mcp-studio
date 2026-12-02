/**
 * Editor dialogs as a client shows them: the one line the card, the banner and
 * the transcript say about who decides right now, and when the card may be
 * answered.
 */
import { dialogFormOf, type DialogBlock, type DialogForm, type DialogFormSet, type EditorDialog } from "@ue-mcp-studio/shared";

type Item = NonNullable<EditorDialog["items"]>[number];
type Table = Extract<DialogBlock, { type: "table" }>;

/**
 * The dialog cards a chat draws: the dialogs this chat's calls met, and any no
 * session owns (another client's call), so a dialog the banner names always has
 * a card to answer it from. A native Windows dialog is drawn above every view
 * instead, as its own card.
 */
export function chatDialogs(dialogs: readonly EditorDialog[], sessionId: string): EditorDialog[] {
  return dialogs.filter((d) => !d.native && (d.sessionId === sessionId || d.sessionId === null));
}

/** A row a person can tick: one carrying a path, which the header's select-all box does not. */
function tickable(i: Item): boolean {
  return i.cells.some((c) => c.startsWith("/"));
}

/** The rows a person can tick: each unsaved asset of a save prompt. A press sends their ticks. */
export function tickableItems(d: EditorDialog): Item[] {
  return (d.items ?? []).filter(tickable);
}

/**
 * What a card draws as the dialog's body: ue-mcp's blocks when it read them,
 * the flat message otherwise, without the lines that only repeat a button
 * label (the buttons are drawn as buttons).
 */
export type DialogBody = { kind: "blocks"; blocks: DialogBlock[] } | { kind: "text"; text: string };

function wellFormed(b: DialogBlock): boolean {
  if (b.type === "paragraph") return typeof b.text === "string" && b.text.trim() !== "";
  return b.type === "table" && Array.isArray(b.columns) && Array.isArray(b.rows) && b.rows.every(Array.isArray);
}

export function dialogBody(d: EditorDialog): DialogBody {
  const blocks = (d.blocks ?? []).filter(wellFormed);
  if (blocks.length > 0) return { kind: "blocks", blocks };
  const buttons = new Set(d.buttons.map((b) => b.trim()));
  return { kind: "text", text: d.message.split("\n").filter((l) => !buttons.has(l.trim())).join("\n").trim() };
}

/** A table's column headings, or none when every heading is empty. */
export function tableColumns(t: Table): string[] {
  return t.columns.some((c) => c.trim() !== "") ? t.columns : [];
}

/** How many cells a table's rows are drawn with: its widest row or its headings. */
export function tableWidth(t: Table): number {
  return Math.max(t.columns.length, ...t.rows.map((r) => r.length), 0);
}

/** Whether a table has a checkbox column. */
export function tableHasChecks(t: Table): boolean {
  return (t.checked ?? []).some((c) => typeof c === "boolean");
}

/**
 * One table row's checkbox: its state, and the item a tick on it changes when
 * the row is one a person can tick. Null for a row without a checkbox.
 */
export function rowCheck(d: EditorDialog, t: Table, row: number): { checked: boolean; item: number | null } | null {
  const checked = t.checked?.[row];
  if (typeof checked !== "boolean") return null;
  const index = t.items?.[row];
  const item = typeof index === "number" ? d.items?.find((i) => i.index === index) : undefined;
  return { checked, item: item && tickable(item) ? item.index : null };
}

/**
 * Whether the separate list of tickable rows is drawn. Not when the body's
 * table already shows each row's checkbox: the same rows twice is noise.
 */
export function itemListShown(d: EditorDialog): boolean {
  if (dialogForm(d)) return false;
  const body = dialogBody(d);
  return body.kind === "text" || !body.blocks.some((b) => b.type === "table" && tableHasChecks(b));
}

// ── The dialog's form (ue-mcp 1.4.16-beta.17 and later) ───────────────

export type FormTable = DialogForm["tables"][number];
export type FormRow = FormTable["rows"][number];
export type FormCheckbox = DialogForm["checkboxes"][number];
export type FormTextField = DialogForm["textFields"][number];
export type FormCombo = DialogForm["combos"][number];

/**
 * The dialog's form, when ue-mcp reported one. A card that has it draws its
 * tables, checkboxes, text fields and pickers and answers with `set`; without
 * it, the card draws `blocks` and ticks `items` as before.
 */
export function dialogForm(d: EditorDialog): DialogForm | null {
  return d.native ? null : dialogFormOf(d.form) ?? null;
}

/** What the person changed on the card's form, by row id, checkbox id, text field index and picker index. */
export interface FormEdits {
  rows: Record<string, boolean>;
  checkboxes: Record<string, boolean>;
  textFields: Record<number, string>;
  combos: Record<number, string>;
}

export const NO_FORM_EDITS: FormEdits = { rows: {}, checkboxes: {}, textFields: {}, combos: {} };

/** The agent's set as edits, so the card shows what it chose while its answer waits. */
function agentEdits(d: EditorDialog): FormEdits {
  const out: FormEdits = { rows: {}, checkboxes: {}, textFields: {}, combos: {} };
  const form = dialogForm(d);
  for (const s of d.agentSet ?? []) {
    if ("row" in s) out.rows[s.row] = s.checked;
    else if ("checkbox" in s) out.checkboxes[s.checkbox] = s.checked;
    else if ("textField" in s) out.textFields[s.textField] = s.text;
    else if ("option" in s) out.combos[s.combo] = s.option;
    else {
      const option = form?.combos.find((c) => c.index === s.combo)?.options?.[s.optionIndex];
      if (option !== undefined) out.combos[s.combo] = option;
    }
  }
  return out;
}

/** A row's tick as the card shows it: the person's change, else the agent's, else the dialog's. Null for a row without a checkbox. */
export function rowTicked(d: EditorDialog, edits: FormEdits, row: FormRow): boolean | null {
  if (typeof row.checked !== "boolean") return null;
  return edits.rows[row.id] ?? agentEdits(d).rows[row.id] ?? row.checked;
}

export function checkboxTicked(d: EditorDialog, edits: FormEdits, box: FormCheckbox): boolean {
  return edits.checkboxes[box.id] ?? agentEdits(d).checkboxes[box.id] ?? box.checked;
}

export function textFieldValue(d: EditorDialog, edits: FormEdits, f: FormTextField): string {
  return edits.textFields[f.index] ?? agentEdits(d).textFields[f.index] ?? f.value;
}

export function comboValue(d: EditorDialog, edits: FormEdits, c: FormCombo): string {
  return edits.combos[c.index] ?? agentEdits(d).combos[c.index] ?? c.value;
}

/** Whether a table has a checkbox column. */
export function formTableHasChecks(t: FormTable): boolean {
  return t.rows.some((r) => typeof r.checked === "boolean");
}

/** How many cells a form table's rows are drawn with: its widest row or its headings. */
export function formTableWidth(t: FormTable): number {
  return Math.max(t.columns.length, ...t.rows.map((r) => r.cells.length), 0);
}

/** A form table's column headings, or none when every heading is empty. */
export function formTableColumns(t: FormTable): string[] {
  return t.columns.some((c) => c.trim() !== "") ? t.columns : [];
}

/** A row's name for its checkbox's label: its first cell, else its id. */
export function formRowName(row: FormRow): string {
  return row.cells.find((c) => c.trim() !== "") ?? row.id;
}

/**
 * The `set` a press sends: every control the card shows differently from how
 * the dialog reported it, the agent's choices included while its answer waits.
 * Empty when nothing changed.
 */
export function formSet(d: EditorDialog, edits: FormEdits): DialogFormSet[] {
  const form = dialogForm(d);
  if (!form) return [];
  const out: DialogFormSet[] = [];
  for (const t of form.tables) {
    for (const row of t.rows) {
      const shown = rowTicked(d, edits, row);
      if (shown !== null && shown !== row.checked) out.push({ row: row.id, checked: shown });
    }
  }
  for (const box of form.checkboxes) {
    const shown = checkboxTicked(d, edits, box);
    if (shown !== box.checked) out.push({ checkbox: box.id, checked: shown });
  }
  for (const f of form.textFields) {
    const shown = textFieldValue(d, edits, f);
    if (shown !== f.value) out.push({ textField: f.index, text: shown });
  }
  for (const c of form.combos) {
    const shown = comboValue(d, edits, c);
    if (shown !== c.value) out.push({ combo: c.index, option: shown });
  }
  return out;
}

/** Whether the card has any control on its form apart from its tables. */
export function formHasFields(form: DialogForm): boolean {
  return form.checkboxes.length + form.textFields.length + form.combos.length > 0;
}

/**
 * The card's body with a form: the dialog's paragraphs, and each of its tables
 * where the dialog shows it. A table ue-mcp read only as a form is drawn after
 * the text. Without blocks, the flat text without the lines the form or the
 * buttons already show.
 */
export type FormPart = { type: "paragraph"; text: string } | { type: "table"; table: FormTable };

export function formParts(d: EditorDialog, form: DialogForm): FormPart[] {
  const parts: FormPart[] = [];
  const blocks = (d.blocks ?? []).filter(wellFormed);
  let next = 0;
  if (blocks.length > 0) {
    for (const b of blocks) {
      if (b.type === "paragraph") parts.push({ type: "paragraph", text: b.text });
      else if (next < form.tables.length) parts.push({ type: "table", table: form.tables[next++] });
    }
  } else {
    const shown = new Set<string>([
      ...d.buttons,
      ...form.tables.flatMap((t) => [...t.columns, ...t.rows.flatMap((r) => r.cells)]),
      ...form.checkboxes.map((c) => c.label),
      ...form.textFields.flatMap((f) => [f.label, f.value]),
      ...form.combos.flatMap((c) => [c.label, c.value]),
    ].map((s) => s.trim()).filter((s) => s !== ""));
    const text = d.message.split("\n").filter((l) => !shown.has(l.trim())).join("\n").trim();
    if (text) parts.push({ type: "paragraph", text });
  }
  for (; next < form.tables.length; next++) parts.push({ type: "table", table: form.tables[next] });
  return parts;
}

/**
 * What the agent set on the form with its answer, in a line for the card and
 * the transcript: "Agent's changes: L_Test unticked, Name set to "Door"". Null
 * when it set nothing.
 */
export function agentSetLine(d: EditorDialog): string | null {
  const set = d.agentSet ?? [];
  if (set.length === 0) return null;
  const form = dialogFormOf(d.form);
  const rowName = (id: string) => {
    for (const t of form?.tables ?? []) {
      const row = t.rows.find((r) => r.id === id);
      if (row) return formRowName(row);
    }
    return id;
  };
  const fieldName = (index: number, list: Array<{ index: number; label: string }> | undefined, kind: string) =>
    list?.find((f) => f.index === index)?.label || `${kind} ${index + 1}`;
  const parts = set.map((s) => {
    if ("row" in s) return `${rowName(s.row)} ${s.checked ? "ticked" : "unticked"}`;
    if ("checkbox" in s) {
      const label = form?.checkboxes.find((c) => c.id === s.checkbox)?.label || s.checkbox;
      return `${label} ${s.checked ? "ticked" : "unticked"}`;
    }
    if ("textField" in s) return `${fieldName(s.textField, form?.textFields, "Text field")} set to "${s.text}"`;
    const combo = form?.combos.find((c) => c.index === s.combo);
    const option = "option" in s ? s.option : combo?.options?.[s.optionIndex] ?? `option ${s.optionIndex + 1}`;
    return `${fieldName(s.combo, form?.combos, "Picker")} set to "${option}"`;
  });
  return `Agent's changes: ${parts.join(", ")}`;
}

/** A cell that holds an object path, drawn in the mono face. */
export function isPathCell(cell: string): boolean {
  return cell.startsWith("/");
}

/** m:ss, for a countdown. */
export function clock(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** Milliseconds until the card's buttons may be pressed; 0 when they may. */
export function readyIn(d: EditorDialog, now: number): number {
  return d.asking ? Math.max(0, d.asking.since + d.asking.minHumanMs - now) : 0;
}

/** Who is deciding: the user, the agent, or the editor. */
export type Decider = "you" | "agent" | "editor" | "done";

export function decider(d: EditorDialog): Decider {
  if (d.held || d.outcome?.kind === "delegated") return "agent";
  if (d.outcome) return "done";
  if (d.asking) return "you";
  return d.mode === "auto" ? "agent" : "editor";
}

/** "8 s to override": what is left of the agent's held press, or null when none is held. */
export function overrideLeft(d: EditorDialog, now: number): string | null {
  if (!d.held) return null;
  return `${Math.max(0, Math.ceil((d.held.until - now) / 1000))} s to override`;
}

/**
 * The truth about who decides, right now, and what happens next, in as few
 * words as hold it. "Waiting for you" only while nothing else will answer, and
 * then with the deadline when one applies.
 */
export function statusLine(d: EditorDialog, now: number): string {
  if (d.held) return `Decision: ${d.held.button} (agent) · ${overrideLeft(d, now)}`;
  const o = d.outcome;
  if (o?.kind === "delegated") return o.by === "policy" ? "Agent deciding (timeout)" : "Agent deciding";
  if (o) return outcomeLine(d);
  const a = d.asking;
  if (a) {
    if (a.deadline === null) return a.policy.kind === "safe" ? "Waiting for you · no Cancel or Keep to press for you" : "Waiting for you";
    const left = clock(a.deadline - now);
    return a.policy.kind === "agent" ? `Waiting for you · agent decides in ${left}` : `Waiting for you · ${a.safeButton} in ${left}`;
  }
  if (d.native) return d.mode === "auto" ? "Agent deciding · you can answer here too" : "Waiting for you, here or in the editor";
  if (d.mode === "auto") return "Agent deciding";
  if (d.mode === "defer") return "Waiting for an answer in the editor";
  return "Not put to Studio yet · answer it in the editor";
}

/**
 * Whether the card offers the dialog's own buttons while nobody asked the
 * user: a native Windows dialog is answered from any client, whatever the mode.
 */
export function answerableHere(d: EditorDialog): boolean {
  return !!d.native && !d.outcome && !d.held && d.buttons.length > 0;
}

/** The card's eyebrow: what kind of dialog this is. */
export function dialogEyebrow(d: EditorDialog): string {
  if (d.native?.kind === "gpu-crash") return "GPU device lost";
  if (d.native) return "Windows dialog";
  return "Editor dialog";
}

/** The banner's lead: what the editor is waiting on. */
export function dialogBannerLead(d: EditorDialog): string {
  if (d.native?.kind === "gpu-crash") return "The editor lost its GPU device:";
  return d.native ? "Editor waiting on a Windows dialog:" : "Editor waiting on a dialog:";
}

/** What a native dialog means, in one sentence from ue-mcp, or null for a Slate dialog. */
export function nativeSummary(d: EditorDialog): string | null {
  return d.native?.summary ?? null;
}

/** What happens after it is answered, when that is worth saying: a GPU device loss ends the editor. */
export function nativeAfterLine(d: EditorDialog): string | null {
  if (d.native?.kind === "gpu-crash") return "Once the editor has exited, start it again from the editor banner.";
  return null;
}

/** The editor log lines that explain a native dialog, such as the GPU state after a device loss. */
export function nativeDetails(d: EditorDialog): string[] {
  return d.native?.details ?? [];
}

/** The heading of the log lines under the card. */
export const NATIVE_DETAILS_LABEL = "From the editor log";

/** Which call met it: "editor(stop_editor)", with the subagent when one did. */
export function whoLine(d: EditorDialog): string | null {
  if (!d.call) return null;
  const [category, action] = d.call.split(".");
  return `${category}(${action})${d.subagent ? ` in subagent ${d.subagent}` : ""}`;
}

/** The dialog's title as the card heads it. */
export function dialogTitle(d: EditorDialog): string {
  return d.title || "(untitled dialog)";
}

/** The card's one-line heading: "Editor dialog · Save Content". */
export function dialogHeading(d: EditorDialog): string {
  return `${dialogEyebrow(d)} · ${dialogTitle(d)}`;
}

/** The heading's tooltip: which call met it, or null when none did. Never drawn on the card itself. */
export function headingDetail(d: EditorDialog): string | null {
  const who = whoLine(d);
  return who ? `Met by ${who}` : null;
}

/**
 * One row of the record as drawn. The agent's held choice is the newest row
 * while its override window lasts, and only then does the row count it down;
 * once pressed or overridden it reads as recorded.
 */
export function stepText(d: EditorDialog, index: number, now: number): string {
  const text = d.steps[index]?.text ?? "";
  const left = overrideLeft(d, now);
  return left && index === d.steps.length - 1 ? `${text} · ${left}` : text;
}

/** How it ended, in the record's terse form; empty while it has not. */
export function outcomeLine(d: EditorDialog): string {
  const o = d.outcome;
  if (!o || o.kind === "delegated") return "";
  if (o.kind === "closed") return "Closed in editor";
  return `Pressed: ${o.button} (${o.by === "policy" ? "timeout" : o.by})`;
}
