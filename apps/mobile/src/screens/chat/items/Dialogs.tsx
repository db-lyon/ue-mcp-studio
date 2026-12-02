import { useEffect, useState } from "react";
import { Pressable, Text, View, useWindowDimensions } from "react-native";
import type { DialogAnswer, DialogBlock, DialogForm, EditorDialog } from "@ue-mcp-studio/shared";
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
import { Banner, baseFont, Check, ContentButton, font, Input, labelFont, Output, useTheme, type Theme } from "../../../ui";
import { useProjectNav } from "../../../nav";
import { haptic } from "../../../native/haptics";
import { approvalCard, CardsRegion } from "./Approvals";
import { Select } from "./Forms";

const small = (t: Theme) => ({ ...baseFont(t), fontSize: 12, lineHeight: 12 * (t.base.lineHeight / t.base.size) });

/** The open editor dialogs of one session, each a card with the dialog's own buttons. */
export function DialogCards({ dialogs, now }: { dialogs: EditorDialog[]; now: number }) {
  if (dialogs.length === 0) return null;
  return (
    <CardsRegion label="Editor dialogs" testID="dialogs">
      {dialogs.map((d) => <DialogCard key={d.id} dialog={d} now={now} />)}
    </CardsRegion>
  );
}

/** Ticks the person changed on the card, by item index, and whether they may change them now. */
interface Ticks {
  ticks: Record<number, boolean>;
  canTick: boolean;
  onTick: (index: number, checked: boolean) => void;
}

type Table = Extract<DialogBlock, { type: "table" }>;

/** Each column's share of the width: its longest text, within bounds, so a path column gets the room it needs. */
function columnWeights(t: Table, width: number): number[] {
  return Array.from({ length: width }, (_, c) =>
    Math.min(30, Math.max(4, (t.columns[c] ?? "").length, ...t.rows.map((r) => (r[c] ?? "").length))));
}

/** One of the dialog's tables (table.dialog-table): its headings, its rows, and each row's checkbox. */
function DialogTable({ dialog: d, table: tb, ticks }: { dialog: EditorDialog; table: Table; ticks: Ticks }) {
  const t = useTheme();
  const columns = tableColumns(tb);
  const width = tableWidth(tb);
  const checks = tableHasChecks(tb);
  const weights = columnWeights(tb, width);
  const cellText = (cell: string) => (isPathCell(cell)
    ? { ...font(t, "mono", 400, 12), lineHeight: 12 * (t.base.lineHeight / t.base.size), color: t.c.text }
    : { ...small(t), color: t.c.text });
  const cell = (c: number) => ({ flexGrow: weights[c], flexShrink: 1, flexBasis: 0, minWidth: 0, paddingVertical: 5, paddingHorizontal: 8 });
  const checkCell = { width: 40, paddingLeft: 8 };
  return (
    <View accessibilityLabel="Table" style={{ borderWidth: 1, borderColor: t.c.lineStrong, borderRadius: 6, overflow: "hidden" }}>
      {columns.length > 0 ? (
        <View style={{ flexDirection: "row", backgroundColor: t.c.panel2, borderBottomWidth: 1, borderBottomColor: t.c.lineStrong }}>
          {checks ? <View style={checkCell} /> : null}
          {Array.from({ length: width }, (_, c) => (
            <View key={c} style={cell(c)}>
              <Text style={{ ...small(t), ...font(t, "sans", 600, 12), color: t.c.muted }}>{columns[c] ?? ""}</Text>
            </View>
          ))}
        </View>
      ) : null}
      {tb.rows.map((row, r) => {
        const check = rowCheck(d, tb, r);
        const item = check?.item ?? null;
        return (
          <View key={r} style={{ flexDirection: "row", alignItems: "center", borderTopWidth: r > 0 ? 1 : 0, borderTopColor: t.c.line }}>
            {checks ? (
              <View style={checkCell}>
                {check ? (
                  <Check
                    label={`Select ${row[0] ?? `row ${r + 1}`}`}
                    checked={item !== null ? ticks.ticks[item] ?? check.checked : check.checked}
                    disabled={item === null || !ticks.canTick}
                    onChange={(v) => item !== null && ticks.onTick(item, v)}
                  />
                ) : null}
              </View>
            ) : null}
            {Array.from({ length: width }, (_, c) => (
              <View key={c} style={cell(c)}>
                <Text style={cellText(row[c] ?? "")}>{row[c] ?? ""}</Text>
              </View>
            ))}
          </View>
        );
      })}
    </View>
  );
}

/** The dialog's body: ue-mcp's paragraphs and tables, or its flat text from an older ue-mcp. */
function DialogBody({ dialog: d, ticks, maxHeight }: { dialog: EditorDialog; ticks: Ticks; maxHeight: number }) {
  const t = useTheme();
  const body = dialogBody(d);
  if (body.kind === "text") return body.text ? <Output maxHeight={maxHeight}>{body.text}</Output> : null;
  return (
    <View style={{ gap: 8 }}>
      {body.blocks.map((b, i) => b.type === "paragraph"
        ? <Text key={i} style={{ ...baseFont(t), color: t.c.text }}>{b.text}</Text>
        : <DialogTable key={i} dialog={d} table={b} ticks={ticks} />)}
    </View>
  );
}

/** The card's form: what the person changed, and whether they may change it now. */
interface FormState {
  form: DialogForm;
  edits: FormEdits;
  canEdit: boolean;
  onEdit: (edits: FormEdits) => void;
}

/** One of the form's tables (table.dialog-table): its headings, its rows, and each row's checkbox, by row id. */
function FormTableView({ dialog: d, table: tb, state: s }: { dialog: EditorDialog; table: FormTable; state: FormState }) {
  const t = useTheme();
  const columns = formTableColumns(tb);
  const width = formTableWidth(tb);
  const checks = formTableHasChecks(tb);
  const weights = Array.from({ length: width }, (_, c) =>
    Math.min(30, Math.max(4, (tb.columns[c] ?? "").length, ...tb.rows.map((r) => (r.cells[c] ?? "").length))));
  const cellText = (cell: string) => (isPathCell(cell)
    ? { ...font(t, "mono", 400, 12), lineHeight: 12 * (t.base.lineHeight / t.base.size), color: t.c.text }
    : { ...small(t), color: t.c.text });
  const cell = (c: number) => ({ flexGrow: weights[c], flexShrink: 1, flexBasis: 0, minWidth: 0, paddingVertical: 5, paddingHorizontal: 8 });
  const checkCell = { width: 40, paddingLeft: 8 };
  return (
    <View accessibilityLabel="Table" style={{ borderWidth: 1, borderColor: t.c.lineStrong, borderRadius: 6, overflow: "hidden" }}>
      {columns.length > 0 ? (
        <View style={{ flexDirection: "row", backgroundColor: t.c.panel2, borderBottomWidth: 1, borderBottomColor: t.c.lineStrong }}>
          {checks ? <View style={checkCell} /> : null}
          {Array.from({ length: width }, (_, c) => (
            <View key={c} style={cell(c)}>
              <Text style={{ ...small(t), ...font(t, "sans", 600, 12), color: t.c.muted }}>{columns[c] ?? ""}</Text>
            </View>
          ))}
        </View>
      ) : null}
      {tb.rows.map((row, r) => {
        const ticked = rowTicked(d, s.edits, row);
        return (
          <View key={row.id} style={{ flexDirection: "row", alignItems: "center", borderTopWidth: r > 0 ? 1 : 0, borderTopColor: t.c.line }}>
            {checks ? (
              <View style={checkCell}>
                {ticked !== null ? (
                  <Check
                    label={`Select ${formRowName(row)}`}
                    checked={ticked}
                    disabled={!row.enabled || !s.canEdit}
                    onChange={(v) => s.onEdit({ ...s.edits, rows: { ...s.edits.rows, [row.id]: v } })}
                  />
                ) : null}
              </View>
            ) : null}
            {Array.from({ length: width }, (_, c) => (
              <View key={c} style={cell(c)}>
                <Text style={cellText(row.cells[c] ?? "")}>{row.cells[c] ?? ""}</Text>
              </View>
            ))}
          </View>
        );
      })}
    </View>
  );
}

/** The dialog's body with a form: its paragraphs and its tables, in the dialog's order. */
function FormBody({ dialog: d, state }: { dialog: EditorDialog; state: FormState }) {
  const t = useTheme();
  const parts = formParts(d, state.form);
  if (parts.length === 0) return null;
  return (
    <View style={{ gap: 8 }}>
      {parts.map((p, i) => p.type === "paragraph"
        ? <Text key={i} style={{ ...baseFont(t), color: t.c.text }}>{p.text}</Text>
        : <FormTableView key={i} dialog={d} table={p.table} state={state} />)}
    </View>
  );
}

/** The form's checkboxes, text fields and pickers (div.dialog-fields), each with the dialog's own label. */
function FormFields({ dialog: d, state: s }: { dialog: EditorDialog; state: FormState }) {
  const t = useTheme();
  const f = s.form;
  if (!formHasFields(f)) return null;
  const labelStyle = { ...small(t), color: t.c.muted };
  return (
    <View accessibilityLabel="Dialog fields" style={{ gap: 8 }}>
      {f.checkboxes.map((b) => (
        <Check
          key={b.id}
          label={b.label || b.id}
          checked={checkboxTicked(d, s.edits, b)}
          disabled={!b.enabled || !s.canEdit}
          onChange={(v) => s.onEdit({ ...s.edits, checkboxes: { ...s.edits.checkboxes, [b.id]: v } })}
        >
          <Text style={[small(t), { color: t.c.text, marginLeft: 8, flexShrink: 1 }]}>{b.label || b.id}</Text>
        </Check>
      ))}
      {f.textFields.map((tf) => {
        const label = tf.label || `Text field ${tf.index + 1}`;
        return (
          <View key={`t${tf.index}`} style={{ gap: 4 }}>
            <Text style={labelStyle}>{label}</Text>
            <Input
              accessibilityLabel={label}
              autoCapitalize="none"
              autoCorrect={false}
              placeholder={tf.hint}
              editable={tf.enabled && !tf.readOnly && s.canEdit}
              value={textFieldValue(d, s.edits, tf)}
              onChangeText={(v) => s.onEdit({ ...s.edits, textFields: { ...s.edits.textFields, [tf.index]: v } })}
              style={{ ...font(t, "mono", 400, 14) }}
            />
          </View>
        );
      })}
      {f.combos.map((c) => {
        const label = c.label || `Picker ${c.index + 1}`;
        const value = comboValue(d, s.edits, c);
        const options = c.options && c.options.length > 0 ? (c.options.includes(value) ? c.options : [value, ...c.options]) : null;
        return (
          <View key={`c${c.index}`} style={{ gap: 4 }}>
            <Text style={labelStyle}>{label}</Text>
            {options ? (
              <Select
                label={label}
                value={value}
                options={options}
                disabled={!c.enabled || !s.canEdit}
                onChange={(v) => s.onEdit({ ...s.edits, combos: { ...s.edits.combos, [c.index]: v } })}
              />
            ) : (
              <Input accessibilityLabel={label} editable={false} value={value} style={{ ...font(t, "mono", 400, 14) }} />
            )}
          </View>
        );
      })}
    </View>
  );
}

/** Every transition so far, oldest first (ol.dialog-steps): the time, then the step, unnumbered. */
function Steps({ dialog: d, now }: { dialog: EditorDialog; now: number }) {
  const t = useTheme();
  if (d.steps.length === 0) return null;
  const s = { ...small(t), color: t.c.text };
  return (
    <View accessibilityRole="list" accessibilityLabel="What happened" style={{ marginTop: 2, gap: 2 }}>
      {d.steps.map((step, i) => (
        <View key={i} style={{ flexDirection: "row", gap: 12, minWidth: 0 }}>
          <Text style={{ ...font(t, "mono", 400, 12 * 0.92), lineHeight: s.lineHeight, color: t.c.dim }}>{new Date(step.at).toLocaleTimeString()}</Text>
          <Text style={[s, { flexShrink: 1 }]}>{stepText(d, i, now)}</Text>
        </View>
      ))}
    </View>
  );
}

/** "Editor dialog · Save Content" (div.dialog-heading); the call that met it is only in the accessibility hint. */
function Heading({ dialog: d }: { dialog: EditorDialog }) {
  const t = useTheme();
  return (
    <Text accessibilityHint={headingDetail(d) ?? undefined} style={baseFont(t)}>
      <Text style={labelFont(t)}>{dialogEyebrow(d)}</Text>
      <Text style={{ color: t.c.dim }}>{"  ·  "}</Text>
      <Text style={{ ...font(t, "sans", 700, 14), lineHeight: 14 * (t.base.lineHeight / t.base.size) }}>{dialogTitle(d)}</Text>
    </Text>
  );
}

/** The editor log lines under a native dialog's card (details.dialog-details), folded until opened. */
function NativeDetails({ dialog: d, maxHeight }: { dialog: EditorDialog; maxHeight: number }) {
  const t = useTheme();
  const [open, setOpen] = useState(false);
  const lines = nativeDetails(d);
  if (lines.length === 0) return null;
  return (
    <View style={{ gap: 6 }}>
      <Pressable accessibilityRole="button" accessibilityLabel={NATIVE_DETAILS_LABEL} accessibilityState={{ expanded: open }} onPress={() => setOpen(!open)} hitSlop={8}>
        <Text style={[small(t), { color: t.c.muted }]}>{`${open ? "▾" : "▸"} ${NATIVE_DETAILS_LABEL} (${lines.length})`}</Text>
      </Pressable>
      {open ? <Output maxHeight={maxHeight}>{lines.join("\n")}</Output> : null}
    </View>
  );
}

/**
 * One dialog: its title, message and buttons, which call met it, and one line
 * that says who decides right now. A press is sent to ue-mcp, which presses
 * that button in the editor.
 */
export function DialogCard({ dialog: d, now }: { dialog: EditorDialog; now: number }) {
  const t = useTheme();
  const { api } = useProjectNav();
  const vh = useWindowDimensions().height;
  const [sent, setSent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ticks, setTicks] = useState<Record<number, boolean>>({});
  const [edits, setEdits] = useState<FormEdits>(NO_FORM_EDITS);
  const rows = tickableItems(d);
  const form = dialogForm(d);
  const who = decider(d);
  const wait = readyIn(d, now);

  // A new phase can be answered again.
  useEffect(() => setSent(null), [who, d.held?.button]);

  const send = (label: string, answer: DialogAnswer) => {
    haptic.success();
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
  const actions = { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8, marginVertical: 6 } as const;
  const summary = nativeSummary(d);
  const after = nativeAfterLine(d);
  const edge = d.native ? { borderColor: d.native.kind === "gpu-crash" ? t.c.bad : t.c.warn } : null;
  return (
    <View accessibilityRole="none" accessibilityLabel={dialogHeading(d)} style={[approvalCard(t), edge]}>
      <Heading dialog={d} />
      {summary ? <Text style={{ ...baseFont(t), ...font(t, "sans", 600, t.base.size), color: t.c.text }}>{summary}</Text> : null}
      {formState ? (
        <>
          <FormBody dialog={d} state={formState} />
          <FormFields dialog={d} state={formState} />
        </>
      ) : <DialogBody dialog={d} ticks={tickState} maxHeight={vh * 0.24} />}
      {agentLine ? <Text style={[small(t), { color: t.c.accent }]}>{agentLine}</Text> : null}
      {after ? <Text style={[small(t), { color: t.c.muted }]}>{after}</Text> : null}
      <NativeDetails dialog={d} maxHeight={vh * 0.24} />
      {rows.length > 0 && itemListShown(d) ? (
        <View accessibilityLabel="Assets" style={{ gap: 4, maxHeight: vh * 0.2 }}>
          {rows.map((i) => (
            <Check key={i.index} label={i.label} checked={ticks[i.index] ?? i.checked} disabled={who !== "you" || busy} onChange={(v) => setTicks({ ...ticks, [i.index]: v })}>
              <Text style={[small(t), { color: t.c.muted }]}>
                {i.label} <Text style={{ ...font(t, "mono", 400, 12 * 0.92), color: t.c.dim }}>{i.cells.find((c) => c.startsWith("/"))}</Text>
              </Text>
            </Check>
          ))}
        </View>
      ) : null}
      {/* While a press is held, its row in the record counts it down instead. */}
      {d.held ? null : (
        <Text accessibilityRole="text" accessibilityLiveRegion="polite" style={{ ...baseFont(t), ...font(t, "sans", 600, t.base.size), lineHeight: t.base.lineHeight, color: who === "agent" ? t.c.accent : t.c.text }}>
          {statusLine(d, now)}
        </Text>
      )}
      {error ? <Banner kind="bad">{error}</Banner> : null}
      {d.held ? (
        <View style={actions}>
          <ContentButton kind="primary" title={`Press ${d.held.button} now`} disabled={busy} onPress={() => send(d.held!.button, { answer: "release" })} />
          {d.buttons.filter((b) => b !== d.held!.button).map((b) => (
            <ContentButton key={b} title={`${b} instead`} disabled={busy} onPress={() => press(b)} />
          ))}
        </View>
      ) : who === "you" ? (
        <View style={actions}>
          {d.buttons.map((b, i) => (
            <ContentButton key={b} kind={i === 0 ? "primary" : "default"} title={b} disabled={busy || wait > 0} onPress={() => press(b)} />
          ))}
          <ContentButton kind="ghost" title="Let the agent decide" disabled={busy || wait > 0} onPress={() => send("delegate", { answer: "delegate" })} />
        </View>
      ) : who === "agent" ? (
        <View style={actions}>
          <Text style={[small(t), { color: t.c.dim }]}>Answer it yourself:</Text>
          {d.buttons.map((b) => <ContentButton key={b} title={b} disabled={busy} onPress={() => press(b)} />)}
        </View>
      ) : answerableHere(d) ? (
        <View style={actions}>
          {d.buttons.map((b, i) => (
            <ContentButton key={b} kind={i === 0 ? "primary" : "default"} title={b} disabled={busy} onPress={() => press(b)} />
          ))}
        </View>
      ) : null}
      <Steps dialog={d} now={now} />
    </View>
  );
}

/** A dialog in the transcript: its heading and every transition, the last of which is how it ended. */
export function DialogLine({ dialog: d }: { dialog: EditorDialog }) {
  const t = useTheme();
  return (
    <View accessibilityRole="none" style={{ borderLeftWidth: 2, borderLeftColor: t.c.accentLine, paddingVertical: 4, paddingHorizontal: 10, marginVertical: 6 }}>
      <Heading dialog={d} />
      <Steps dialog={d} now={Date.now()} />
      {agentSetLine(d) ? <Text style={[small(t), { color: t.c.accent }]}>{agentSetLine(d)}</Text> : null}
    </View>
  );
}

/** The banner line while a dialog holds the editor: the same line the card says. */
export function DialogBannerLine({ dialog: d, now }: { dialog: EditorDialog; now: number }) {
  const t = useTheme();
  return (
    <Banner kind="warn" role="status">
      <Text style={{ ...baseFont(t), color: t.c.warnText }}>
        <Text style={font(t, "sans", 700, t.base.size)}>{dialogBannerLead(d)}</Text> {dialogTitle(d)}
        <Text style={{ color: t.c.dim }}>{` ${statusLine(d, now)}`}</Text>
      </Text>
    </Banner>
  );
}
