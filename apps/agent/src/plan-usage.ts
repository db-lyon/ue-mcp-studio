/**
 * The sign-in plans' usage limits, read off the replies their services send:
 * the Claude runtime's rate-limit events (on the Claude sign-in's runtime and
 * the durable runtime alike) and the ChatGPT reply headers. Nothing here asks
 * a service for usage, and nothing is guessed: a window the service did not
 * report is absent, and every reading keeps when it arrived.
 */
import type { PlanUnverified, PlanUsage, PlanWindow } from "@ue-mcp-studio/shared";

/** The Claude runtime's rate-limit info, as its rate_limit_event carries it (the SDK's SDKRateLimitInfo). */
export interface ClaudeRateLimit {
  status?: string;
  /** Seconds since the epoch. */
  resetsAt?: number;
  rateLimitType?: string;
  /** 0 to 1 in the runtime's events; a number above 1 is read as a percentage. */
  utilization?: number;
}

type HeaderSource = { get(name: string): string | null } | Record<string, string | string[] | undefined>;

const header = (h: HeaderSource, name: string): string | null => {
  if (typeof (h as { get?: unknown }).get === "function") return (h as { get(n: string): string | null }).get(name);
  const v = (h as Record<string, string | string[] | undefined>)[name];
  return Array.isArray(v) ? v[0] ?? null : v ?? null;
};

const num = (s: string | null | undefined): number | null => {
  if (s === null || s === undefined || s.trim() === "") return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};

const percent = (n: number): number => Math.max(0, Math.min(100, n <= 1 ? n * 100 : n));

export class PlanUsageStore {
  private readonly plans = new Map<PlanUsage["signIn"], PlanUsage>();
  /** Whether a ChatGPT reply has carried the plan headers since the daemon started, and when the last reply without them arrived. */
  private chatgptConfirmed = false;
  private chatgptBareReplyAt: number | null = null;
  /** Told after every reading, for the clients that show it. */
  onChange?: () => void;

  constructor(private readonly now: () => number = Date.now) {}

  /** Every sign-in's latest reading, Claude first. */
  list(): PlanUsage[] {
    return (["claude", "chatgpt"] as const).flatMap((k) => (this.plans.has(k) ? [this.plans.get(k)!] : []));
  }

  get(signIn: PlanUsage["signIn"]): PlanUsage | null {
    return this.plans.get(signIn) ?? null;
  }

  /** When the window that stopped a request (or, failing that, the soonest) resets: ms since the epoch, or null. */
  resetOf(signIn: PlanUsage["signIn"]): number | null {
    const p = this.plans.get(signIn);
    if (!p) return null;
    const now = this.now();
    const future = p.windows.filter((w) => w.resetsAt !== null && w.resetsAt > now);
    const stopped = future.filter((w) => w.rejected);
    const pick = (stopped.length ? stopped : future).map((w) => w.resetsAt!).sort((a, b) => a - b);
    return pick[0] ?? null;
  }

  /** One window of a sign-in, merged over what it had: a field the reading leaves out keeps its last value. */
  private put(signIn: PlanUsage["signIn"], w: PlanWindow): void {
    const now = this.now();
    const p = this.plans.get(signIn) ?? { signIn, windows: [], at: now };
    const i = p.windows.findIndex((x) => x.kind === w.kind);
    const old = i >= 0 ? p.windows[i] : null;
    // A window past its reset starts again: its old share no longer holds.
    const fresh = old && old.resetsAt !== null && old.resetsAt <= now ? null : old;
    const merged: PlanWindow = {
      kind: w.kind,
      used: w.used ?? fresh?.used ?? null,
      resetsAt: w.resetsAt ?? fresh?.resetsAt ?? null,
      ...(w.minutes ?? fresh?.minutes ? { minutes: w.minutes ?? fresh?.minutes } : {}),
      ...(w.rejected ? { rejected: true } : {}),
    };
    const windows = i >= 0 ? p.windows.map((x, j) => (j === i ? merged : x)) : [...p.windows, merged];
    this.plans.set(signIn, { signIn, windows, at: now });
    this.onChange?.();
  }

  /** A Claude rate_limit_event's info. */
  claude(info: ClaudeRateLimit | null | undefined): void {
    if (!info || typeof info !== "object") return;
    const kind = typeof info.rateLimitType === "string" && info.rateLimitType ? info.rateLimitType : "five_hour";
    const used = typeof info.utilization === "number" && Number.isFinite(info.utilization) ? percent(info.utilization) : null;
    const resetsAt = typeof info.resetsAt === "number" && Number.isFinite(info.resetsAt) ? info.resetsAt * 1000 : null;
    if (used === null && resetsAt === null && info.status !== "rejected") return;
    this.put("claude", { kind, used, resetsAt, ...(info.status === "rejected" ? { rejected: true } : {}) });
  }

  /**
   * A ChatGPT reply's plan headers, where the service sends them:
   * x-codex-primary-* and x-codex-secondary-* (used percent, window minutes,
   * seconds to reset). A reply without them changes nothing.
   */
  chatgptHeaders(h: HeaderSource): void {
    let read = false;
    for (const kind of ["primary", "secondary"] as const) {
      const used = num(header(h, `x-codex-${kind}-used-percent`));
      const minutes = num(header(h, `x-codex-${kind}-window-minutes`));
      const after = num(header(h, `x-codex-${kind}-reset-after-seconds`));
      const at = num(header(h, `x-codex-${kind}-reset-at`));
      const resetsAt = at !== null ? at * 1000 : after !== null ? this.now() + after * 1000 : null;
      if (used === null && resetsAt === null) continue;
      read = true;
      // The header is a percentage already ("12.0").
      this.put("chatgpt", { kind, used: used === null ? null : Math.max(0, Math.min(100, used)), resetsAt, ...(minutes !== null ? { minutes } : {}) });
    }
    if (read) this.chatgptConfirmed = true;
    else if (!this.chatgptConfirmed) {
      this.chatgptBareReplyAt = this.now();
      this.onChange?.();
    }
  }

  /** The plans read from headers no live reply has carried yet since the daemon started: ChatGPT's, until one does. */
  unverified(): PlanUnverified[] {
    return this.chatgptConfirmed ? [] : [{ signIn: "chatgpt", lastReplyAt: this.chatgptBareReplyAt }];
  }

  /** A ChatGPT usage-limit error: when it said the limit resets, as resets_at (seconds) or resets_in_seconds. */
  chatgptLimit(err: { resets_at?: unknown; resets_in_seconds?: unknown } | null | undefined): void {
    const at = typeof err?.resets_at === "number" ? err.resets_at * 1000 : typeof err?.resets_in_seconds === "number" ? this.now() + err.resets_in_seconds * 1000 : null;
    this.put("chatgpt", { kind: "primary", used: 100, resetsAt: at, rejected: true });
  }
}

/** The one store the daemon keeps. */
export const planUsage = new PlanUsageStore();

/** When a limit resets, as a sentence for an error: "It resets at 3:40 PM." or "". */
export function resetSentence(at: number | null, now = Date.now()): string {
  if (at === null || at <= now) return "";
  const d = new Date(at);
  const sameDay = new Date(now).toDateString() === d.toDateString();
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return ` It resets at ${sameDay ? time : `${d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" })} ${time}`}.`;
}
