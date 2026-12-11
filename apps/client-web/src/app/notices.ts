/**
 * Windows notifications from the UE-MCP Launcher (#365): finished turns,
 * approvals waiting, editor crashes and the rest of a project's notices,
 * while no Studio window has the project open. The host follows the event
 * stream of each project's daemon this page names, while it runs, and hands each notice
 * here; it is decided with the project's settings and this computer's (the
 * same rules and settings Studio's window uses) and shown by the host. A
 * click comes back: Allow and Deny answer the approval, anything else opens
 * the project's Studio on what the notice was about.
 */
import { useEffect, useRef } from "react";
import {
  NOTICE_ACTION_LABEL,
  decideNotice,
  deviceNotifyOf,
  isNoticeAction,
  noticeActions,
  noticeContent,
  noticeOf,
  projectNotifyOf,
  type DeviceNotifyPrefs,
  type NoticeAction,
  type NotifyDelivery,
  type NotifyTarget,
  type ProjectNotifyPrefs,
} from "@ue-mcp-studio/shared";
import { createNoticeGate, formatLocation } from "@ue-mcp-studio/client-core";
import type { Machine } from "./App";
import { studioOf } from "./model";
import { host, type AppHost, type NotifyAnswer } from "./native";

/** The host's events: a notice from a project's daemon, and a click on one's notification. */
export const NOTICE_EVENT = "ue-app-notice";
export const NOTICE_CLICK_EVENT = "ue-app-notice-click";

/** The notices decided already, and none from before this page loaded. */
let gate = createNoticeGate();

/** For tests: forget the notices decided. */
export function resetAppNotices(): void {
  gate = createNoticeGate();
}

async function daemonJson(h: AppHost, key: string, path: string): Promise<unknown> {
  const r = await h.daemon({ key, method: "GET", path }).catch(() => null);
  if (r?.status !== 200 || !r.body) return null;
  try {
    return JSON.parse(r.body) as unknown;
  } catch {
    return null;
  }
}

/** The project's settings and this computer's, read fresh for each notice so a change in Studio applies at once. */
async function prefsOf(h: AppHost, key: string): Promise<{ project: ProjectNotifyPrefs; device: DeviceNotifyPrefs } | null> {
  const [project, device] = await Promise.all([daemonJson(h, key, "/v1/ext/studio/notifications"), daemonJson(h, key, "/v1/ext/studio/notifications/desktop")]);
  // Without the project's settings nothing says which events notify: show nothing rather than guess.
  if (!project || typeof project !== "object") return null;
  return { project: projectNotifyOf((project as { prefs?: unknown }).prefs), device: deviceNotifyOf((device as { prefs?: unknown } | null)?.prefs ?? {}) };
}

function report(h: AppHost, key: string, d: NotifyDelivery): void {
  void h.daemon({ key, method: "POST", path: "/v1/ext/studio/notifications/delivery", body: JSON.stringify(d) }).catch(() => undefined);
}

/**
 * Decide one notice from project `key`'s daemon and show it. A notice a
 * Studio window shows itself (windowOpen), or from an agent too old to say,
 * is left alone. Resolves with what was done, or null when it was not this
 * app's to decide.
 */
export async function handleAppNotice(key: string, data: unknown, now = new Date()): Promise<NotifyDelivery | null> {
  const h = host();
  const n = noticeOf(data);
  if (!h?.notify || !n || n.test || n.windowOpen !== false || !gate.admit(n)) return null;
  const prefs = await prefsOf(h, key);
  if (!prefs) return null;
  const base = { noticeId: n.id, kind: n.kind, device: "desktop" as const };
  const d = decideNotice(n, prefs.project, prefs.device, { now, projectKey: n.project, device: "desktop" });
  if (!d.show) {
    const r: NotifyDelivery = { ...base, shown: false, why: d.why };
    report(h, key, r);
    return r;
  }
  const { title, body } = noticeContent(n, prefs.device.privacy);
  const actions = noticeActions(n).map((id) => ({ id, label: NOTICE_ACTION_LABEL[id] }));
  const answer = await h.notify({ key, id: n.id, title, text: body, target: n.target, group: n.project, ...(actions.length ? { actions } : {}) }).catch((e: unknown): NotifyAnswer => ({ ok: false, error: String(e) }));
  const detail = ["UE-MCP Launcher", answer.setting && `setting ${answer.setting}`, answer.error].filter(Boolean).join(", ");
  const r: NotifyDelivery = { ...base, shown: true, via: "window", ok: answer.ok === true, detail };
  report(h, key, r);
  return r;
}

/** Where the project's Studio opens for a notice: its session, or Playtests for a run. */
export function locationOf(t: NotifyTarget): string | undefined {
  if (t.sessionId) return formatLocation({ tab: "Chat", session: t.sessionId, section: null });
  if (t.runId) return formatLocation({ tab: "Playtests", session: null, section: null });
  return undefined;
}

/** A click on a notice's notification: Allow or Deny answers the approval; otherwise, or when that fails, Studio opens on it. */
export async function noticeClicked(m: Machine, key: string, target: NotifyTarget, action: NoticeAction | null): Promise<void> {
  const h = host();
  if (!h) return;
  if (action && target.sessionId && target.approvalId) {
    const path = `/v1/ext/studio/sessions/${encodeURIComponent(target.sessionId)}/approvals/${encodeURIComponent(target.approvalId)}`;
    const r = await h.daemon({ key, method: "POST", path, body: JSON.stringify({ decision: action }) }).catch(() => null);
    if (r?.status !== undefined && r.status < 300) return;
  }
  const p = m.report?.projects.find((x) => x.key === key);
  if (!p) return;
  const location = locationOf(target);
  await h.openstudio({ key, uproject: p.uproject, ...(location ? { location } : {}) });
}

const targetOf = (v: unknown): NotifyTarget => {
  const t = (v ?? {}) as Record<string, unknown>;
  const out: NotifyTarget = {};
  for (const k of ["sessionId", "runId", "approvalId", "dialogId"] as const) if (typeof t[k] === "string") out[k] = t[k] as string;
  return out;
};

/** Follow the running daemons' notices while the app runs, and answer clicks on their notifications. */
export function useAppNotices(m: Machine): void {
  const machine = useRef(m);
  machine.current = m;
  // Every project with Studio, running or not: the host watches for its daemon and follows it while it runs, so a
  // daemon started while this window is hidden in the notification area (and reads nothing) is still heard.
  const keys = m.report ? m.report.projects.filter((p) => studioOf(p).installed).map((p) => p.key).sort().join(",") : null;
  useEffect(() => {
    // Until the list is read, which projects have Studio is not known: follow nothing yet.
    if (keys === null) return;
    void host()?.notices?.({ keys: keys ? keys.split(",") : [] });
  }, [keys]);
  useEffect(() => {
    const onNotice = (e: Event) => {
      const d = (e as CustomEvent<{ key?: unknown; data?: unknown }>).detail;
      if (typeof d?.key === "string") void handleAppNotice(d.key, d.data);
    };
    const onClick = (e: Event) => {
      const d = (e as CustomEvent<{ key?: unknown; target?: unknown; action?: unknown }>).detail;
      if (typeof d?.key === "string") void noticeClicked(machine.current, d.key, targetOf(d.target), isNoticeAction(d.action) ? d.action : null);
    };
    window.addEventListener(NOTICE_EVENT, onNotice);
    window.addEventListener(NOTICE_CLICK_EVENT, onClick);
    return () => {
      window.removeEventListener(NOTICE_EVENT, onNotice);
      window.removeEventListener(NOTICE_CLICK_EVENT, onClick);
    };
  }, []);
}
