import { useEffect, useState } from "react";
import type { DialogAnswer, DialogBlock, DialogForm, EditorDialog } from "@ue-mcp-studio/shared";
import { api } from "../api";
import {
  NATIVE_DETAILS_LABEL,
  NO_FORM_EDITS,
  agentSetLine,
  answerableHere,
  checkboxTicked,
  comboValue,
  decider,
  dialogForm,
  formHasFields,
  formParts,
  formRowName,
  formSet,
  formTableColumns,
  formTableHasChecks,
  formTableWidth,
  rowTicked,
  textFieldValue,
  type FormEdits,
  type FormTable,
  dialogBannerLead,
  dialogBody,
  dialogEyebrow,
  dialogHeading,
  dialogTitle,
  headingDetail,
  nativeAfterLine,
  nativeDetails,
  nativeSummary,
  isPathCell,
  itemListShown,
  readyIn,
  rowCheck,
  statusLine,
  stepText,
  tableColumns,
  tableHasChecks,
  tableWidth,
  tickableItems,
} from "@ue-mcp-studio/client-core";

/** The open editor dialogs of one session, each a card with the dialog's own buttons. */
export function DialogCards({ dialogs, now }: { dialogs: EditorDialog[]; now: number }) {
  if (dialogs.length === 0) return null;
  return (
    <div className="approvals dialogs" role="region" aria-label="Editor dialogs">
      {dialogs.map((d) => <DialogCard key={d.id} dialog={d} now={now} />)}
    </div>
  );
}

/** Ticks the person changed on the card, by item index, and whether they may change them now. */
interface Ticks {
  ticks: Record<number, boolean>;
  canTick: boolean;
  onTick: (index: number, checked: boolean) => void;
}

/** One of the dialog's tables: its headings, its rows, and each row's checkbox. */
function DialogTable({ dialog: d, table: t, ticks }: { dialog: EditorDialog; table: Extract<DialogBlock, { type: "table" }>; ticks: Ticks }) {
  const columns = tableColumns(t);
  const width = tableWidth(t);
  const checks = tableHasChecks(t);
  return (
    <div className="dialog-table-wrap">
      <table className="dialog-table">
        {columns.length > 0 && (
          <thead>
            <tr>
              {checks && <th className="check" aria-label="Selected" />}
              {Array.from({ length: width }, (_, c) => <th key={c} scope="col">{columns[c] ?? ""}</th>)}
            </tr>
          </thead>
        )}
        <tbody>
          {t.rows.map((row, r) => {
            const check = rowCheck(d, t, r);
            const item = check?.item ?? null;
            return (
              <tr key={r}>
                {checks && (
                  <td className="check">
                    {check && (
                      <input
                        type="checkbox"
                        aria-label={`Select ${row[0] ?? `row ${r + 1}`}`}
                        checked={item !== null ? ticks.ticks[item] ?? check.checked : check.checked}
                        disabled={item === null || !ticks.canTick}
                        onChange={(e) => item !== null && ticks.onTick(item, e.target.checked)}
                      />
                    )}
                  </td>
                )}
                {Array.from({ length: width }, (_, c) => {
                  const cell = row[c] ?? "";
                  return <td key={c} className={isPathCell(cell) ? "mono" : undefined}>{cell}</td>;
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** The dialog's body: ue-mcp's paragraphs and tables, or its flat text from an older ue-mcp. */
function DialogBody({ dialog: d, ticks }: { dialog: EditorDialog; ticks: Ticks }) {
  const body = dialogBody(d);
  if (body.kind === "text") return body.text ? <pre className="output dialog-message">{body.text}</pre> : null;
  return (
    <div className="dialog-body">
      {body.blocks.map((b, i) => b.type === "paragraph"
        ? <p key={i} className="dialog-paragraph">{b.text}</p>
        : <DialogTable key={i} dialog={d} table={b} ticks={ticks} />)}
    </div>
  );
}

/** The card's form: what the person changed, and whether they may change it now. */
interface FormState {
  form: DialogForm;
  edits: FormEdits;
  canEdit: boolean;
  onEdit: (edits: FormEdits) => void;
}

/** One of the form's tables: its headings, its rows, and each row's checkbox, by row id. */
function FormTableView({ dialog: d, table: t, state: s }: { dialog: EditorDialog; table: FormTable; state: FormState }) {
  const columns = formTableColumns(t);
  const width = formTableWidth(t);
  const checks = formTableHasChecks(t);
  return (
    <div className="dialog-table-wrap">
      <table className="dialog-table">
        {columns.length > 0 && (
          <thead>
            <tr>
              {checks && <th className="check" aria-label="Selected" />}
              {Array.from({ length: width }, (_, c) => <th key={c} scope="col">{columns[c] ?? ""}</th>)}
            </tr>
          </thead>
        )}
        <tbody>
          {t.rows.map((row) => {
            const ticked = rowTicked(d, s.edits, row);
            return (
              <tr key={row.id}>
                {checks && (
                  <td className="check">
                    {ticked !== null && (
                      <input
                        type="checkbox"
                        aria-label={`Select ${formRowName(row)}`}
                        checked={ticked}
                        disabled={!row.enabled || !s.canEdit}
                        onChange={(e) => s.onEdit({ ...s.edits, rows: { ...s.edits.rows, [row.id]: e.target.checked } })}
                      />
                    )}
                  </td>
                )}
                {Array.from({ length: width }, (_, c) => {
                  const cell = row.cells[c] ?? "";
                  return <td key={c} className={isPathCell(cell) ? "mono" : undefined}>{cell}</td>;
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** The dialog's body with a form: its paragraphs and its tables, in the dialog's order. */
function FormBody({ dialog: d, state }: { dialog: EditorDialog; state: FormState }) {
  const parts = formParts(d, state.form);
  if (parts.length === 0) return null;
  return (
    <div className="dialog-body">
      {parts.map((p, i) => p.type === "paragraph"
        ? <p key={i} className="dialog-paragraph">{p.text}</p>
        : <FormTableView key={i} dialog={d} table={p.table} state={state} />)}
    </div>
  );
}

/** The form's checkboxes, text fields and pickers, each with the dialog's own label. */
function FormFields({ dialog: d, state: s }: { dialog: EditorDialog; state: FormState }) {
  const f = s.form;
  if (!formHasFields(f)) return null;
  return (
    <div className="dialog-fields form-fields" role="group" aria-label="Dialog fields">
      {f.checkboxes.map((b) => (
        <label key={b.id} className="row toggle small">
          <input
            type="checkbox"
            checked={checkboxTicked(d, s.edits, b)}
            disabled={!b.enabled || !s.canEdit}
            onChange={(e) => s.onEdit({ ...s.edits, checkboxes: { ...s.edits.checkboxes, [b.id]: e.target.checked } })}
          />
          <span>{b.label || b.id}</span>
        </label>
      ))}
      {f.textFields.map((t) => (
        <label key={`t${t.index}`} className="form-field">
          <span className="small">{t.label || `Text field ${t.index + 1}`}</span>
          <input
            type="text"
            value={textFieldValue(d, s.edits, t)}
            placeholder={t.hint}
            readOnly={t.readOnly}
            disabled={!t.enabled || !s.canEdit}
            onChange={(e) => s.onEdit({ ...s.edits, textFields: { ...s.edits.textFields, [t.index]: e.target.value } })}
          />
        </label>
      ))}
      {f.combos.map((c) => {
        const value = comboValue(d, s.edits, c);
        const options = c.options && c.options.length > 0 ? (c.options.includes(value) ? c.options : [value, ...c.options]) : null;
        return (
          <label key={`c${c.index}`} className="form-field">
            <span className="small">{c.label || `Picker ${c.index + 1}`}</span>
            {options ? (
              <select
                value={value}
                disabled={!c.enabled || !s.canEdit}
                onChange={(e) => s.onEdit({ ...s.edits, combos: { ...s.edits.combos, [c.index]: e.target.value } })}
              >
                {options.map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
            ) : (
              <input type="text" value={value} readOnly disabled />
            )}
          </label>
        );
      })}
    </div>
  );
}

/** Every transition so far, oldest first: "8:12:42 AM  Decision: Don't Save (agent)". */
function Steps({ dialog: d, now }: { dialog: EditorDialog; now: number }) {
  if (d.steps.length === 0) return null;
  return (
    <ol className="dialog-steps small" aria-label="What happened">
      {d.steps.map((s, i) => (
        <li key={i}>
          <span className="dim mono">{new Date(s.at).toLocaleTimeString()}</span>
          <span>{stepText(d, i, now)}</span>
        </li>
      ))}
    </ol>
  );
}

/** "Editor dialog · Save Content", with the call that met it in the tooltip only. */
function Heading({ dialog: d }: { dialog: EditorDialog }) {
  return (
    <div className="approval-head dialog-heading" title={headingDetail(d) ?? undefined}>
      <span className="eyebrow">{dialogEyebrow(d)}</span>
      <span className="dim" aria-hidden="true">·</span>
      <strong className="dialog-title">{dialogTitle(d)}</strong>
    </div>
  );
}

/**
 * One dialog: its title, message and buttons, which call met it, and one line
 * that says who decides right now. A press is sent to ue-mcp, which presses
 * that button in the editor.
 */
export function DialogCard({ dialog: d, now }: { dialog: EditorDialog; now: number }) {
  const [sent, setSent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ticks, setTicks] = useState<Record<number, boolean>>({});
  const [edits, setEdits] = useState<FormEdits>(NO_FORM_EDITS);
  const rows = tickableItems(d);
  const form = dialogForm(d);
  const who = decider(d);
  const wait = readyIn(d, now);

  // Asked while the user is elsewhere: the dialog.waiting notification tells them, under each device's rules (notify.ts).
  // A new phase can be answered again.
  useEffect(() => setSent(null), [who, d.held?.button]);

  const send = (label: string, answer: DialogAnswer) => {
    setSent(label);
    setError(null);
    api.answerDialog(d.id, answer).catch((e: Error) => {
      setSent(null);
      setError(e.message);
    });
  };
  const press = (button: string) => {
    if (form) {
      // A dialog with a form is answered with what the card changed on it.
      const set = formSet(d, edits);
      send(button, { answer: "press", button, ...(set.length > 0 ? { set } : {}) });
      return;
    }
    const items = rows.length > 0 ? rows.map((i) => ({ index: i.index, checked: ticks[i.index] ?? i.checked })) : undefined;
    send(button, { answer: "press", button, ...(items ? { items } : {}) });
  };

  const busy = sent !== null;
  const tickState: Ticks = {
    ticks,
    canTick: who === "you" && !busy,
    onTick: (index, checked) => setTicks({ ...ticks, [index]: checked }),
  };
  // The form can be changed while the card asks, and while the agent's answer waits to be overridden.
  const formState: FormState | null = form ? { form, edits, canEdit: !busy && (who === "you" || !!d.held), onEdit: setEdits } : null;
  const agentLine = agentSetLine(d);
  const summary = nativeSummary(d);
  const after = nativeAfterLine(d);
  const details = nativeDetails(d);
  return (
    <div className={`approval card dialog-card${d.native ? ` native ${d.native.kind}` : ""}`} role="group" aria-label={dialogHeading(d)}>
      <Heading dialog={d} />
      {summary && <p className="dialog-summary">{summary}</p>}
      {formState ? (
        <>
          <FormBody dialog={d} state={formState} />
          <FormFields dialog={d} state={formState} />
        </>
      ) : <DialogBody dialog={d} ticks={tickState} />}
      {agentLine && <p className="dialog-agent-set small">{agentLine}</p>}
      {after && <p className="dialog-after small">{after}</p>}
      {details.length > 0 && (
        <details className="dialog-details">
          <summary className="small">{NATIVE_DETAILS_LABEL} ({details.length})</summary>
          <pre className="output mono">{details.join("\n")}</pre>
        </details>
      )}
      {rows.length > 0 && itemListShown(d) && (
        <div className="dialog-items" role="group" aria-label="Assets">
          {rows.map((i) => (
            <label key={i.index} className="row toggle small">
              <input
                type="checkbox"
                disabled={who !== "you" || busy}
                checked={ticks[i.index] ?? i.checked}
                onChange={(e) => setTicks({ ...ticks, [i.index]: e.target.checked })}
              />
              <span>{i.label}</span>
              <span className="dim mono">{i.cells.find((c) => c.startsWith("/"))}</span>
            </label>
          ))}
        </div>
      )}
      {/* who- prefixed: a bare "editor" class picked up the code editor's box styles.
          While a press is held, its row in the record counts it down instead. */}
      {!d.held && <div className={`dialog-status who-${who}`} role="status">{statusLine(d, now)}</div>}
      {error && <div className="banner bad">{error}</div>}
      {d.held ? (
        <div className="row approval-actions">
          <button className="primary" disabled={busy} onClick={() => send(d.held!.button, { answer: "release" })}>Press {d.held.button} now</button>
          {d.buttons.filter((b) => b !== d.held!.button).map((b) => (
            <button key={b} disabled={busy} onClick={() => press(b)} title={`Override: press ${b} instead`}>{b} instead</button>
          ))}
        </div>
      ) : who === "you" ? (
        <div className="row approval-actions">
          {d.buttons.map((b, i) => (
            <button key={b} className={i === 0 ? "primary" : undefined} disabled={busy || wait > 0} onClick={() => press(b)}>{b}</button>
          ))}
          <button className="ghost" disabled={busy || wait > 0} onClick={() => send("delegate", { answer: "delegate" })} title="The agent picks the answer for this dialog">Let the agent decide</button>
        </div>
      ) : who === "agent" ? (
        <div className="row approval-actions">
          <span className="dim small">Answer it yourself:</span>
          {d.buttons.map((b) => <button key={b} disabled={busy} onClick={() => press(b)}>{b}</button>)}
        </div>
      ) : answerableHere(d) ? (
        <div className="row approval-actions">
          {d.buttons.map((b, i) => (
            <button key={b} className={i === 0 ? "primary" : undefined} disabled={busy} onClick={() => press(b)}>{b}</button>
          ))}
        </div>
      ) : null}
      <Steps dialog={d} now={now} />
    </div>
  );
}

/** A dialog in the transcript: its heading and every transition, the last of which is how it ended. */
export function DialogLine({ dialog: d }: { dialog: EditorDialog }) {
  return (
    <div className="dialog-line" role="note">
      <Heading dialog={d} />
      <Steps dialog={d} now={Date.now()} />
      {agentSetLine(d) && <p className="dialog-agent-set small">{agentSetLine(d)}</p>}
    </div>
  );
}

/** The banner line while a dialog holds the editor: the same line the card says. */
export function DialogBannerLine({ dialog: d, now }: { dialog: EditorDialog; now: number }) {
  return (
    <div className="banner warn editor-banner dialog-banner" role="status">
      <span className="editor-banner-text">
        <strong>{dialogBannerLead(d)}</strong> {dialogTitle(d)}
        <span className="dim"> {statusLine(d, now)}</span>
      </span>
    </div>
  );
}
