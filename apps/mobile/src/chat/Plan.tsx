/**
 * Plan mode's checklist (#21), as on the web (client-web chat/Plan.tsx): the
 * proposed plan with editable steps and Approve, then the approved plan
 * ticking off with the subagents each step started under it.
 */
import { createContext, useContext, useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { cleanSteps, planProgress, type PlanStep, type SessionPlan, type ToolCallRecord } from "@ue-mcp-studio/shared";
import { baseFont, Card, ContentButton, font, Input, useTheme, type Theme } from "../ui";
import { useProjectNav } from "../nav";
import { SessionIdContext } from "./attachments";

export interface PlanAgent {
  id: string;
  step: number;
  label: string;
  outcome: ToolCallRecord["outcome"];
}

export interface PlanView {
  plan: SessionPlan | null;
  agents: readonly PlanAgent[];
  onOpen?: (agentId: string) => void;
}

export const PlanContext = createContext<PlanView>({ plan: null, agents: [] });

/** The subagents each step started, from the transcript's agent calls. */
export function planAgents(transcript: readonly unknown[]): PlanAgent[] {
  const out: PlanAgent[] = [];
  for (const raw of transcript) {
    const e = raw as { kind?: string; parent?: string; call?: ToolCallRecord };
    if (e.kind !== "tool" || e.parent || !e.call || e.call.name !== "agent" || e.call.planStep === undefined) continue;
    const input = (e.call.input ?? {}) as { description?: unknown };
    out.push({ id: e.call.id, step: e.call.planStep, label: typeof input.description === "string" && input.description.trim() ? input.description.trim() : "Subagent", outcome: e.call.outcome });
  }
  return out;
}

const STATE_NAME: Record<PlanStep["state"], string> = { todo: "To do", doing: "In progress", done: "Done", skipped: "Skipped" };
const bold = (t: Theme) => ({ ...baseFont(t), ...font(t, "sans", 700, t.base.size), lineHeight: t.base.lineHeight });
const small = (t: Theme, color: string) => ({ ...baseFont(t), fontSize: 12, lineHeight: 17, color });

export function PlanCard({ call }: { call: ToolCallRecord }) {
  const t = useTheme();
  const { plan, agents, onOpen } = useContext(PlanContext);
  const current = plan && plan.callId === call.id ? plan : null;
  if (!current) {
    const steps = cleanSteps((call.input as { steps?: unknown } | null)?.steps);
    if (typeof steps === "string") return null;
    return (
      <Card style={{ borderLeftWidth: 3, borderLeftColor: t.c.lineStrong, marginVertical: 4, opacity: 0.75, gap: 6 }}>
        <Text style={bold(t)}>An earlier plan</Text>
        {steps.map((s, i) => <Text key={i} style={{ ...baseFont(t), color: t.c.muted, textDecorationLine: "line-through" }}>{i + 1}. {s}</Text>)}
      </Card>
    );
  }
  return current.status === "proposed" ? <ProposedPlan plan={current} /> : <ApprovedPlan plan={current} agents={agents} onOpen={onOpen} />;
}

function ProposedPlan({ plan }: { plan: SessionPlan }) {
  const t = useTheme();
  const { api } = useProjectNav();
  const sessionId = useContext(SessionIdContext);
  const [texts, setTexts] = useState(() => plan.steps.map((s) => s.text));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setTexts(plan.steps.map((s) => s.text)), [plan.at]);
  const edited = texts.some((x, i) => x !== plan.steps[i]?.text) || texts.length !== plan.steps.length;
  const approve = () => {
    if (!sessionId) return;
    const steps = cleanSteps(texts);
    if (typeof steps === "string") return setError(`The plan ${steps}.`);
    setBusy(true);
    setError(null);
    api.approvePlan(sessionId, steps).catch((e: Error) => {
      setBusy(false);
      setError(e.message);
    });
  };
  return (
    <Card style={{ borderLeftWidth: 3, borderLeftColor: t.c.accent, marginVertical: 4, gap: 8 }}>
      <View accessibilityLabel="Proposed plan" style={{ flexDirection: "row", alignItems: "baseline", gap: 10 }}>
        <Text style={bold(t)}>Proposed plan</Text>
        <Text style={small(t, t.c.dim)}>{plan.steps.length} step{plan.steps.length === 1 ? "" : "s"}</Text>
      </View>
      {texts.map((x, i) => (
        <View key={i} style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Text style={{ ...baseFont(t), color: t.c.muted, minWidth: 22, textAlign: "right" }}>{i + 1}.</Text>
          <Input value={x} editable={!busy} accessibilityLabel={`Step ${i + 1}`} onChangeText={(v) => setTexts(texts.map((y, j) => (j === i ? v : y)))} style={{ flex: 1 }} />
          <ContentButton kind="ghost" small title="Remove" label={`Remove step ${i + 1}`} disabled={busy || texts.length === 1} onPress={() => setTexts(texts.filter((_, j) => j !== i))} />
        </View>
      ))}
      <ContentButton kind="ghost" small title="Add a step" disabled={busy} onPress={() => setTexts([...texts, ""])} style={{ alignSelf: "flex-start" }} />
      <Text style={small(t, t.c.dim)}>Edit the steps here, or ask for changes in a message. Approving switches this session to Agent mode and the agent carries the plan out.</Text>
      {error ? <Text style={small(t, t.c.badText)}>{error}</Text> : null}
      <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8, flexWrap: "wrap" }}>
        {edited ? <ContentButton kind="ghost" title="Undo edits" disabled={busy} onPress={() => setTexts(plan.steps.map((s) => s.text))} /> : null}
        <ContentButton kind="primary" title={edited ? "Approve edited plan" : "Approve plan"} disabled={busy || !sessionId} onPress={approve} />
      </View>
    </Card>
  );
}

function ApprovedPlan({ plan, agents, onOpen }: { plan: SessionPlan; agents: readonly PlanAgent[]; onOpen?: (id: string) => void }) {
  const t = useTheme();
  const { finished, total } = planProgress(plan);
  return (
    <Card style={{ borderLeftWidth: 3, borderLeftColor: t.c.accent, marginVertical: 4, gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "baseline", gap: 10 }}>
        <Text style={bold(t)}>Plan</Text>
        <Text accessibilityLiveRegion="polite" style={small(t, t.c.dim)}>{finished === total ? "Every step finished" : `${finished} of ${total} finished`}</Text>
      </View>
      {plan.steps.map((s, i) => (
        <View key={i} style={{ flexDirection: "row", alignItems: "flex-start", gap: 8 }}>
          <View
            accessibilityLabel={STATE_NAME[s.state]}
            style={{
              width: 18, height: 18, marginTop: 2, borderRadius: 4, borderWidth: 1, alignItems: "center", justifyContent: "center",
              borderColor: s.state === "done" ? t.c.ok : s.state === "doing" ? t.c.accent : t.c.lineStrong,
              backgroundColor: s.state === "done" ? t.c.ok : "transparent",
            }}
          >
            {s.state === "done" ? <Text style={{ ...font(t, "sans", 700, 12, 1), color: t.c.bg }}>{"✓"}</Text> : null}
            {s.state === "doing" ? <View style={{ width: 8, height: 8, borderRadius: 2, backgroundColor: t.c.accent }} /> : null}
            {s.state === "skipped" ? <Text style={small(t, t.c.muted)}>{"–"}</Text> : null}
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={{ ...baseFont(t), color: s.state === "done" || s.state === "skipped" ? t.c.muted : t.c.text, fontWeight: s.state === "doing" ? "600" : "400", textDecorationLine: s.state === "skipped" ? "line-through" : "none" }}>{i + 1}. {s.text}</Text>
            {agents.filter((a) => a.step === i).map((a) => (
              <Pressable key={a.id} accessibilityRole="link" accessibilityHint="Opens this subagent's thread" disabled={!onOpen} onPress={() => onOpen?.(a.id)} hitSlop={8}>
                <Text style={{ ...small(t, t.c.accent), textDecorationLine: "underline" }}>Subagent: {a.label}{a.outcome === "pending" ? " (running)" : ""}</Text>
              </Pressable>
            ))}
          </View>
        </View>
      ))}
    </Card>
  );
}
