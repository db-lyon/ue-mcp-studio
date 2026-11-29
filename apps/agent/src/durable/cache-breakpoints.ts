/**
 * The Messages API takes at most four cache_control breakpoints in one
 * request, and refuses the whole request with a 400 when it finds a fifth.
 * Several layers place them: pi-ai and pi-claude-code on the tools, the system
 * prompt and the newest message, Claude Code on its own system blocks and
 * reminders, and a request-level `cache_control` that places one more on its
 * own. Each layer counts only its own, so some conversation shapes add up to
 * five. This keeps the final request body within the limit.
 *
 * Which ones stay: the last one on the newest message, which caches the whole
 * conversation; the last one on the tools and system prompt, which caches the
 * prefix every turn shares; then the other message breakpoints, newest first;
 * then the other prefix ones, latest first. The rest are removed.
 */

/** The most cache_control breakpoints the Messages API takes in one request. */
export const MAX_CACHE_BREAKPOINTS = 4;

type Holder = Record<string, unknown>;

const isObject = (v: unknown): v is Holder => !!v && typeof v === "object" && !Array.isArray(v);

/** Every object below `value` that carries a cache_control, in document order. */
function holders(value: unknown, out: Holder[] = []): Holder[] {
  if (Array.isArray(value)) {
    for (const v of value) holders(v, out);
  } else if (isObject(value)) {
    if ("cache_control" in value && value.cache_control !== undefined) out.push(value);
    for (const [k, v] of Object.entries(value)) if (k !== "cache_control") holders(v, out);
  }
  return out;
}

/** How many cache_control breakpoints a Messages request body carries, the request-level one included. */
export function countCacheBreakpoints(body: unknown): number {
  if (!isObject(body)) return 0;
  const top = body.cache_control !== undefined ? 1 : 0;
  return top + holders(body.tools).length + holders(body.system).length + holders(body.messages).length;
}

/**
 * A Messages request body with at most `max` cache_control breakpoints, the
 * request-level one counted and always kept. The body itself when it is within
 * the limit, otherwise a copy with the extra breakpoints removed: the caller's
 * messages are never changed.
 */
export function capCacheBreakpoints<T>(input: T, max = MAX_CACHE_BREAKPOINTS): T {
  if (!isObject(input)) return input;
  if (countCacheBreakpoints(input) <= max) return input;
  const budget = Math.max(0, max - (input.cache_control !== undefined ? 1 : 0));
  const body = structuredClone(input) as Holder;
  const prefix = [...holders(body.tools), ...holders(body.system)];
  const messages = holders(body.messages);
  const order = [
    ...messages.slice(-1),
    ...prefix.slice(-1),
    ...messages.slice(0, -1).reverse(),
    ...prefix.slice(0, -1).reverse(),
  ];
  for (const h of order.slice(budget)) delete h.cache_control;
  return body as T;
}

/** The same, for a serialized request body; a body that is not JSON goes through unchanged. */
export function capCacheBreakpointsInJson(body: Buffer, max = MAX_CACHE_BREAKPOINTS): Buffer {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body.toString("utf8"));
  } catch {
    return body;
  }
  const capped = capCacheBreakpoints(parsed, max);
  return capped === parsed ? body : Buffer.from(JSON.stringify(capped));
}
