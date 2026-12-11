/**
 * Forms ue-mcp raises during a turn, such as approving a feedback report, and
 * the main agent's ask_user cards, put to the user as cards in the chat the
 * way an MCP client shows an elicitation form. Under /v1/ext/studio:
 *
 *   GET  /forms        the forms waiting for an answer
 *   POST /forms/:id    answer one: { action: accept, content } or { action: decline | cancel }
 *
 * Changes arrive on the event stream as studio.form.changed.
 *
 * Most forms hold a call until the user answers. An ask_user card the agent
 * left to be answered later holds nothing: it stays in the chat across turns
 * and daemon restarts (saved under the data folder) until the user answers
 * every question or dismisses it, and each answer goes to onLater.
 */
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import type { DaemonExtensionApi } from "ue-mcp/daemon";
import { askAnswers, askRemaining, askUserFields, guardMetaOf, type AskCard, type PendingForm } from "@ue-mcp-studio/shared";
import { writeFileAtomic } from "./atomic-write.js";

export interface ElicitParams {
  message: string;
  /** Context for a form shown as its own card, such as a guard's override (ue-mcp/guard). */
  _meta?: Record<string, unknown>;
  requestedSchema: { type: "object"; properties: Record<string, unknown>; required?: string[] };
}
export type ElicitResult = { action: "accept"; content: Record<string, unknown> } | { action: "decline" | "cancel" };

/** A later card's answer: the card as it was when answered, and what the user sent. */
export type LaterAnswer = (form: PendingForm, result: ElicitResult) => void;

export class FormBroker {
  private readonly waiting = new Map<string, { form: PendingForm; resolve: (r: ElicitResult) => void }>();
  /** Cards the agent left to be answered later, by id. */
  private readonly later = new Map<string, PendingForm>();
  /** Where an answer to a later card goes; set once the runner exists. */
  onLater: LaterAnswer | null = null;

  constructor(
    private readonly publish: (type: string, data: Record<string, unknown>) => void,
    private readonly now = () => new Date().toISOString(),
    private readonly file: string | null = null,
  ) {
    for (const f of this.load()) this.later.set(f.id, f);
  }

  /**
   * ue-mcp, or the agent's ask_user, asks the user something during one of
   * this session's calls; the call waits for the answer. An aborted `signal`
   * withdraws the form and answers cancel. `ask`: the ask_user card it draws.
   */
  ask(sessionId: string, call: string, params: ElicitParams, signal?: AbortSignal, ask?: AskCard): Promise<ElicitResult> {
    if (signal?.aborted) return Promise.resolve({ action: "cancel" });
    const id = crypto.randomUUID();
    const guard = guardMetaOf(params._meta);
    const form: PendingForm = {
      id, sessionId, call, at: this.now(),
      message: params.message,
      fields: params.requestedSchema.properties as PendingForm["fields"],
      required: params.requestedSchema.required ?? [],
      ...(guard ? { guard } : {}),
      ...(ask ? { ask } : {}),
    };
    return new Promise((resolve) => {
      const withdraw = () => {
        if (!this.waiting.delete(id)) return;
        resolve({ action: "cancel" });
        this.publish("form.changed", { sessionId });
      };
      signal?.addEventListener("abort", withdraw, { once: true });
      this.waiting.set(id, {
        form,
        resolve: (r) => {
          signal?.removeEventListener("abort", withdraw);
          resolve(r);
        },
      });
      this.publish("form.changed", { sessionId });
    });
  }

  /** Leave an ask_user card in the chat to be answered later; nothing waits on it. Returns its id. */
  askLater(sessionId: string, call: string, message: string, card: AskCard): string {
    const ask: AskCard = { ...card, later: true };
    const { fields, required } = askUserFields(ask);
    const form: PendingForm = { id: crypto.randomUUID(), sessionId, call, at: this.now(), message, fields, required, ask };
    this.later.set(form.id, form);
    this.save();
    this.publish("form.changed", { sessionId });
    return form.id;
  }

  list(sessionId?: string): PendingForm[] {
    return [...[...this.waiting.values()].map((w) => w.form), ...this.later.values()].filter((f) => !sessionId || f.sessionId === sessionId);
  }

  /** The user's answer. Returns an error when the form is gone or the answer is not one. */
  answer(id: string, body: unknown): string | null {
    const later = this.later.get(id);
    if (later) return this.answerLater(later, body);
    const w = this.waiting.get(id);
    if (!w) return "that form is no longer waiting";
    const result = this.parse(w.form, body);
    if (typeof result === "string") return result;
    this.waiting.delete(id);
    w.resolve(result);
    this.publish("form.changed", { sessionId: w.form.sessionId });
    return null;
  }

  /**
   * A later card's answer goes to onLater. The questions it leaves open stay
   * on the card; it goes once every question is answered, or the user
   * dismisses it.
   */
  private answerLater(form: PendingForm, body: unknown): string | null {
    const result = this.parse(form, body);
    if (typeof result === "string") return result;
    if (result.action !== "accept") {
      this.later.delete(form.id);
    } else {
      const { answers, open } = askAnswers(form.ask!, result.content);
      if (Object.keys(answers).length === 0) return "answer at least one question, or dismiss the card";
      if (open.length) {
        const rest = askRemaining(form.ask!, open);
        this.later.set(form.id, { ...form, ask: rest, ...askUserFields(rest) });
      } else this.later.delete(form.id);
    }
    this.save();
    this.publish("form.changed", { sessionId: form.sessionId });
    this.onLater?.(form, result);
    return null;
  }

  private parse(form: PendingForm, body: unknown): ElicitResult | string {
    const b = (body ?? {}) as { action?: unknown; content?: unknown };
    if (b.action === "decline" || b.action === "cancel") return { action: b.action };
    if (b.action === "accept" && b.content && typeof b.content === "object" && !Array.isArray(b.content)) {
      const content = b.content as Record<string, unknown>;
      const missing = form.required.filter((k) => content[k] === undefined || content[k] === "");
      if (missing.length) return `fill in ${missing.join(", ")}`;
      return { action: "accept", content };
    }
    return "body must be { action: accept, content } or { action: decline | cancel }";
  }

  /** A stopped session's forms are cancelled, so their calls return. Cards left for later stay. */
  cancelSession(sessionId: string): void {
    for (const [id, w] of this.waiting) {
      if (w.form.sessionId !== sessionId) continue;
      this.waiting.delete(id);
      w.resolve({ action: "cancel" });
    }
    this.publish("form.changed", { sessionId });
  }

  /** A deleted session's forms go, the cards left for later too. */
  dropSession(sessionId: string): void {
    let dropped = false;
    for (const [id, f] of this.later) {
      if (f.sessionId !== sessionId) continue;
      this.later.delete(id);
      dropped = true;
    }
    if (dropped) this.save();
    this.cancelSession(sessionId);
  }

  private load(): PendingForm[] {
    if (!this.file) return [];
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, "utf8")) as unknown;
      return Array.isArray(raw) ? raw.filter((f): f is PendingForm => !!f && typeof f === "object" && typeof (f as PendingForm).id === "string" && !!(f as PendingForm).ask) : [];
    } catch {
      return [];
    }
  }

  private save(): void {
    if (!this.file) return;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      writeFileAtomic(this.file, JSON.stringify([...this.later.values()]));
    } catch {
      // The cards stay in memory; they are lost only if the daemon restarts before the next save.
    }
  }
}

export function registerForms(api: DaemonExtensionApi): FormBroker {
  const broker = new FormBroker((type, data) => api.events.publish(type, data), undefined, path.join(api.dataDir, "later-forms.json"));
  api.route("GET", "/forms", (req) => ({ body: { forms: broker.list(req.query?.session as string | undefined) } }));
  api.route("POST", "/forms/:id", (req) => {
    const error = broker.answer(req.params.id, req.body);
    return error ? { status: 409, body: { error } } : { status: 204 };
  });
  return broker;
}
