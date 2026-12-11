/**
 * Each session's own model (#553). A session runs on the model the composer's
 * picker set for it; with none it runs on the Settings default, and takes that
 * default as its own when its first turn starts, so a later change to the
 * default (or to another session's model) leaves it where it was.
 */
import { KEY_PROVIDER_IDS, isVendorId, type SessionModel } from "@ue-mcp-studio/shared";

/** A session's model: its own, else the default. */
export function sessionModelOf(s: { choice?: SessionModel | null }, fallback: () => SessionModel): SessionModel {
  return s.choice ?? fallback();
}

/** Give a session with no model of its own the default; true when it changed. */
export function pinSessionModel(s: { choice?: SessionModel | null }, fallback: () => SessionModel): boolean {
  if (s.choice) return false;
  const d = fallback();
  s.choice = { provider: d.provider, model: d.model };
  return true;
}

/**
 * The body of PUT /sessions/:id/model: { provider, model } sets the session's
 * model; null (or { provider: null }) goes back to the default.
 */
export function parseSessionModel(body: unknown): { ok: true; choice: SessionModel | null } | { ok: false; error: string } {
  const b = body as { provider?: unknown; model?: unknown } | null | undefined;
  if (b === null || (b && typeof b === "object" && b.provider === null)) return { ok: true, choice: null };
  if (!b || typeof b !== "object" || !isVendorId(b.provider)) return { ok: false, error: `provider must be one of ${KEY_PROVIDER_IDS.join(", ")} or endpoint:<id>` };
  if (typeof b.model !== "string" || !b.model.trim()) return { ok: false, error: "model must be a non-empty string" };
  return { ok: true, choice: { provider: b.provider, model: b.model.trim() } };
}

/** The model a session's subagents run on: the worker model when it is of the session's vendor, else the session's own. */
export function workerModelOf(main: SessionModel, worker: { provider: string; model: string } | null): string {
  return worker?.provider === main.provider ? worker.model : main.model;
}
