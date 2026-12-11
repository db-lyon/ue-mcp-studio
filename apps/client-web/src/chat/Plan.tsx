import { createContext, useContext, useEffect, useState } from "react";
import { cleanSteps, planProgress, type PlanStep, type SessionPlan, type ToolCallRecord } from "@ue-mcp-studio/shared";
import { api } from "../api";
import { SessionIdContext } from "./attachments";

/** A subagent started while a plan step was doing: shown under that step, opening its thread. */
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

/** The session's plan, for the propose_plan call that drew it (#21). */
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

const MARK: Record<PlanStep["state"], string> = { todo: "", doing: "", done: "✓", skipped: "–" };
const STATE_NAME: Record<PlanStep["state"], string> = { todo: "To do", doing: "In progress", done: "Done", skipped: "Skipped" };

/**
 * The plan as a checklist, in place of the propose_plan call. Proposed, its
 * steps are editable and Approve starts the work; asking for changes is a
 * message in the composer. Approved, it ticks off as the agent reports each
 * step. A proposal the agent replaced shows its steps, struck through.
 */
export function PlanCard({ call }: { call: ToolCallRecord }) {
  const { plan, agents, onOpen } = useContext(PlanContext);
  const current = plan && plan.callId === call.id ? plan : null;
  if (!current) {
    const steps = cleanSteps((call.input as { steps?: unknown } | null)?.steps);
    if (typeof steps === "string") return null;
    return (
      <div className="plan-card card superseded" role="group" aria-label="An earlier plan">
        <div className="approval-head"><strong>An earlier plan</strong><span className="dim small">replaced</span></div>
        <ol className="plan-steps">{steps.map((s, i) => <li key={i} className="plan-step"><span className="plan-text">{s}</span></li>)}</ol>
      </div>
    );
  }
  return current.status === "proposed" ? <ProposedPlan plan={current} /> : <ApprovedPlan plan={current} agents={agents} onOpen={onOpen} />;
}

function ProposedPlan({ plan }: { plan: SessionPlan }) {
  const sessionId = useContext(SessionIdContext);
  const [texts, setTexts] = useState(() => plan.steps.map((s) => s.text));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A new proposal from the agent replaces what was being edited.
  useEffect(() => setTexts(plan.steps.map((s) => s.text)), [plan.at]);
  const edited = texts.some((t, i) => t !== plan.steps[i]?.text) || texts.length !== plan.steps.length;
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
    <div className="plan-card card" role="group" aria-label="Proposed plan">
      <div className="approval-head">
        <strong>Proposed plan</strong>
        <span className="dim small">{plan.steps.length} step{plan.steps.length === 1 ? "" : "s"}</span>
      </div>
      <ol className="plan-steps editing">
        {texts.map((t, i) => (
          <li key={i} className="plan-step">
            <span className="plan-num" aria-hidden="true">{i + 1}.</span>
            <input className="plan-input" aria-label={`Step ${i + 1}`} value={t} disabled={busy} onChange={(e) => setTexts(texts.map((x, j) => (j === i ? e.target.value : x)))} />
            <button className="ghost icon-button small-button" aria-label={`Remove step ${i + 1}`} title="Remove this step" disabled={busy || texts.length === 1} onClick={() => setTexts(texts.filter((_, j) => j !== i))}>
              <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
            </button>
          </li>
        ))}
      </ol>
      <button className="ghost small-button plan-add" disabled={busy} onClick={() => setTexts([...texts, ""])}>Add a step</button>
      <p className="dim small plan-hint">Edit the steps here, or ask for changes in a message. Approving switches this session to Agent mode and the agent carries the plan out.</p>
      {error && <div className="banner bad small">{error}</div>}
      <div className="row form-actions">
        <span className="spacer" />
        {edited && <button className="ghost" disabled={busy} onClick={() => setTexts(plan.steps.map((s) => s.text))}>Undo edits</button>}
        <button className="primary" disabled={busy || !sessionId} onClick={approve}>{edited ? "Approve edited plan" : "Approve plan"}</button>
      </div>
    </div>
  );
}

function ApprovedPlan({ plan, agents, onOpen }: { plan: SessionPlan; agents: readonly PlanAgent[]; onOpen?: (id: string) => void }) {
  const { finished, total } = planProgress(plan);
  return (
    <div className="plan-card card" role="group" aria-label="Plan">
      <div className="approval-head">
        <strong>Plan</strong>
        <span className="dim small" role="status">{finished === total ? "Every step finished" : `${finished} of ${total} finished`}</span>
      </div>
      <ol className="plan-steps">
        {plan.steps.map((s, i) => (
          <li key={i} className={`plan-step ${s.state}`}>
            <span className={`plan-check ${s.state}`} role="img" aria-label={STATE_NAME[s.state]}>{MARK[s.state]}</span>
            <span className="plan-body">
              <span className="plan-text">{i + 1}. {s.text}</span>
              {agents.filter((a) => a.step === i).map((a) => (
                <button key={a.id} className="link-button small plan-agent" onClick={() => onOpen?.(a.id)} disabled={!onOpen} title="Open this subagent's thread">
                  Subagent: {a.label}{a.outcome === "pending" ? " (running)" : ""}
                </button>
              ))}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}
