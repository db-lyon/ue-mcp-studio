/**
 * Plan mode (#21): the session reads only, as in Ask mode, while the agent
 * explores and proposes a numbered plan with propose_plan. The user edits the
 * steps, asks for changes in the chat, or approves; approving switches the
 * session to Agent mode and the agent carries the plan out, ticking each step
 * with update_plan. The checklist is the session's own record, so every
 * client draws the same ticks.
 */

export const PROPOSE_PLAN_TOOL = "propose_plan";
export const UPDATE_PLAN_TOOL = "update_plan";
export const PLAN_TOOL_NAMES: readonly string[] = [PROPOSE_PLAN_TOOL, UPDATE_PLAN_TOOL];

/** The most steps a plan holds, and the longest a step's text may be. */
export const PLAN_MAX_STEPS = 30;
export const PLAN_STEP_MAX = 300;

export type PlanStepState = "todo" | "doing" | "done" | "skipped";
export const PLAN_STEP_STATES: readonly PlanStepState[] = ["todo", "doing", "done", "skipped"];

export interface PlanStep {
  text: string;
  state: PlanStepState;
}

/**
 * The session's plan. proposed: waiting on the user; approved: being carried
 * out. `callId` is the propose_plan call that drew it, where the transcript
 * shows the checklist.
 */
export interface SessionPlan {
  steps: PlanStep[];
  status: "proposed" | "approved";
  callId: string;
  at: string;
}

/** The step being worked on: the first one doing, as an index, or null. */
export const currentStep = (plan: SessionPlan | null | undefined): number | null => {
  if (!plan || plan.status !== "approved") return null;
  const i = plan.steps.findIndex((s) => s.state === "doing");
  return i < 0 ? null : i;
};

/** Done and skipped steps out of all of them, for a one-line summary. */
export const planProgress = (plan: SessionPlan): { finished: number; total: number } => ({
  finished: plan.steps.filter((s) => s.state === "done" || s.state === "skipped").length,
  total: plan.steps.length,
});

/** Step texts as the user left them: trimmed, empty ones dropped, capped. An error string when none is left. */
export function cleanSteps(raw: unknown): string[] | string {
  if (!Array.isArray(raw)) return "steps must be an array of strings";
  const steps = raw.filter((x): x is string => typeof x === "string").map((x) => x.replace(/\s+/g, " ").trim().slice(0, PLAN_STEP_MAX)).filter(Boolean);
  if (steps.length === 0) return "a plan needs at least one step";
  if (steps.length > PLAN_MAX_STEPS) return `a plan holds at most ${PLAN_MAX_STEPS} steps`;
  return steps;
}

/** The message that starts the work once the user approves: the steps as approved, numbered. */
export const approvedPlanMessage = (steps: readonly string[]): string =>
  `I approve this plan. Carry it out:\n\n${steps.map((s, i) => `${i + 1}. ${s}`).join("\n")}`;
