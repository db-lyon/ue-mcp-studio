/**
 * Approving a proposed plan (#21): the steps as the user left them become the
 * approved plan, the session leaves Plan mode for Agent mode, and the agent is
 * told to tick the steps. The caller saves the session and sends the message.
 */
import { approvedPlanMessage, cleanSteps } from "@ue-mcp-studio/shared";
import type { StoredSession } from "./sessions.js";

export const NO_PROPOSED_PLAN = "This session has no plan waiting for approval.";

/** Approve the session's proposed plan, with `raw` steps when the user edited them. The message to send, or why not. */
export function approvePlan(s: StoredSession, raw: unknown): { message: string } | { error: string; conflict?: boolean } {
  if (!s.plan || s.plan.status !== "proposed") return { error: NO_PROPOSED_PLAN, conflict: true };
  const steps = cleanSteps(raw === undefined ? s.plan.steps.map((x) => x.text) : raw);
  if (typeof steps === "string") return { error: steps };
  s.plan = { ...s.plan, steps: steps.map((text) => ({ text, state: "todo" as const })), status: "approved", at: new Date().toISOString() };
  s.mode = undefined;
  s.notes.push("The user approved your plan and switched this session to Agent mode. Carry the steps out in order, "
    + "marking each one doing with update_plan as you start it and done when it is finished.");
  return { message: approvedPlanMessage(steps) };
}
