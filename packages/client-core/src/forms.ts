/** A form ue-mcp raised (an elicitation, or /flow's inputs): what each field starts at and what Submit sends. */
import type { AskCard, FormField } from "@ue-mcp-studio/shared";

/** The words of the agent's ask_user card, the same on every client. */
export const ASK_COPY = {
  heading: "The agent asks",
  /** Under the heading of a card the agent did not wait on. */
  later: "Answer when you can; the agent goes on meanwhile.",
  recommended: "Recommended",
  multi: "Choose any",
  own: "Something else",
  decline: "Decline",
  dismiss: "Dismiss",
} as const;

/** The card's heading. */
export const askHeading = (card: AskCard): string => card.title ?? ASK_COPY.heading;

/** The label of an answer in the user's own words, for a screen reader. */
export const askOwnLabel = (card: AskCard, question: string): string => (card.questions.length === 1 ? "Your own answer" : `Your own answer to ${question}`);

/** The send button: how many of the card's questions it answers, when that is not all of them. */
export const askSendLabel = (answered: number, total: number): string => (total > 1 && answered > 0 && answered < total ? `Send ${answered} of ${total}` : "Send");

/** Each field's starting value: its default, else off, the first choice, or empty. */
export const formInitial = (fields: Record<string, FormField>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(fields).map(([k, f]) => [k, f.default ?? (f.type === "boolean" ? false : f.type === "string" && f.enum ? f.enum[0] : "")]));

/** What a form sends: the filled-in values, numbers as numbers, blanks left out. */
export function formContent(fields: Record<string, FormField>, values: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(values).filter(([, v]) => v !== "").map(([k, v]) => {
    const f = fields[k];
    return [k, f && (f.type === "number" || f.type === "integer") ? Number(v) : v];
  }));
}
