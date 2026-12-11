// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Machine } from "./App";
import type { MachineProject, MachineReport } from "./model";
import { appSlot } from "./native";
import { RemoteCard } from "./RemoteCard";

function project(n: number, name: string, studio: boolean): MachineProject {
  return {
    name, uproject: `C:\\P\\${name}\\${name}.uproject`, dir: `C:\\P\\${name}`, key: String(n).padStart(16, "a"), source: "recent", lastOpened: null,
    engine: { association: "5.7", version: "5.7" }, editor: { running: false, pids: [] },
    ueMcp: { setUp: true, bridge: { version: "1.4.13", kind: "binary" }, config: true },
    extensions: studio ? { studio: "0.1.45" } : {}, plugins: [], daemon: { discovery: "", log: "", running: null },
  };
}

const vale = project(1, "Vale", true);
const harbor = project(2, "Harbor", true);
const bare = project(3, "Bare", false);

function machine(live: string[]): Machine {
  const report: MachineReport = { version: 1, ueMcp: "1.4.13", daemonDir: "D", projects: [vale, harbor, bare], daemons: [] };
  return { verified: true, report, live: Object.fromEntries(live.map((k) => [k, { pid: 1, port: 41000, version: "1.4.13" }])) } as unknown as Machine;
}

const PHONE = { id: "Zk3_x-9QmA1bC2dE", label: "Pixel 9", addedAt: "2026-12-01T10:00:00Z" };

function fakeHost(o: { available?: boolean; signedIn?: boolean; approvals?: unknown[] } = {}) {
  const calls: string[] = [];
  let browsers = [PHONE];
  const daemon = vi.fn(async ({ key, method, path, body }: { key: string; method: string; path: string; body?: string }) => {
    calls.push(`${key.slice(-1)} ${method} ${path}${body ? ` ${body}` : ""}`);
    const p = path.replace("/v1/ext/studio", "");
    const ok = (b: unknown, status = 200) => ({ status, body: JSON.stringify(b) });
    if (p === "/remote/available") return ok({ available: o.available ?? true, signedIn: o.signedIn ?? true });
    if (p === "/remote/status") return ok(key === vale.key ? { state: "online", login: "d", since: "x", enabled: true, relay: "r" } : { state: "off", enabled: false, relay: "r" });
    if (p === "/remote/browsers" && method === "GET") return ok({ browsers });
    if (p.startsWith("/remote/browsers/") && method === "DELETE") {
      browsers = [];
      return { status: 204, body: "" };
    }
    if (p === "/remote/pair") return ok({ url: "https://remote.ue-mcp.com/p#secret", expiresAt: "2026-12-11T10:05:00Z", svg: "<svg/>" });
    if (p === "/remote/approvals") return ok({ approvals: o.approvals ?? [{ id: "ApPr0v4lId", label: "Pixel 10", code: "4821", expiresAt: "x", project: "Vale" }] });
    if (p.startsWith("/remote/approvals/")) return ok({ ok: true });
    return { status: 404, body: JSON.stringify({ error: "Not found." }) };
  });
  const openstudio = vi.fn(async () => ({ ok: true }));
  appSlot().ue = { app: { daemon, openstudio } as unknown as Record<string, (arg?: unknown) => Promise<unknown>> };
  return { daemon, openstudio, calls };
}

afterEach(() => {
  cleanup();
  delete appSlot().ue;
});

describe("remote control for the whole computer (#366)", () => {
  it("shows each project's remote control and the paired devices, through a running project's daemon", async () => {
    const h = fakeHost();
    render(<RemoteCard m={machine([vale.key, harbor.key])} />);
    await screen.findByText("Pixel 9");
    const rows = [...document.querySelectorAll(".app-remote-projects tbody tr")].map((r) => r.querySelectorAll("td")[1].textContent);
    expect(rows).toEqual(["On, connected", "Off"]);
    // Bare has no Studio, so it is not listed.
    expect(screen.queryByText("Bare")).toBeNull();
    expect(h.calls).toContain(`1 GET /v1/ext/studio/remote/browsers`);
    fireEvent.click(screen.getByRole("button", { name: "Turn on in Studio" }));
    expect(h.openstudio).toHaveBeenCalledWith({ key: harbor.key, uproject: harbor.uproject, location: "#/settings/remote" });
  });

  it("revokes a device after a second press", async () => {
    const h = fakeHost();
    render(<RemoteCard m={machine([vale.key])} />);
    fireEvent.click(await screen.findByRole("button", { name: "Revoke" }));
    const sure = await screen.findByRole("button", { name: "Revoke Pixel 9? It loses every project" });
    expect(h.calls.some((c) => c.includes("DELETE"))).toBe(false);
    fireEvent.click(sure);
    await waitFor(() => expect(screen.queryByText("Pixel 9")).toBeNull());
    expect(h.calls).toContain(`1 DELETE /v1/ext/studio/remote/browsers/${PHONE.id}`);
  });

  it("makes a pairing code and allows the device that scanned it", async () => {
    const h = fakeHost();
    render(<RemoteCard m={machine([vale.key])} />);
    fireEvent.click(await screen.findByRole("button", { name: "Pair a phone or browser" }));
    await screen.findByRole("img", { name: "Pairing code" });
    expect(screen.getByText("https://remote.ue-mcp.com/p")).toBeTruthy();
    const ask = (await screen.findByText("Pixel 10")).closest(".app-remote-approval") as HTMLElement;
    expect(ask.textContent).toContain("4821");
    fireEvent.click(within(ask).getByRole("button", { name: "Allow" }));
    await waitFor(() => expect(h.calls).toContain(`1 POST /v1/ext/studio/remote/approvals/ApPr0v4lId {"allow":true}`));
    await waitFor(() => expect(screen.queryByRole("img", { name: "Pairing code" })).toBeNull());
  });

  it("says what to do with no daemon running, or without the plan", async () => {
    fakeHost();
    render(<RemoteCard m={machine([])} />);
    await screen.findByText("Start a project's daemon, or open its Studio, to see and pair devices.");
    cleanup();
    const h = fakeHost({ available: false });
    render(<RemoteCard m={machine([vale.key])} />);
    await screen.findByText(/Remote control needs the Remote plan/);
    fireEvent.click(screen.getByRole("button", { name: "Open Vale's Studio" }));
    expect(h.openstudio).toHaveBeenCalled();
  });
});
