// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_PROJECT_NOTIFY } from "@ue-mcp-studio/shared";
import type { Machine } from "./App";
import { appSlot } from "./native";
import { handleAppNotice, locationOf, noticeClicked, resetAppNotices } from "./notices";

const KEY = "aaaaaaaaaaaaaaa1";

function fakeHost(o: { project?: unknown; device?: unknown; approve?: number } = {}) {
  const daemon = vi.fn(async ({ method, path }: { method: string; path: string; body?: string }) => {
    if (method === "GET" && path === "/v1/ext/studio/notifications") return o.project === null ? { error: "not running" } : { status: 200, body: JSON.stringify({ project: "Vale", prefs: o.project ?? DEFAULT_PROJECT_NOTIFY, recent: [], titles: {} }) };
    if (method === "GET" && path === "/v1/ext/studio/notifications/desktop") return { status: 200, body: JSON.stringify({ prefs: o.device ?? null }) };
    if (method === "POST" && path.includes("/approvals/")) return { status: o.approve ?? 204, body: "" };
    return { status: 204, body: "" };
  });
  const notify = vi.fn(async () => ({ ok: true, via: "toast" }));
  const openstudio = vi.fn(async () => ({ ok: true }));
  appSlot().ue = { app: { daemon, notify, openstudio } as unknown as Record<string, (arg?: unknown) => Promise<unknown>> };
  return { daemon, notify, openstudio };
}

const notice = (o: Record<string, unknown> = {}) => ({
  id: `n-${Math.random()}`, kind: "approval.waiting", project: "Vale", at: new Date().toISOString(), sessionId: "s1",
  title: "Fix the door", text: "Needs your approval: Run npm run build", target: { sessionId: "s1", approvalId: "a1" }, active: [], windowOpen: false, ...o,
});

afterEach(() => {
  resetAppNotices();
  delete appSlot().ue;
});

describe("the UE-MCP Launcher's notifications (#365)", () => {
  it("shows a notice no Studio window shows, with Allow and Deny on an approval, and reports it", async () => {
    const h = fakeHost();
    const n = notice();
    const r = await handleAppNotice(KEY, n);
    expect(r).toMatchObject({ shown: true, via: "window", ok: true });
    expect(h.notify).toHaveBeenCalledWith({
      key: KEY, id: n.id, title: "Vale: Fix the door", text: "Needs your approval: Run npm run build", target: { sessionId: "s1", approvalId: "a1" }, group: "Vale",
      actions: [{ id: "allow", label: "Allow" }, { id: "deny", label: "Deny" }],
    });
    expect(h.daemon).toHaveBeenCalledWith(expect.objectContaining({ method: "POST", path: "/v1/ext/studio/notifications/delivery" }));
    // The same notice again, as a reconnected stream would replay it: shown once.
    expect(await handleAppNotice(KEY, n)).toBeNull();
    expect(h.notify).toHaveBeenCalledTimes(1);
  });

  it("leaves a notice to the Studio window that has the project open, and one from an agent too old to say", async () => {
    const h = fakeHost();
    expect(await handleAppNotice(KEY, notice({ windowOpen: true }))).toBeNull();
    expect(await handleAppNotice(KEY, notice({ windowOpen: undefined }))).toBeNull();
    expect(h.notify).not.toHaveBeenCalled();
  });

  it("follows the project's events and this computer's settings, and shows nothing without the project's", async () => {
    const h = fakeHost({ project: { ...DEFAULT_PROJECT_NOTIFY, events: { ...DEFAULT_PROJECT_NOTIFY.events, "turn.finished": false } } });
    expect(await handleAppNotice(KEY, notice({ kind: "turn.finished", target: { sessionId: "s1" } }))).toMatchObject({ shown: false, why: "event" });
    fakeHost({ device: { enabled: false } });
    expect(await handleAppNotice(KEY, notice())).toMatchObject({ shown: false, why: "off" });
    fakeHost({ project: null });
    expect(await handleAppNotice(KEY, notice())).toBeNull();
    expect(h.notify).not.toHaveBeenCalled();
  });

  it("hides the details when this computer is set to", async () => {
    const h = fakeHost({ device: { privacy: "minimal" } });
    await handleAppNotice(KEY, notice({ kind: "editor.crashed", title: "Unreal Editor crashed", text: "Vale closed unexpectedly", target: {} }));
    expect(h.notify).toHaveBeenCalledWith(expect.objectContaining({ title: "Editor crashed", text: "Vale" }));
  });

  const machine = { report: { projects: [{ key: KEY, uproject: "C:\\P\\Vale\\Vale.uproject" }] } } as unknown as Machine;

  it("Allow on the notification answers the approval without opening Studio", async () => {
    const h = fakeHost();
    await noticeClicked(machine, KEY, { sessionId: "s1", approvalId: "a1" }, "allow");
    expect(h.daemon).toHaveBeenCalledWith({ key: KEY, method: "POST", path: "/v1/ext/studio/sessions/s1/approvals/a1", body: JSON.stringify({ decision: "allow" }) });
    expect(h.openstudio).not.toHaveBeenCalled();
  });

  it("opens Studio on the session for a click on the body, or when the approval was already answered", async () => {
    const h = fakeHost({ approve: 404 });
    await noticeClicked(machine, KEY, { sessionId: "s1", approvalId: "a1" }, "deny");
    await noticeClicked(machine, KEY, { sessionId: "s2" }, null);
    expect(h.openstudio.mock.calls).toEqual([
      [{ key: KEY, uproject: "C:\\P\\Vale\\Vale.uproject", location: "#/chat/s1" }],
      [{ key: KEY, uproject: "C:\\P\\Vale\\Vale.uproject", location: "#/chat/s2" }],
    ]);
    expect(locationOf({ runId: "r1" })).toBe("#/playtests");
    expect(locationOf({})).toBeUndefined();
  });
});
