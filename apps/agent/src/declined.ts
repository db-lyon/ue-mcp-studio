/**
 * A reply the provider declined: its safety filter stopped the request
 * (Anthropic's stop_reason "refusal", OpenAI's content_filter, Gemini's
 * SAFETY and the like). The same conversation sent again is declined the same
 * way, so "send continue" would be a dead end: the user's message that started
 * the reply is taken out of what the model sees, the transcript keeps it, and
 * the next message goes on from before it. One path for every provider; only
 * how each one says it declined differs.
 */
import type { MessageParam } from "./providers.js";
import type { TranscriptEntry } from "@ue-mcp-studio/shared";

/** How the durable harness marks a reply the provider declined, before its own words. */
export const DECLINED_MARK = "Declined by the provider";

/** Stop reasons that mean a provider's filter declined the request, as pi-ai records them raw. */
const DECLINED_STOP = /^(refusal|sensitive|content_filter|SAFETY|PROHIBITED_CONTENT|BLOCKLIST|SPII|IMAGE_SAFETY|IMAGE_PROHIBITED_CONTENT)$|\.content_filter$/i;

export const isDeclinedStop = (raw: string | undefined): boolean => !!raw && DECLINED_STOP.test(raw);

/**
 * Whether a failed reply's detail says the provider declined it: the harness's
 * mark, or the words pi-ai and pi-claude-code give a decline (from a harness
 * that predates the mark).
 */
export function isDeclined(detail: string | undefined): boolean {
  if (!detail) return false;
  return detail.startsWith(DECLINED_MARK)
    || /The model refused to complete the request|Provider stopped with: (sensitive|SAFETY|PROHIBITED_CONTENT|BLOCKLIST|SPII)|Provider finish_reason: content_filter/i.test(detail);
}

/** The provider's own reason, when it gave one beyond the generic words. */
export function declinedReason(detail: string | undefined): string | null {
  let d = (detail ?? "").trim();
  if (d.startsWith(DECLINED_MARK)) d = d.slice(DECLINED_MARK.length).replace(/^\s*\([^)]*\)\s*:?\s*/, "").trim();
  if (!d || /^(The model refused to complete the request|Provider stopped with: \w+|Provider finish_reason: content_filter|declined|the provider's content filter)\.?$/i.test(d)) return null;
  return d.replace(/\s+/g, " ").slice(0, 300);
}

/**
 * The transcript index of the user's message that started the declined reply:
 * the first main-thread message from the user in the current turn, and after
 * `since` (where the last decline was dealt with). Null when the user sent
 * nothing in it, as when a subagent's report woke the main agent.
 */
export function declinedFrom(transcript: TranscriptEntry[], turnStart: number | undefined, since: number | undefined): number | null {
  const from = Math.max(turnStart ?? 0, since ?? 0);
  for (let i = from; i < transcript.length; i++) {
    const e = transcript[i];
    if (e.kind === "user" && !e.parent) return i;
  }
  return null;
}

/**
 * Studio's own copy of the conversation cut back to before the declined
 * message (`text`, found from the end): the message and everything after it
 * go. Tool results and Studio's notes that rode in the same message stay, so
 * every tool call before it keeps its result. False when it is not there.
 */
export function dropDeclined(messages: MessageParam[], text: string): boolean {
  const wanted = text.trim();
  if (!wanted) return false;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role !== "user") continue;
    const blocks = (typeof m.content === "string" ? [{ type: "text", text: m.content }] : m.content) as Array<{ type: string; text?: string }>;
    if (!blocks.some((b) => b.type === "text" && (b.text ?? "").includes(wanted))) continue;
    const kept = blocks.filter((b) => b.type === "tool_result" || (b.type === "text" && (b.text ?? "").startsWith("[Studio] ") && !(b.text ?? "").includes(wanted)));
    messages.splice(i);
    if (kept.length) messages.push({ role: "user", content: kept } as MessageParam);
    return true;
  }
  return false;
}

/** What the model is told with the next message, so it knows a part of the conversation is gone and why. */
export const DECLINED_NOTE =
  "The model provider declined to answer the user's previous message, so that message and the reply to it were taken out of this conversation. Anything that reply changed in the project stays changed.";

/** The line the transcript keeps where the declined reply ended. */
export function declinedEntry(detail: string | undefined): string {
  const reason = declinedReason(detail);
  return `The model provider declined to answer${reason ? ` (${reason})` : ""}. Your message was taken out of the conversation the model sees and stays here.`;
}

/** Why the reply ended, and the way on, as the session shows it. `cut`: the message could be taken out. */
export function declinedMessage(detail: string | undefined, cut: boolean): string {
  const reason = declinedReason(detail);
  const what = `The model provider declined to answer${reason ? ` (${reason})` : ""}.`;
  const hint = "Providers decline, for example, requests to write out the model's own step-by-step reasoning; a summary of what it decided and why is fine.";
  if (cut) {
    return `${what} Sending the same conversation again would be declined the same way, so your message was taken out of what the model sees. Send a reworded request to go on. ${hint}`;
  }
  return `${what} Nothing you sent in this reply could be taken out, so something earlier in the conversation is what the provider declines. Use Compact now (or send /compact) to go on from a summary, edit an earlier message to go back to it, or start a new session.`;
}
