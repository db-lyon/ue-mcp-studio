/**
 * A sign-in plan's usage limits in words, for the context meter's details and
 * the warning above the composer, on web and phone alike. Only what the
 * service reported is said, with when it was read: a window past its reset
 * loses its share until the next reply reads it again.
 */
import type { KeySpendDay, PlanUnverified, PlanUsage, PlanWindow } from "@ue-mcp-studio/shared";
import { tokenCount } from "./chat-model.js";
import { dollars } from "./chat-view.js";

export interface PlanUsageAnswer {
  plans: PlanUsage[];
  /** Each API key's and endpoint's last seven local days, newest first; absent from an older daemon. */
  keys?: KeySpendDay[];
  /** Signed-in plans whose headers no live reply has carried yet; absent from an older daemon. */
  unverified?: PlanUnverified[];
  /** The daemon's clock when it answered, ms since the epoch. */
  now: number;
}

/** Where the plan usage lines start warning, and where they turn red. */
export const PLAN_WARN_AT = 80;
export const PLAN_DANGER_AT = 95;

export const PLAN_COPY = {
  heading: "Plan usage",
  none: "Plan usage shows here after a reply on a Claude or ChatGPT sign-in, for the limits the service reports.",
  apiKey: "Not available for this route: an API key is billed per request, with no plan limit.",
} as const;

const PLAN_NAME: Record<PlanUsage["signIn"], string> = { claude: "Claude", chatgpt: "ChatGPT" };

/** "Claude plan". */
export function planName(signIn: PlanUsage["signIn"]): string {
  return `${PLAN_NAME[signIn]} plan`;
}

const WINDOW_NAME: Record<string, string> = {
  five_hour: "5-hour limit",
  seven_day: "Weekly limit",
  seven_day_opus: "Weekly Opus limit",
  seven_day_sonnet: "Weekly Sonnet limit",
  seven_day_oauth_apps: "Weekly apps limit",
  seven_day_overage_included: "Weekly limit",
  overage: "Extra usage",
};

/** A window's name: "5-hour limit", "Weekly limit". */
export function windowName(w: PlanWindow): string {
  if (WINDOW_NAME[w.kind]) return WINDOW_NAME[w.kind];
  if (w.minutes) {
    if (w.minutes === 10080) return "Weekly limit";
    if (w.minutes % 1440 === 0) return `${w.minutes / 1440}-day limit`;
    if (w.minutes % 60 === 0) return `${w.minutes / 60}-hour limit`;
    return `${w.minutes}-minute limit`;
  }
  if (w.kind === "primary") return "5-hour limit";
  if (w.kind === "secondary") return "Weekly limit";
  return `${w.kind.replace(/_/g, " ")} limit`;
}

/** How long until a time: "1 h 20 min", "2 d 4 h", "5 min", "under a minute". */
export function untilText(at: number, now: number): string {
  const min = Math.round((at - now) / 60_000);
  if (min < 1) return "under a minute";
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return min % 60 ? `${h} h ${min % 60} min` : `${h} h`;
  const d = Math.floor(h / 24);
  return h % 24 ? `${d} d ${h % 24} h` : `${d} d`;
}

/** A reset time in local time: "3:40 PM" today, "Fri 9:00 AM" on another day. */
export function resetClock(at: number, now: number): string {
  const d = new Date(at);
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return new Date(now).toDateString() === d.toDateString() ? time : `${d.toLocaleDateString([], { weekday: "short" })} ${time}`;
}

/** Whether a window's reading still holds: not past its reset. */
export function windowCurrent(w: PlanWindow, now: number): boolean {
  return w.resetsAt === null || w.resetsAt > now;
}

/** A window as one line: "5-hour limit: 42% used, resets 3:40 PM (in 1 h 20 min)". */
export function planWindowLine(w: PlanWindow, now: number): string {
  const name = windowName(w);
  if (!windowCurrent(w, now)) return `${name}: reset at ${resetClock(w.resetsAt!, now)}. The next reply reads it again.`;
  const share = w.rejected ? "reached" : w.used !== null ? `${Math.round(w.used)}% used` : null;
  const reset = w.resetsAt !== null ? `resets ${resetClock(w.resetsAt, now)} (in ${untilText(w.resetsAt, now)})` : null;
  return `${name}: ${[share, reset].filter(Boolean).join(", ") || "reported, with no share or reset time"}`;
}

/** When a reading arrived: "read 4 min ago", "read just now". */
export function planReadAt(at: number, now: number): string {
  const min = Math.floor((now - at) / 60_000);
  if (min < 1) return "read just now";
  if (min < 60) return `read ${min} min ago`;
  const h = Math.floor(min / 60);
  return h < 24 ? `read ${h} h ago` : `read ${Math.floor(h / 24)} d ago`;
}

/** A window's level for its colour: ok, warn from 80 %, danger from 95 % or once it stopped a request. */
export function windowLevel(w: PlanWindow, now: number): "ok" | "warn" | "danger" {
  if (!windowCurrent(w, now)) return "ok";
  if (w.rejected || (w.used ?? 0) >= PLAN_DANGER_AT) return "danger";
  return (w.used ?? 0) >= PLAN_WARN_AT ? "warn" : "ok";
}

export interface PlanWarning {
  /** Stable for the window and the threshold it passed, so a dismissed warning comes back only at the next threshold. */
  key: string;
  level: "warn" | "danger";
  text: string;
}

/** The warning above the composer: the fullest current window at 80 % or more, or one that stopped a request; null when none. */
export function planWarning(plans: readonly PlanUsage[], now: number): PlanWarning | null {
  let best: { p: PlanUsage; w: PlanWindow; score: number } | null = null;
  for (const p of plans) {
    for (const w of p.windows) {
      const level = windowLevel(w, now);
      if (level === "ok") continue;
      const score = w.rejected ? 101 : w.used ?? 0;
      if (!best || score > best.score) best = { p, w, score };
    }
  }
  if (!best) return null;
  const { p, w } = best;
  const level = windowLevel(w, now) as "warn" | "danger";
  const reset = w.resetsAt !== null ? ` It resets at ${resetClock(w.resetsAt, now)} (in ${untilText(w.resetsAt, now)}).` : "";
  const what = w.rejected ? "is reached" : `is ${Math.round(w.used ?? 0)}% used`;
  return {
    key: `${p.signIn}:${w.kind}:${w.rejected ? "reached" : level}`,
    level,
    text: `Your ${planName(p.signIn)}'s ${windowName(w).toLowerCase()} ${what}.${reset}`,
  };
}

/**
 * A plan Studio reads from headers no live reply has carried yet (#676): the
 * reading is unconfirmed, and the line says so instead of promising one.
 */
export function planUnverifiedLine(u: PlanUnverified, now: number): string {
  const name = planName(u.signIn);
  if (u.lastReplyAt === null) return `${name}: unconfirmed. Studio reads its limits from the headers the service documents for its replies, and no reply has arrived since Studio started to confirm them.`;
  return `${name}: unconfirmed. The last reply (${planReadAt(u.lastReplyAt, now).replace(/^read /, "")}) carried no plan headers, so its limits are unknown.`;
}

export const KEY_SPEND_COPY = {
  heading: "API key spend",
  none: "Requests on an API key or a custom endpoint are counted here per day, from the usage each reply reports.",
  note: "Tokens are the provider's own counts. A cost marked reported is the provider's figure; an estimate is at list prices, for the requests the provider sent no cost for.",
} as const;

export interface KeySpendDayGroup {
  day: string;
  /** "Today", "Yesterday", "Mon, Dec 8". */
  label: string;
  rows: KeySpendDay[];
}

/** A YYYY-MM-DD local day as words, against the daemon's clock. */
export function spendDayLabel(day: string, now: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const at = new Date(y, m - 1, d);
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const diff = Math.round((today.getTime() - at.getTime()) / 86_400_000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Yesterday";
  return at.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
}

/** The keys' rows grouped by day, newest day first, in the order the daemon sent them. */
export function keySpendDays(keys: readonly KeySpendDay[] | undefined, now: number): KeySpendDayGroup[] {
  const groups: KeySpendDayGroup[] = [];
  for (const k of keys ?? []) {
    let g = groups.find((x) => x.day === k.day);
    if (!g) groups.push((g = { day: k.day, label: spendDayLabel(k.day, now), rows: [] }));
    g.rows.push(k);
  }
  return groups.sort((a, b) => b.day.localeCompare(a.day));
}

/**
 * One key's day as one line: "Anthropic key: 14 requests, 210k in, 8.2k out.
 * $0.31 reported, about $0.12 more at list prices (estimate)." The reported
 * figure and the estimate are never summed into one number.
 */
export function keySpendLine(k: KeySpendDay): string {
  const name = k.name ?? k.key;
  const cached = k.cacheRead + k.cacheWrite;
  const tokens = [`${tokenCount(k.input)} in`, ...(cached ? [`${tokenCount(cached)} cached`] : []), `${tokenCount(k.output)} out`].join(", ");
  const head = `${name}: ${k.requests} ${k.requests === 1 ? "request" : "requests"}, ${tokens}.`;
  const reported = k.reportedUsd !== undefined ? `${dollars(k.reportedUsd)} reported${k.reportedRequests < k.requests ? ` for ${k.reportedRequests} of them` : ""}` : null;
  const estimate = k.estimatedUsd !== undefined ? `about ${dollars(k.estimatedUsd)}${reported ? " more" : ""} at list prices (estimate)` : null;
  const cost = [reported, estimate].filter(Boolean).join(", ");
  return `${head} ${cost ? `${cost.charAt(0).toUpperCase()}${cost.slice(1)}.` : "No cost reported, and no list prices for this model."}`;
}

/** The plan a route runs on, for the line that says a key has none: null for a sign-in route. */
export function routeIsKey(route: string | null | undefined): boolean {
  return !!route && route.startsWith("key:");
}
