/**
 * The main agent's tools that reach the user directly: ask_user puts a
 * multiple-choice question to them as a form card in the chat (the same
 * FormBroker cards ue-mcp's elicitations raise) and waits for the answer;
 * notify_user sends a notification through the Notifier's emit, so the
 * project's event switches, a muted session and "viewing this session" still
 * apply, and each device's own rules after that. Only the main agent has
 * them: a subagent reports to the agent that started it, which decides what
 * reaches the user. A subagent's call to one is refused.
 */
import {
  ASK_USER_MAX_OPTIONS, ASK_USER_MAX_QUESTIONS, ASK_USER_MIN_OPTIONS, ASK_USER_SINGLE_ID, ASK_USER_TOOL,
  askAnswers, askRemaining, askUserFields, type AskCard, type AskOption, type AskQuestion, type TranscriptEntry,
  PLAN_MAX_STEPS, PLAN_STEP_MAX, PROPOSE_PLAN_TOOL, UPDATE_PLAN_TOOL, cleanSteps, type PlanStepState, type SessionMode, type SessionPlan,
} from "@ue-mcp-studio/shared";
import type { ElicitParams, ElicitResult } from "./forms.js";

export const ASK_USER = ASK_USER_TOOL;
export const NOTIFY_USER = "notify_user";
export const USER_TOOL_NAMES: readonly string[] = [ASK_USER, NOTIFY_USER, PROPOSE_PLAN_TOOL, UPDATE_PLAN_TOOL];
export const isUserTool = (name: string): boolean => USER_TOOL_NAMES.includes(name);

/** The most notifications the agent sends in one turn of a session. */
export const NOTICES_PER_TURN = 3;
const MAX_TITLE = 60;
const MAX_TEXT = 160;
const MAX_OPTION = 80;
const MAX_DESCRIPTION = 200;

export const USER_TOOLS = [
  {
    name: ASK_USER,
    description: `Ask the user one question, or up to ${ASK_USER_MAX_QUESTIONS} on one card, each with ${ASK_USER_MIN_OPTIONS} to ${ASK_USER_MAX_OPTIONS} options. It shows as a card in the chat, on their computer and phone, where they answer with a tap. `
      + "Use it when a choice blocks your work and only the user can make it, such as which of several variants to keep or whether to overwrite an existing asset, or to put several open decisions to them at once. "
      + "Decide for yourself whatever you can find out or reasonably choose. "
      + "For one question give question and options; for several give questions instead, where each option may carry a description and a recommended flag and a question may allow several choices. "
      + "By default you wait for the answer; the user may answer only some questions, and the rest stay open on a card in the chat whose answers come later as a message from the user. "
      + "Set wait to false to leave the card in the chat and go on at once. The result says what they chose, their own words where allowed, which questions are left open, and the answers as data.",
    input_schema: {
      type: "object" as const,
      properties: {
        question: { type: "string", description: "One question, in one or two plain sentences (instead of questions)" },
        options: { type: "array", items: { type: "string" }, minItems: ASK_USER_MIN_OPTIONS, maxItems: ASK_USER_MAX_OPTIONS, description: `With question: ${ASK_USER_MIN_OPTIONS} to ${ASK_USER_MAX_OPTIONS} distinct answers, each a few words` },
        allow_other: { type: "boolean", description: "With question: let the user type an answer of their own instead of an option (default false)" },
        title: { type: "string", description: "With questions: a few words heading the card" },
        questions: {
          type: "array",
          maxItems: ASK_USER_MAX_QUESTIONS,
          description: `Several questions on one card (instead of question and options), up to ${ASK_USER_MAX_QUESTIONS}`,
          items: {
            type: "object",
            properties: {
              id: { type: "string", description: "A short key for the question, such as \"lighting\", used in the answers (default q1, q2, ...)" },
              question: { type: "string", description: "The question, in one or two plain sentences" },
              context: { type: "string", description: "One short line of background shown under the question" },
              options: {
                type: "array",
                minItems: ASK_USER_MIN_OPTIONS,
                maxItems: ASK_USER_MAX_OPTIONS,
                items: {
                  type: "object",
                  properties: {
                    label: { type: "string", description: "The answer, in a few words" },
                    description: { type: "string", description: "One short line on what choosing it means" },
                    recommended: { type: "boolean", description: "Your recommendation (at most one per single-choice question)" },
                  },
                  required: ["label"],
                },
              },
              multi: { type: "boolean", description: "The user may choose several options (default false)" },
              allow_other: { type: "boolean", description: "Let the user type an answer of their own (default false)" },
            },
            required: ["question", "options"],
          },
        },
        wait: { type: "boolean", description: "Wait for the answer (default true). false: leave the card in the chat and go on; the answers come later as a message from the user" },
      },
    },
  },
  {
    name: NOTIFY_USER,
    description: "Send the user a notification on their phone and computer. Their notification settings decide whether it shows, as they do for Studio's own. "
      + "Use it only for something they would want to be pulled back for while away: a long build, cook or shader compile finished, or a result needs their decision before you can go on. "
      + `They already get one when your turn ends, so never use it for progress or to say you are done. At most ${NOTICES_PER_TURN} per turn.`,
    input_schema: {
      type: "object" as const,
      properties: {
        title: { type: "string", description: "A few words naming what happened, such as \"Lighting build finished\"" },
        text: { type: "string", description: "One short sentence of detail" },
      },
      required: ["title", "text"],
    },
  },
  {
    name: PROPOSE_PLAN_TOOL,
    description: "Only in Plan mode: propose your plan as numbered steps for the user to approve. It shows as a checklist in the chat, where they edit the steps, ask for changes or approve. "
      + "Explore first, reading what you need; then propose and end your turn without making any change. Proposing again replaces the plan. "
      + "Once they approve, the session switches to Agent mode and you get the steps to carry out.",
    input_schema: {
      type: "object" as const,
      properties: {
        steps: { type: "array", items: { type: "string" }, minItems: 1, maxItems: PLAN_MAX_STEPS, description: `The steps in order, each one plain sentence of what you will do (at most ${PLAN_STEP_MAX} characters)` },
      },
      required: ["steps"],
    },
  },
  {
    name: UPDATE_PLAN_TOOL,
    description: "While carrying out an approved plan, tick its steps: mark a step doing as you start it and done when it is finished, or skipped when it turned out not to be needed. "
      + "The user watches the checklist tick off. Work started while a step is doing, subagents included, is shown under that step.",
    input_schema: {
      type: "object" as const,
      properties: {
        step: { type: "integer", minimum: 1, description: "The step's number, from 1" },
        state: { type: "string", enum: ["doing", "done", "skipped"], description: "What the step is now" },
      },
      required: ["step", "state"],
    },
  },
];

/** What a subagent's call to one of these tools is answered with. */
export const SUBAGENT_CANNOT_REACH_USER = "Only the main agent can ask the user a question or send them a notification. Put what you need from the user in your report.";

/** What the tools need of the session and its runner. */
export interface UserToolControl {
  /** Raise a form card for this call's session and wait for the answer; absent where no chat takes forms. */
  ask?(params: ElicitParams, signal: AbortSignal, card?: AskCard): Promise<ElicitResult>;
  /** Leave a card in this call's session's chat to be answered later; its answers reach the agent as a message. */
  askLater?(message: string, card: AskCard): void;
  /** Emit a notice for this call's session: the notice, or null when the settings held it back. Absent without a notifier. */
  notify?(title: string, text: string): unknown;
  /** Take one of this turn's notifications: false once NOTICES_PER_TURN were sent. */
  takeNotice(): boolean;
  /** The session's plan and mode, and a way to keep a changed plan (#21). Absent where a session has no plan. */
  plan?: { mode(): SessionMode; get(): SessionPlan | undefined; set(plan: SessionPlan): void; callId: string };
}

type Result = { text: string; isError: boolean };
const fail = (text: string): Result => ({ text, isError: true });
const one = (s: string): string => s.replace(/\s+/g, " ").trim();

/** Run one of the tools. `parent`: the agent call of the subagent that made the call, null for the main agent. */
export async function runUserTool(name: string, input: Record<string, unknown>, parent: string | null, c: UserToolControl, signal: AbortSignal): Promise<Result> {
  if (parent) return fail(SUBAGENT_CANNOT_REACH_USER);
  if (name === ASK_USER) return ask(input, c, signal);
  if (name === NOTIFY_USER) return notify(input, c);
  if (name === PROPOSE_PLAN_TOOL) return proposePlan(input, c);
  if (name === UPDATE_PLAN_TOOL) return updatePlan(input, c);
  return fail(`Unknown tool ${name}.`);
}

/** propose_plan: in Plan mode only, the steps become the session's proposed plan, replacing an earlier one. */
function proposePlan(input: Record<string, unknown>, c: UserToolControl): Result {
  if (!c.plan) return fail("Plans are not kept here.");
  if (c.plan.mode() !== "plan") return fail("propose_plan works only in Plan mode, which the user turns on in the composer. Carry the work out, or ask the user with ask_user.");
  const steps = cleanSteps(input.steps);
  if (typeof steps === "string") return fail(`Give the plan as steps: ${steps}.`);
  c.plan.set({ steps: steps.map((text) => ({ text, state: "todo" })), status: "proposed", callId: c.plan.callId, at: new Date().toISOString() });
  return { text: `The plan of ${steps.length} step${steps.length === 1 ? "" : "s"} is shown to the user. End your turn now: they approve it, edit it or ask for changes.`, isError: false };
}

/** update_plan: tick a step of the approved plan. */
function updatePlan(input: Record<string, unknown>, c: UserToolControl): Result {
  const plan = c.plan?.get();
  if (!c.plan || !plan || plan.status !== "approved") return fail("There is no approved plan to tick. update_plan is for carrying out a plan the user approved.");
  const n = typeof input.step === "number" ? Math.trunc(input.step) : Number.NaN;
  if (!(n >= 1 && n <= plan.steps.length)) return fail(`Give step as a number from 1 to ${plan.steps.length}.`);
  const state = input.state as PlanStepState;
  if (state !== "doing" && state !== "done" && state !== "skipped") return fail("Give state as doing, done or skipped.");
  // One step is doing at a time: starting a step finishes none, but leaves only it doing.
  const steps = plan.steps.map((s, i) => (i === n - 1 ? { ...s, state } : state === "doing" && s.state === "doing" ? { ...s, state: "todo" as const } : s));
  c.plan.set({ ...plan, steps });
  const left = steps.filter((s) => s.state === "todo" || s.state === "doing").length;
  return { text: left ? `Step ${n} is ${state}. ${left} step${left === 1 ? "" : "s"} left.` : `Step ${n} is ${state}. Every step is finished.`, isError: false };
}

/** The options a question's input gives: plain strings or { label, description, recommended }. A string when they are not valid. */
function optionsOf(raw: unknown, multi: boolean): AskOption[] | string {
  const list = Array.isArray(raw) ? raw : [];
  const options: AskOption[] = [];
  for (const o of list) {
    const label = one(typeof o === "string" ? o : o && typeof o === "object" && typeof (o as { label?: unknown }).label === "string" ? (o as { label: string }).label : "");
    if (!label || options.some((x) => x.label === label)) continue;
    const r = (o && typeof o === "object" ? o : {}) as { description?: unknown; recommended?: unknown };
    const description = typeof r.description === "string" ? one(r.description).slice(0, MAX_DESCRIPTION) : "";
    options.push({ label, ...(description ? { description } : {}), ...(r.recommended === true ? { recommended: true } : {}) });
  }
  if (options.length < ASK_USER_MIN_OPTIONS || options.length > ASK_USER_MAX_OPTIONS) return `Give each question ${ASK_USER_MIN_OPTIONS} to ${ASK_USER_MAX_OPTIONS} distinct options.`;
  if (options.some((o) => o.label.length > MAX_OPTION)) return `Keep each option under ${MAX_OPTION} characters; put the detail in its description or the question.`;
  if (!multi && options.filter((o) => o.recommended).length > 1) return "Recommend at most one option of a single-choice question.";
  return options;
}

/** The card an ask_user call describes, or what is wrong with it. */
export function cardOf(input: Record<string, unknown>): AskCard | string {
  const later = input.wait === false;
  if (Array.isArray(input.questions)) {
    if (input.questions.length === 0 || input.questions.length > ASK_USER_MAX_QUESTIONS) return `Give 1 to ${ASK_USER_MAX_QUESTIONS} questions.`;
    const questions: AskQuestion[] = [];
    for (const [i, raw] of input.questions.entries()) {
      const q = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
      const text = typeof q.question === "string" ? q.question.trim() : "";
      if (!text) return `Give question ${i + 1} as text.`;
      const id = typeof q.id === "string" && q.id.trim() ? q.id.trim() : `q${i + 1}`;
      if (!/^[A-Za-z0-9_-]{1,40}$/.test(id)) return `Give question ${i + 1} an id of letters, digits, _ or -, such as "lighting".`;
      if (questions.some((x) => x.id === id)) return `Two questions share the id "${id}".`;
      const multi = q.multi === true;
      const options = optionsOf(q.options, multi);
      if (typeof options === "string") return `Question ${i + 1}: ${options}`;
      const context = typeof q.context === "string" ? one(q.context).slice(0, MAX_DESCRIPTION) : "";
      questions.push({ id, question: text, ...(context ? { context } : {}), options, multi, other: q.allow_other === true });
    }
    const title = typeof input.title === "string" ? one(input.title).slice(0, MAX_TITLE) : "";
    return { ...(title ? { title } : {}), questions, later };
  }
  const question = typeof input.question === "string" ? input.question.trim() : "";
  if (!question) return "Give the question as text, or several as questions.";
  const options = optionsOf(input.options, false);
  if (typeof options === "string") return options;
  return { questions: [{ id: ASK_USER_SINGLE_ID, question, options, multi: false, other: input.allow_other === true }], later };
}

/** The card's text for a client that shows only the form's message. */
const messageOf = (card: AskCard): string => card.title ?? (card.questions.length === 1 ? card.questions[0].question : `${card.questions.length} questions`);

/**
 * What the agent reads of the user's answers to a card: a line per answer,
 * the questions left open, and the answers as data. `open`: where the open
 * questions wait, when any do.
 */
export function describeAnswers(card: AskCard, content: Record<string, unknown>, open: "card" | "none" = "card"): { text: string; answered: number; open: string[] } {
  const r = askAnswers(card, content);
  const lines: string[] = [];
  const data: Record<string, unknown> = {};
  for (const q of card.questions) {
    const a = r.answers[q.id];
    if (!a) continue;
    const parts = [a.chose.length ? a.chose.join(", ") : "", a.own ? `in their own words: ${a.own}` : ""].filter(Boolean);
    lines.push(`- ${q.id} (${q.question}): ${parts.join("; ")}`);
    data[q.id] = a.own ? { chose: q.multi ? a.chose : a.chose[0] ?? null, own: a.own } : q.multi ? a.chose : a.chose[0];
  }
  const out: string[] = [];
  if (lines.length) out.push(card.questions.length === 1 && !lines[0].includes("in their own words") ? `The user chose: ${r.answers[card.questions[0].id].chose.join(", ")}` : ["The user answered:", ...lines].join("\n"));
  if (r.open.length) {
    const which = r.open.map((id) => {
      const q = card.questions.find((x) => x.id === id)!;
      return `${id} (${q.question})`;
    }).join(", ");
    out.push(open === "card"
      ? `Left open: ${which}. They stay on a card in the chat, and their answers come as a message from the user when given. Go on without them where you can.`
      : `Left open: ${which}.`);
  }
  out.push(`Answers as data: ${JSON.stringify({ answers: data, open: r.open })}`);
  return { text: out.join("\n\n"), answered: Object.keys(r.answers).length, open: r.open };
}

async function ask(input: Record<string, unknown>, c: UserToolControl, signal: AbortSignal): Promise<Result> {
  const card = cardOf(input);
  if (typeof card === "string") return fail(card);
  if (card.later) {
    if (!c.askLater) return fail("This Studio cannot leave a question card here. Ask with wait left out, or ask in your reply.");
    c.askLater(messageOf(card), card);
    return { text: `The card is in the chat. Go on with your work; the user's answers come as a message from them when they answer.`, isError: false };
  }
  if (!c.ask) return fail("This Studio cannot put a question to the user here. Ask it in your reply instead.");
  const { fields, required } = askUserFields(card);
  const r = await c.ask({ message: messageOf(card), requestedSchema: { type: "object", properties: fields, required } }, signal, card);
  if (r.action !== "accept") {
    return r.action === "cancel"
      ? { text: "The question was withdrawn before the user answered: the turn was stopped.", isError: true }
      : { text: "The user declined to answer. Go on without it if you can, or ask in your reply.", isError: false };
  }
  const { open } = askAnswers(card, r.content);
  if (open.length === card.questions.length) return { text: "The user sent the card without an answer. Go on without it if you can, or ask in your reply.", isError: false };
  // The questions left open stay in the chat, for the user to answer when they can.
  const keep = open.length > 0 && !!c.askLater;
  if (keep) {
    const rest = askRemaining(card, open);
    c.askLater!(messageOf(rest), rest);
  }
  return { text: describeAnswers(card, r.content, keep ? "card" : "none").text, isError: false };
}

function notify(input: Record<string, unknown>, c: UserToolControl): Result {
  const title = typeof input.title === "string" ? one(input.title) : "";
  const text = typeof input.text === "string" ? one(input.text) : "";
  if (!title || !text) return fail("Give the notification a title and a text.");
  if (!c.notify) return fail("This Studio cannot send notifications here.");
  if (!c.takeNotice()) return fail(`You already sent ${NOTICES_PER_TURN} notifications this turn, the most one turn sends. The user gets one when your turn ends.`);
  const sent = c.notify(title.slice(0, MAX_TITLE), text.slice(0, MAX_TEXT));
  return sent
    ? { text: "Sent. Each of the user's devices shows it unless its own settings hold it back.", isError: false }
    : { text: "Not sent: the user's settings turn these notifications off for this session, or they have it open in front of them now.", isError: false };
}

/**
 * Notifications sent per turn, per session. A turn is keyed by its session
 * and the place of its last message from the user, so a new message starts a
 * new count.
 */
export class NoticeLimit {
  private readonly sent = new Map<string, { turn: number; count: number }>();

  take(sessionId: string, transcript: readonly TranscriptEntry[]): boolean {
    let turn = -1;
    for (let i = transcript.length - 1; i >= 0; i--) {
      const e = transcript[i]!;
      if (e.kind === "user" && !e.parent) {
        turn = i;
        break;
      }
    }
    const cur = this.sent.get(sessionId);
    const count = cur && cur.turn === turn ? cur.count : 0;
    if (count >= NOTICES_PER_TURN) return false;
    if (this.sent.size > 500) this.sent.clear();
    this.sent.set(sessionId, { turn, count: count + 1 });
    return true;
  }
}
