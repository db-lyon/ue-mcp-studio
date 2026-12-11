/**
 * Ask mode (#20): a session that only reads. The agent's calls that would
 * change the project, the editor or the computer are refused at the tool
 * layer, and ue-mcp enforces it again on every editor call (read-only access,
 * ue-mcp#1484). Agent mode is what a session starts in.
 */

/** How a session acts: agent changes things, ask only reads. */
export type SessionMode = "agent" | "ask";

export const SESSION_MODES: readonly SessionMode[] = ["agent", "ask"];

export const SESSION_MODE_NAME: Record<SessionMode, string> = { agent: "Agent", ask: "Ask" };

export const SESSION_MODE_HELP: Record<SessionMode, string> = {
  agent: "The agent can change the project, the editor and files, asking first where Approvals say to.",
  ask: "The agent only reads: changes to the project, the editor and files are refused.",
};

/** How a call refused in Ask mode begins, so a client can offer the switch to Agent beside it. */
export const ASK_REFUSAL_PREFIX = "Ask mode refused this call";

/** Whether a call's result is an Ask mode refusal. */
export const isAskRefusal = (result: string | undefined): boolean => !!result && result.startsWith(ASK_REFUSAL_PREFIX);

/** The refusal the model is given, with why, worded so it answers instead of retrying. */
export const askRefusal = (why: string): string =>
  `${ASK_REFUSAL_PREFIX}: it ${why}. This session is in Ask mode, which only reads. Answer from what you can read, `
  + "and say what you would change; the user switches to Agent mode to let you make changes.";

/** What the agent is told when the mode changes, as a note before its next message. */
export const modeNote = (mode: SessionMode): string =>
  mode === "ask"
    ? "The user switched this session to Ask mode: only read. Calls that change the project, the editor or files are refused."
    : "The user switched this session to Agent mode: you can make changes again, asking first where the approval settings say to.";
