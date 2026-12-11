/**
 * The main agent's ask_user card: one or several questions, each with two to
 * six options (a label, an optional description, and optionally marked as the
 * agent's recommendation), single or multiple choice, and optionally an
 * answer in the user's own words. The agent builds it with askUserFields and
 * askUserCard; a client that knows the shape (askUserForm) draws each
 * question with its options, and any other client shows the fields as an
 * ordinary form.
 *
 * The answer's content holds each answered question under its id (a label for
 * single choice, a list of labels for multiple choice) and an answer in the
 * user's own words under `<id>.other`. A question left out is left open: the
 * user may answer some questions now and the rest later.
 */
import type { FormField } from "./index.js";

/** The tool's name, which is also the form's `call`. */
export const ASK_USER_TOOL = "ask_user";
export const ASK_USER_MIN_OPTIONS = 2;
export const ASK_USER_MAX_OPTIONS = 6;
/** The most questions one card holds. */
export const ASK_USER_MAX_QUESTIONS = 8;
/** The id of the one question the shorthand form (`question` and `options`) asks. */
export const ASK_USER_SINGLE_ID = "answer";

export interface AskOption {
  label: string;
  /** A line under the label saying what choosing it means. */
  description?: string;
  /** The agent recommends this option. */
  recommended?: boolean;
}

export interface AskQuestion {
  /** Its key in the answer's content. */
  id: string;
  question: string;
  /** A short line of background under the question. */
  context?: string;
  options: AskOption[];
  /** The user may choose several options. */
  multi: boolean;
  /** The user may answer in their own words. */
  other: boolean;
}

export interface AskCard {
  /** A heading for a card of several questions. */
  title?: string;
  questions: AskQuestion[];
  /**
   * The agent went on without waiting: the card stays in the chat until the
   * user answers or dismisses it, and the answers reach the agent as a message.
   */
  later: boolean;
}

/** The content key of a question's answer in the user's own words. */
export const askOtherKey = (id: string): string => `${id}.other`;

/** The form's fields for a card: each question a field, so a client that does not know the card still shows a form. Nothing is required. */
export function askUserFields(card: AskCard): { fields: Record<string, FormField>; required: string[] } {
  const fields: Record<string, FormField> = {};
  for (const q of card.questions) {
    const description = [q.context, q.multi ? `Choose any of: ${q.options.map((o) => o.label).join(", ")}` : ""].filter(Boolean).join(" ") || undefined;
    fields[q.id] = q.multi
      ? { type: "string", title: q.question, ...(description ? { description } : {}) }
      : { type: "string", title: q.question, enum: q.options.map((o) => o.label), ...(description ? { description } : {}) };
    if (q.other) fields[askOtherKey(q.id)] = { type: "string", title: "Something else", description: "Your own answer, sent instead of the choice" };
  }
  return { fields, required: [] };
}

/** An ask_user form's card; null for any other form. */
export function askUserForm(form: { call: string; ask?: AskCard }): AskCard | null {
  if (form.call !== ASK_USER_TOOL || !form.ask || !Array.isArray(form.ask.questions) || form.ask.questions.length === 0) return null;
  return form.ask;
}

/** One question's answer: the options chosen, or the user's own words. */
export interface AskAnswer {
  chose: string[];
  own?: string;
}

/**
 * The answers in a card's content, by question id, keeping only options the
 * question has (one for single choice), and the ids of the questions left open.
 */
export function askAnswers(card: AskCard, content: Record<string, unknown>): { answers: Record<string, AskAnswer>; open: string[] } {
  const answers: Record<string, AskAnswer> = {};
  const open: string[] = [];
  for (const q of card.questions) {
    const labels = new Set(q.options.map((o) => o.label));
    const raw = content[q.id];
    const picked = (Array.isArray(raw) ? raw : typeof raw === "string" && raw ? [raw] : []).filter((v): v is string => typeof v === "string" && labels.has(v));
    const chose = q.multi ? [...new Set(picked)] : picked.slice(0, 1);
    const ownRaw = q.other ? content[askOtherKey(q.id)] : undefined;
    const own = typeof ownRaw === "string" ? ownRaw.trim() : "";
    if (!chose.length && !own) {
      open.push(q.id);
      continue;
    }
    answers[q.id] = own ? { chose, own } : { chose };
  }
  return { answers, open };
}

/** The card with only the questions still open. */
export function askRemaining(card: AskCard, open: string[]): AskCard {
  return { ...card, questions: card.questions.filter((q) => open.includes(q.id)) };
}

/**
 * What the user has picked on a card before sending it, by question id: a
 * client's draft. Pressing an option chooses it (single choice) or toggles it
 * (multiple choice).
 */
export type AskDraft = Record<string, { chose: string[]; own: string }>;

/** The draft after the user presses `label` on question `id`. */
export function askToggle(card: AskCard, draft: AskDraft, id: string, label: string): AskDraft {
  const q = card.questions.find((x) => x.id === id);
  if (!q) return draft;
  const cur = draft[id] ?? { chose: [], own: "" };
  const has = cur.chose.includes(label);
  const chose = q.multi ? (has ? cur.chose.filter((l) => l !== label) : [...cur.chose, label]) : has ? [] : [label];
  return { ...draft, [id]: { ...cur, chose } };
}

/** The draft with the user's own words for question `id`. */
export function askOwn(draft: AskDraft, id: string, own: string): AskDraft {
  return { ...draft, [id]: { chose: draft[id]?.chose ?? [], own } };
}

/** The content a draft sends, and how many questions it answers. */
export function askContent(card: AskCard, draft: AskDraft): { content: Record<string, unknown>; answered: number } {
  const content: Record<string, unknown> = {};
  let answered = 0;
  for (const q of card.questions) {
    const d = draft[q.id];
    if (!d) continue;
    const own = d.own.trim();
    if (d.chose.length) content[q.id] = q.multi ? d.chose : d.chose[0];
    if (q.other && own) content[askOtherKey(q.id)] = own;
    if (d.chose.length || (q.other && own)) answered++;
  }
  return { content, answered };
}

/**
 * Whether pressing an option answers the card at once: a single question of
 * single choice, raised while the agent waits. Its own words, where allowed,
 * still go with Send.
 */
export const askAnswersOnPress = (card: AskCard): boolean => card.questions.length === 1 && !card.questions[0].multi && !card.later;
