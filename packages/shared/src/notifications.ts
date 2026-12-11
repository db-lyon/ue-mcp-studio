/**
 * Notifications: what Studio tells the owner outside the panel, and the rules
 * every device applies before it shows one. The agent publishes a Notice as
 * the `studio.notify` event; the Studio window, a paired browser and the app
 * each decide with decideNotice against the project's shared settings (which
 * events) and their own (mutes, quiet hours, privacy, only when away).
 */

export type NotifyKind =
  | "turn.finished"
  | "turn.failed"
  | "approval.waiting"
  | "dialog.waiting"
  | "playtest.needs-you"
  | "playtest.finished"
  | "subagent.finished"
  | "agent.notice"
  | "context.limit"
  | "editor.crashed"
  | "project.offline"
  | "project.online";

/** The daemon event a Notice arrives as. */
export const NOTIFY_EVENT = "studio.notify";

export const NOTIFY_KINDS: ReadonlyArray<{ kind: NotifyKind; name: string; help: string; on: boolean }> = [
  { kind: "turn.finished", name: "Turn finished", help: "The agent finished and is waiting for your next message.", on: true },
  { kind: "turn.failed", name: "Turn failed or stopped", help: "A turn ended with an error, or was stopped.", on: true },
  { kind: "approval.waiting", name: "Approval waiting", help: "A tool call waits for you to allow or deny it.", on: true },
  { kind: "dialog.waiting", name: "Editor dialog waiting", help: "An editor dialog waits for your answer.", on: true },
  { kind: "playtest.needs-you", name: "Playtest needs you", help: "A manual check waits for your verdict.", on: true },
  { kind: "playtest.finished", name: "Playtest finished", help: "A playtest run passed or failed.", on: true },
  { kind: "subagent.finished", name: "Subagent finished", help: "A subagent ended its task.", on: false },
  { kind: "agent.notice", name: "Agent asks for you", help: "The agent wants your attention while it works, such as when a long build ends.", on: true },
  { kind: "context.limit", name: "Context near the limit", help: "A conversation is close to compaction, or a compaction failed.", on: false },
  { kind: "editor.crashed", name: "Editor crashed", help: "Unreal closed unexpectedly.", on: true },
  { kind: "project.offline", name: "Project went offline", help: "The project stopped answering through remote control.", on: false },
  { kind: "project.online", name: "Project came back", help: "The project answers again after going offline.", on: false },
];

export const isNotifyKind = (v: unknown): v is NotifyKind => NOTIFY_KINDS.some((k) => k.kind === v);

/** Where tapping a notification goes: a session, an approval or dialog in it, or a Playtest Hub run. */
export interface NotifyTarget {
  sessionId?: string;
  runId?: string;
  approvalId?: string;
  dialogId?: string;
}

/** The device classes presence is reported for. "desktop" is the Studio window or the editor's tab on the computer. */
export type NotifyDevice = "desktop" | "browser" | "phone";

/** One thing worth telling the owner, as the agent publishes it. */
export interface Notice {
  id: string;
  kind: NotifyKind;
  /** The project's name. */
  project: string;
  /** ISO 8601. */
  at: string;
  sessionId?: string;
  sessionTitle?: string;
  /** Full text. A device set to hide details shows only the event and project. */
  title: string;
  text: string;
  target: NotifyTarget;
  /** Device classes the owner was using when it was sent, for "only when I'm away". */
  active?: NotifyDevice[];
  /**
   * Whether a Studio window had the project open when it was sent. That window
   * shows the notice as a Windows notification itself, so the UE-MCP Launcher
   * shows one only when this is false. Absent from an older agent.
   */
  windowOpen?: boolean;
  /**
   * A test from Settings > Notifications, whatever the events say: only the
   * device whose presence id this is shows it, or every device of this class
   * ("desktop", "browser", "phone") when the test names one.
   */
  test?: { device: string };
}

/** Per project, shared by every device: which events notify, and the sessions muted. */
export interface ProjectNotifyPrefs {
  events: Record<NotifyKind, boolean>;
  mutedSessions: string[];
}

export const defaultEvents = (): Record<NotifyKind, boolean> => Object.fromEntries(NOTIFY_KINDS.map((k) => [k.kind, k.on])) as Record<NotifyKind, boolean>;

export const DEFAULT_PROJECT_NOTIFY: ProjectNotifyPrefs = { events: defaultEvents(), mutedSessions: [] };

/** A stored or sent value made whole: unknown kinds dropped, missing ones at their defaults. */
export function projectNotifyOf(raw: unknown): ProjectNotifyPrefs {
  const r = (raw ?? {}) as { events?: Record<string, unknown>; mutedSessions?: unknown };
  const events = defaultEvents();
  for (const k of NOTIFY_KINDS) if (typeof r.events?.[k.kind] === "boolean") events[k.kind] = r.events[k.kind] as boolean;
  const muted = Array.isArray(r.mutedSessions) ? r.mutedSessions.filter((s): s is string => typeof s === "string" && s.length > 0 && s.length <= 200) : [];
  return { events, mutedSessions: [...new Set(muted)].slice(0, 500) };
}

/** A change to the project's settings: events to merge, and sessions to mute or unmute. */
export interface ProjectNotifyUpdate {
  events?: Partial<Record<NotifyKind, boolean>>;
  mute?: string[];
  unmute?: string[];
}

export function applyProjectNotify(p: ProjectNotifyPrefs, u: ProjectNotifyUpdate): ProjectNotifyPrefs {
  const events = { ...p.events };
  for (const [k, v] of Object.entries(u.events ?? {})) if (isNotifyKind(k) && typeof v === "boolean") events[k] = v;
  const unmute = new Set(u.unmute ?? []);
  const muted = [...p.mutedSessions.filter((s) => !unmute.has(s)), ...(u.mute ?? []).filter((s) => typeof s === "string")];
  return projectNotifyOf({ events, mutedSessions: muted });
}

/** Quiet hours, local time, "HH:MM". A range past midnight (22:00 to 07:00) wraps. */
export interface QuietHours {
  on: boolean;
  from: string;
  to: string;
}

export type NotifyPrivacy = "full" | "minimal";
export type NotifySound = "default" | "soft" | "none";
export type NotifyVibrate = "default" | "short" | "none";

/** Per device: kept by the device, never shared. */
export interface DeviceNotifyPrefs {
  enabled: boolean;
  /** Project keys muted on this device (the project's name on the computer, its relay id in the app). */
  mutedProjects: string[];
  quiet: QuietHours;
  privacy: NotifyPrivacy;
  sound: NotifySound;
  vibrate: NotifyVibrate;
  /** Skip a notification while the owner is using another device (input within ACTIVE_INPUT_MS, its window focused). */
  onlyWhenAway: boolean;
}

export const DEFAULT_DEVICE_NOTIFY: DeviceNotifyPrefs = {
  enabled: true,
  mutedProjects: [],
  quiet: { on: false, from: "22:00", to: "07:00" },
  privacy: "full",
  sound: "default",
  vibrate: "default",
  onlyWhenAway: true,
};

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const pick = <T extends string>(v: unknown, allowed: readonly T[], d: T): T => (allowed.includes(v as T) ? (v as T) : d);

export function deviceNotifyOf(raw: unknown): DeviceNotifyPrefs {
  const r = (raw ?? {}) as Partial<Record<keyof DeviceNotifyPrefs, unknown>>;
  const d = DEFAULT_DEVICE_NOTIFY;
  const q = (r.quiet ?? {}) as Partial<Record<keyof QuietHours, unknown>>;
  return {
    enabled: typeof r.enabled === "boolean" ? r.enabled : d.enabled,
    mutedProjects: Array.isArray(r.mutedProjects) ? [...new Set(r.mutedProjects.filter((s): s is string => typeof s === "string" && s.length > 0))] : [],
    quiet: {
      on: typeof q.on === "boolean" ? q.on : d.quiet.on,
      from: typeof q.from === "string" && HHMM.test(q.from) ? q.from : d.quiet.from,
      to: typeof q.to === "string" && HHMM.test(q.to) ? q.to : d.quiet.to,
    },
    privacy: pick(r.privacy, ["full", "minimal"] as const, d.privacy),
    sound: pick(r.sound, ["default", "soft", "none"] as const, d.sound),
    vibrate: pick(r.vibrate, ["default", "short", "none"] as const, d.vibrate),
    onlyWhenAway: typeof r.onlyWhenAway === "boolean" ? r.onlyWhenAway : d.onlyWhenAway,
  };
}

const minutes = (hhmm: string): number => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** Whether a local time falls in quiet hours. from == to is a whole day. */
export function inQuietHours(q: QuietHours, at: Date): boolean {
  if (!q.on) return false;
  const now = at.getHours() * 60 + at.getMinutes();
  const from = minutes(q.from);
  const to = minutes(q.to);
  if (from === to) return true;
  return from < to ? now >= from && now < to : now >= from || now < to;
}

/** Input this recent, with Studio focused, is the owner using the device. */
export const ACTIVE_INPUT_MS = 120_000;

/** In use: the owner gave real input within ACTIVE_INPUT_MS and this client's window is focused (the app in front). */
export const inUse = (inputAgeMs: number | undefined, focused: boolean): boolean =>
  focused && typeof inputAgeMs === "number" && inputAgeMs >= 0 && inputAgeMs < ACTIVE_INPUT_MS;

export interface NotifyContext {
  now: Date;
  /** This device's key for the notice's project (see DeviceNotifyPrefs.mutedProjects). */
  projectKey: string;
  device: NotifyDevice;
}

export type NotifySkip = "off" | "event" | "project-muted" | "session-muted" | "quiet" | "active" | "desktop-active";
export type NotifyDecision = { show: true } | { show: false; why: NotifySkip };

/** Whether this device shows a notice, and why not. */
export function decideNotice(n: Pick<Notice, "kind" | "sessionId" | "active" | "test">, project: ProjectNotifyPrefs, device: DeviceNotifyPrefs, ctx: NotifyContext): NotifyDecision {
  if (!device.enabled) return { show: false, why: "off" };
  // A test is sent from this device while it is in use: its own event and "only when I'm away" do not apply.
  if (n.test) {
    if (device.mutedProjects.includes(ctx.projectKey)) return { show: false, why: "project-muted" };
    if (inQuietHours(device.quiet, ctx.now)) return { show: false, why: "quiet" };
    return { show: true };
  }
  if (!project.events[n.kind]) return { show: false, why: "event" };
  if (device.mutedProjects.includes(ctx.projectKey)) return { show: false, why: "project-muted" };
  if (n.sessionId && project.mutedSessions.includes(n.sessionId)) return { show: false, why: "session-muted" };
  if (inQuietHours(device.quiet, ctx.now)) return { show: false, why: "quiet" };
  // "Only when I'm away" off: being in use never keeps a notice off. On: only another device in use (inUse) does, never this one.
  if (device.onlyWhenAway) {
    const elsewhere = (n.active ?? []).filter((d) => d !== ctx.device);
    if (elsewhere.includes("desktop")) return { show: false, why: "desktop-active" };
    if (elsewhere.length) return { show: false, why: "active" };
  }
  return { show: true };
}

/** The event's own name, the text shown when details are hidden. */
export const notifyKindName = (kind: NotifyKind): string => NOTIFY_KINDS.find((k) => k.kind === kind)?.name ?? "Studio";

/** What the notification says on this device. */
export function noticeContent(n: Pick<Notice, "kind" | "project" | "title" | "text" | "test">, privacy: NotifyPrivacy): { title: string; body: string } {
  if (privacy === "minimal") return { title: n.test ? TEST_TITLE : notifyKindName(n.kind), body: n.project };
  // "Vale: Core game loop revisions" over "Ready for your review": Android's collapsed card and a Windows toast each show both lines whole.
  return { title: n.project ? `${n.project}: ${n.title}` : n.title, body: n.text };
}

/** A Notice read from an event's data, or null when it is not one. */
export function noticeOf(data: unknown): Notice | null {
  const d = data as Partial<Notice> | null;
  if (!d || typeof d.id !== "string" || !isNotifyKind(d.kind) || typeof d.title !== "string" || typeof d.text !== "string") return null;
  const t = (d.target ?? {}) as Record<string, unknown>;
  const target: NotifyTarget = {};
  for (const k of ["sessionId", "runId", "approvalId", "dialogId"] as const) if (typeof t[k] === "string") target[k] = t[k] as string;
  return {
    id: d.id,
    kind: d.kind,
    project: typeof d.project === "string" ? d.project : "",
    at: typeof d.at === "string" ? d.at : new Date().toISOString(),
    ...(typeof d.sessionId === "string" ? { sessionId: d.sessionId } : {}),
    ...(typeof d.sessionTitle === "string" ? { sessionTitle: d.sessionTitle } : {}),
    title: d.title,
    text: d.text,
    target,
    ...(Array.isArray(d.active) ? { active: d.active.filter((a): a is NotifyDevice => a === "desktop" || a === "browser" || a === "phone") } : {}),
    ...(typeof d.windowOpen === "boolean" ? { windowOpen: d.windowOpen } : {}),
    ...(d.test && typeof d.test === "object" && typeof d.test.device === "string" ? { test: { device: d.test.device } } : {}),
  };
}

/** The answers a notification can carry as buttons (#27). */
export type NoticeAction = "allow" | "deny";

/** Allow and Deny on an approval's notice, which names the session and the request; nothing on any other. */
export const noticeActions = (n: Pick<Notice, "kind" | "target">): NoticeAction[] =>
  n.kind === "approval.waiting" && n.target.sessionId && n.target.approvalId ? ["allow", "deny"] : [];

export const NOTICE_ACTION_LABEL: Record<NoticeAction, string> = { allow: "Allow", deny: "Deny" };

export const isNoticeAction = (v: unknown): v is NoticeAction => v === "allow" || v === "deny";

/** What a request asks, in a few words for a notification: "Run npm test", "Edit Door.cpp", "asset.delete /Game/BP_Door". */
export function approvalSummary(a: {
  tool: string;
  command?: string;
  path?: string;
  creates?: boolean;
  operation?: string;
  call?: { category: string; method: string; args: Record<string, unknown> };
}): string {
  const clip = (s: string, n = 80) => {
    const one = s.replace(/\s+/g, " ").trim();
    return one.length > n ? `${one.slice(0, n - 1)}…` : one;
  };
  const base = (p: string) => p.replace(/\\/g, "/").split("/").pop() ?? p;
  switch (a.tool) {
    case "shell":
      return a.command ? `Run ${clip(a.command)}` : "Run a command";
    case "write_file":
      return a.path ? `${a.creates ? "Create" : "Overwrite"} ${base(a.path)}` : "Write a file";
    case "edit_file":
      return a.path ? `Edit ${base(a.path)}` : "Edit a file";
    case "editor_restart":
      return a.operation === "stop" ? "Stop the editor" : a.operation === "start" ? "Start the editor" : a.operation === "rebuild" ? "Rebuild and restart the editor" : "Restart the editor";
    case "ue_mcp": {
      if (!a.call) return "A ue-mcp action that deletes or overwrites";
      const target = Object.values(a.call.args ?? {}).find((v): v is string => typeof v === "string" && v.startsWith("/"));
      return clip(`${a.call.category}.${a.call.method}${target ? ` ${target}` : ""}`);
    }
    default:
      return a.tool;
  }
}

/** Whether a test notice is for this device: its presence id, or its class. */
export const testIsFor = (test: { device: string }, presenceId: string, device: NotifyDevice): boolean => test.device === presenceId || test.device === device;

/** A test notice's title. */
export const TEST_TITLE = "Test notification";

/** The daemon event each step of a notice's way is traced as: the agent's decision, then each device's. */
export const NOTIFY_TRACE_EVENT = "studio.notify.trace";

/** How a device showed a notice: Studio's window (a Windows toast), a flash of the editor, the browser, or the phone. */
export type NotifyVia = "window" | "flash" | "browser" | "phone" | "none";

/**
 * What one device did with one notice, as it reports it to the agent
 * (POST /notifications/delivery), which logs it and traces it.
 */
export interface NotifyDelivery {
  noticeId: string;
  kind: NotifyKind;
  test?: boolean;
  device: NotifyDevice;
  /** Whether the rules let it show (decideNotice). */
  shown: boolean;
  /** The rule that kept it off this device. */
  why?: NotifySkip;
  /** How it was shown, and whether the system took it. */
  via?: NotifyVia;
  ok?: boolean;
  /** What the system answered: a toast's result or HRESULT, the browser's permission. */
  detail?: string;
  /** Milliseconds since the owner's last input on this device, when it can tell. */
  inputAgeMs?: number;
}

const VIAS: readonly NotifyVia[] = ["window", "flash", "browser", "phone", "none"];
const SKIPS: readonly NotifySkip[] = ["off", "event", "project-muted", "session-muted", "quiet", "active", "desktop-active"];
const DEVICES: readonly NotifyDevice[] = ["desktop", "browser", "phone"];

/** A delivery report read from a request body, or null when it is not one. */
export function notifyDeliveryOf(raw: unknown): NotifyDelivery | null {
  const r = raw as Partial<Record<keyof NotifyDelivery, unknown>> | null;
  if (!r || typeof r !== "object" || typeof r.noticeId !== "string" || !r.noticeId || r.noticeId.length > 100) return null;
  if (!isNotifyKind(r.kind) || !DEVICES.includes(r.device as NotifyDevice) || typeof r.shown !== "boolean") return null;
  return {
    noticeId: r.noticeId,
    kind: r.kind,
    ...(r.test === true ? { test: true } : {}),
    device: r.device as NotifyDevice,
    shown: r.shown,
    ...(SKIPS.includes(r.why as NotifySkip) ? { why: r.why as NotifySkip } : {}),
    ...(VIAS.includes(r.via as NotifyVia) ? { via: r.via as NotifyVia } : {}),
    ...(typeof r.ok === "boolean" ? { ok: r.ok } : {}),
    ...(typeof r.detail === "string" && r.detail ? { detail: r.detail.slice(0, 300) } : {}),
    ...(typeof r.inputAgeMs === "number" && Number.isFinite(r.inputAgeMs) && r.inputAgeMs >= 0 ? { inputAgeMs: Math.round(r.inputAgeMs) } : {}),
  };
}

/** The rule's name in a log line and in Settings. */
export const SKIP_NAMES: Record<NotifySkip, string> = {
  off: "notifications are off on this device",
  event: "the event is off for this project",
  "project-muted": "the project is muted on this device",
  "session-muted": "the session is muted",
  quiet: "quiet hours",
  active: "only when away, and the owner is using another device",
  "desktop-active": "only when away, and Studio is in use on the computer",
};

/** One line for the daemon's log: the device's decision and what the system answered. */
export function deliveryLine(d: NotifyDelivery): string {
  const head = `notify ${d.test ? "test" : d.kind} id=${d.noticeId} device=${d.device}`;
  const input = ` input=${inputAge(d.inputAgeMs)}`;
  if (!d.shown) return `${head} suppressed rule=${d.why ?? "unknown"}${input}`;
  return `${head} shown via=${d.via ?? "none"} ok=${d.ok === undefined ? "unknown" : d.ok}${d.detail ? ` detail=${d.detail}` : ""}${input}`;
}

/** An input age for a log line: 12s, 3m40s, or unknown. */
export function inputAge(ms: number | undefined): string {
  if (typeof ms !== "number") return "unknown";
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m${String(s % 60).padStart(2, "0")}s`;
}

/** GET /v1/ext/studio/notifications */
export interface NotificationsState {
  project: string;
  prefs: ProjectNotifyPrefs;
  /** The latest notices, newest last, so a device opened from a push can find what it was about. */
  recent: Notice[];
  /** The muted sessions' titles, by id. */
  titles: Record<string, string>;
}
