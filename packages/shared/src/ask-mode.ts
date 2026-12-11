/**
 * Ask mode (#20): a session that only reads. The agent's calls that would
 * change the project, the editor or the computer are refused at the tool
 * layer, and ue-mcp enforces it again on every editor call (read-only access,
 * ue-mcp#1484). Agent mode is what a session starts in.
 */

/** How a session acts: agent changes things, ask only reads, plan reads and proposes a plan to approve (#21). */
export type SessionMode = "agent" | "ask" | "plan";

export const SESSION_MODES: readonly SessionMode[] = ["agent", "plan", "ask"];

export const SESSION_MODE_NAME: Record<SessionMode, string> = { agent: "Agent", ask: "Ask", plan: "Plan" };

export const SESSION_MODE_HELP: Record<SessionMode, string> = {
  agent: "The agent can change the project, the editor and files, asking first where Approvals say to.",
  ask: "The agent only reads: changes to the project, the editor and files are refused.",
  plan: "The agent reads and proposes a numbered plan. Approving it switches to Agent and the agent carries it out.",
};

/** The mode after this one, for a single button that steps through them. */
export const nextMode = (mode: SessionMode): SessionMode => SESSION_MODES[(SESSION_MODES.indexOf(mode) + 1) % SESSION_MODES.length];

/** Whether a mode only reads: Ask, and Plan until its plan is approved. */
export const readsOnly = (mode: SessionMode | undefined): boolean => mode === "ask" || mode === "plan";

/** How a call refused in Ask mode begins, so a client can offer the switch to Agent beside it. */
export const ASK_REFUSAL_PREFIX = "Ask mode refused this call";
/** The same in Plan mode, where the way on is approving the plan. */
export const PLAN_REFUSAL_PREFIX = "Plan mode refused this call";

/** Whether a call's result is an Ask mode refusal. */
export const isAskRefusal = (result: string | undefined): boolean => !!result && result.startsWith(ASK_REFUSAL_PREFIX);
/** Whether a call's result is a Plan mode refusal. */
export const isPlanRefusal = (result: string | undefined): boolean => !!result && result.startsWith(PLAN_REFUSAL_PREFIX);

/** The refusal the model is given, with why, worded so it answers instead of retrying. */
export const askRefusal = (why: string): string =>
  `${ASK_REFUSAL_PREFIX}: it ${why}. This session is in Ask mode, which only reads. Answer from what you can read, `
  + "and say what you would change; the user switches to Agent mode to let you make changes.";

/** Plan mode's refusal: put the change in the plan instead. */
export const planRefusal = (why: string): string =>
  `${PLAN_REFUSAL_PREFIX}: it ${why}. This session is in Plan mode, which only reads until the user approves a plan. `
  + "Put this change in the plan you propose with propose_plan; once the user approves it you can make it.";

/** What the agent is told when the mode changes, as a note before its next message. */
export const modeNote = (mode: SessionMode): string =>
  mode === "ask"
    ? "The user switched this session to Ask mode: only read. Calls that change the project, the editor or files are refused."
    : mode === "plan"
      ? "The user switched this session to Plan mode: only read while you explore, then propose a numbered plan with propose_plan and end your turn. "
        + "Calls that change the project, the editor or files are refused until the user approves the plan."
      : "The user switched this session to Agent mode: you can make changes again, asking first where the approval settings say to.";
