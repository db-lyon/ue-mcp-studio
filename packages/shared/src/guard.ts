/**
 * A ue-mcp guard in the chat (#163): the card for a call a guard blocked, and
 * for a guard that lets a person allow the call past it.
 *
 * - A guard declared with allowsOverride asks through an elicitation whose
 *   _meta["ue-mcp/guard"] names the guard, the call and the reason. The form
 *   carries it as `guard`, and the card answers with the form's own choices.
 * - Any other block ends the call with WRITE_BLOCKED. Its text names the
 *   guard (ue-mcp from this change on), the call, the paths and the reason.
 */

/** The key ue-mcp's override form carries its guard facts under. */
export const GUARD_META_KEY = "ue-mcp/guard";

/** What a guard blocked and why, from its override form or its refusal. */
export interface GuardFacts {
  /** The guard's name from ue-mcp.yml; null from a ue-mcp too old to say. */
  guard: string | null;
  /** The call, as category(action) or the bridge method. */
  call: string;
  reason: string;
  /** The files the call would have written. */
  paths: string[];
}

/** The guard facts in an elicitation's _meta, or null when it is not a guard's override form. */
export function guardMetaOf(meta: unknown): GuardFacts | null {
  const g = meta && typeof meta === "object" ? (meta as Record<string, unknown>)[GUARD_META_KEY] : undefined;
  if (!g || typeof g !== "object") return null;
  const o = g as Record<string, unknown>;
  if (typeof o.guard !== "string" || typeof o.reason !== "string") return null;
  const call = typeof o.call === "string" ? o.call : typeof o.method === "string" ? o.method : "";
  const paths = Array.isArray(o.paths) ? o.paths.filter((p): p is string => typeof p === "string") : [];
  return { guard: o.guard, call, reason: o.reason, paths };
}

/** A guard's override form as its card shows it: the facts and the value each button sends. */
export interface GuardOverride extends GuardFacts {
  /** The form field the answer goes in. */
  field: string;
  allowOnce: string | null;
  allowSession: string | null;
  deny: string | null;
}

/**
 * The override card for a form, or null when the form is not a guard's. The
 * answers come from the form's own choices (ue-mcp's allow, allow_session and
 * deny), so a renamed value still answers what the form offers.
 */
export function guardOverrideOf(form: { guard?: GuardFacts | null; fields: Record<string, unknown> }): GuardOverride | null {
  if (!form.guard) return null;
  for (const [field, f] of Object.entries(form.fields)) {
    const values = (f as { enum?: unknown }).enum;
    if (!Array.isArray(values)) continue;
    const pick = (re: RegExp) => (values.find((v) => typeof v === "string" && re.test(v)) as string | undefined) ?? null;
    const allowSession = pick(/session/i);
    const allowOnce = (values.find((v) => typeof v === "string" && /allow/i.test(v) && v !== allowSession) as string | undefined) ?? null;
    const deny = pick(/deny|block|refuse/i);
    if (allowOnce || deny) return { ...form.guard, field, allowOnce, allowSession, deny };
  }
  return null;
}

/**
 * The guard block in a failed call's text, or null when a guard did not block
 * it. Reads `Error [WRITE_BLOCKED]: guard 'name' blocked (method) on a, b: reason`,
 * the form without the name an older ue-mcp writes, and a guard that errored.
 */
export function guardBlockOf(text: string): GuardFacts | null {
  const body = /Error \[WRITE_BLOCKED\]:\s*([\s\S]*)/.exec(text)?.[1]?.trim();
  if (!body) return null;
  const blocked = /^(?:guard '([^']+)' )?blocked \(([^)]+)\)(?: on (.+?))?: ([\s\S]+)$/.exec(body);
  if (blocked) {
    return { guard: blocked[1] ?? null, call: blocked[2], paths: blocked[3] ? blocked[3].split(", ") : [], reason: blocked[4].trim() };
  }
  const errored = /^guard '([^']+)' errored on ([^:]+): ([\s\S]+)$/.exec(body);
  if (errored) return { guard: errored[1], call: errored[2], paths: [], reason: `the guard failed: ${errored[3].trim()}` };
  return null;
}

/** The card's title: which guard blocked the call. */
export const guardTitle = (g: GuardFacts): string => (g.guard ? `Guard ${g.guard} blocked this call` : "A ue-mcp guard blocked this call");
