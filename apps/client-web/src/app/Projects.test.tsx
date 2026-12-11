// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { App } from "./App";
import { appSlot, type HostState, type IdeInfo, type Newest, type OpenIde } from "./native";
import type { MachineProject, MachineReport } from "./model";
import { resetIdes, resetReports, resetUpdateAll, resetWork, WATCH_UPDATE } from "./actions";

const STATE: HostState = {
  mode: "app", version: "0.1.35", node: { found: true, version: "v22.11.0", ok: true, min: "22.19" }, winget: true, channel: "latest",
  installDir: "C:\\Apps\\UE-MCP", installed: { version: "0.1.35", dir: "C:\\Apps\\UE-MCP" }, compare: "same",
};

function project(n: number, name: string, dir: string, o: Partial<MachineProject> = {}): MachineProject {
  const key = String(n).padStart(16, "a");
  return {
    name, uproject: `${dir}\\${name}.uproject`, dir, key, source: "recent", lastOpened: null,
    engine: { association: "5.7", version: "5.7" }, editor: { running: false, pids: [] },
    ueMcp: { setUp: true, bridge: { version: "1.4.13", kind: "binary" }, config: true },
    extensions: {}, plugins: [], daemon: { discovery: "", log: "", running: null }, ...o,
  };
}

const withStudio = project(1, "ue_mcp", "C:\\work\\ue-mcp\\tests\\ue_mcp", { extensions: { studio: "0.1.34" }, plugins: [{ name: "UE_MCP_Studio", version: "0.1.8" }] });
const bare = project(2, "ue_mcp", "C:\\work\\ue-mcp-release\\tests\\ue_mcp");
/** withStudio's daemon running, so its update goes to its Studio. */
const STUDIO_LIVE = { [withStudio.key]: { pid: 77, port: 41001, version: "1.4.13" } };

const IDES: IdeInfo = {
  ok: true,
  ides: [{ id: "vs:afb8a0c3", kind: "vs", name: "Visual Studio Community 2022" }, { id: "vscode", kind: "vscode", name: "Visual Studio Code" }],
  chosen: "vs:afb8a0c3", remembered: "", preferred: "", solution: "C:\\work\\ue-mcp\\tests\\ue_mcp\\ue_mcp.sln", workspace: null, source: true, generate: true,
};

function fakeHost(o: { newest?: Newest; live?: Record<string, { pid: number; port: number; version: string }>; health?: string; reports?: MachineProject[][]; ides?: IdeInfo; openide?: OpenIde; hidden?: Array<{ name: string; uproject: string; dir: string }> } = {}) {
  const reports = o.reports ?? [[withStudio, bare]];
  let read = 0;
  const app = {
    getstate: vi.fn(async () => STATE),
    cachedreport: vi.fn(async () => null),
    // Each read answers the next report in the list, then the last one again.
    report: vi.fn(async () => {
      const projects = reports[Math.min(read++, reports.length - 1)];
      const r: MachineReport = { version: 1, ueMcp: "1.4.13", daemonDir: "D", projects, ...(o.hidden ? { hidden: o.hidden } : {}), daemons: [] };
      return { ok: true, report: JSON.stringify(r) };
    }),
    live: vi.fn(async () => o.live ?? {}),
    newest: vi.fn(async () => o.newest ?? { channel: "beta", ueMcp: "1.4.14", studio: "0.1.35", plugin: "0.1.8", errors: {} }),
    daemon: vi.fn(async ({ path }: { path: string }) => (path === "/v1/health" && o.health ? { status: 200, body: o.health } : { error: "not running" })),
    readlog: vi.fn(async () => "listening on 127.0.0.1:41001"),
    updatebridge: vi.fn(async () => ({ ok: true, job: 7 })),
    install: vi.fn(async (_: { uproject: string }) => ({ ok: true, job: 11 })),
    openstudio: vi.fn(async () => ({ ok: true })),
    startdaemon: vi.fn(async () => ({ ok: true, job: 8 })),
    stopdaemon: vi.fn(async () => ({ ok: true, job: 9 })),
    job: vi.fn(async () => ({ running: false, ok: true, lines: ["done"] })),
    ides: vi.fn(async () => o.ides ?? IDES),
    openide: vi.fn(async (_: { ide?: string }) => o.openide ?? { ok: true }),
    projectfiles: vi.fn(async () => ({ ok: true, job: 10 })),
    reveal: vi.fn(async () => true),
    getchannel: vi.fn(async () => ({ channel: "beta" })),
    appupdate: vi.fn(async () => ({ ok: true, channel: "beta", version: "0.1.35", newer: false })),
  };
  appSlot().ue = { app: app as unknown as Record<string, (arg?: unknown) => Promise<unknown>> };
  return app;
}

/** The project rows, once the report is drawn. */
async function projectRows(): Promise<HTMLElement[]> {
  await screen.findByRole("heading", { name: "Projects" });
  await waitFor(() => expect(document.querySelectorAll(".app-list > li.app-project").length).toBeGreaterThan(0));
  return [...document.querySelectorAll<HTMLElement>(".app-list > li.app-project")];
}

afterEach(() => {
  cleanup();
  resetWork();
  resetUpdateAll();
  resetIdes();
  resetReports();
  delete appSlot().ue;
});

describe("a bridge built for a different engine build", () => {
  /** The host's status call: `problems` codes for the project with Studio, none for the other. */
  function withStatus(h: ReturnType<typeof fakeHost>, codes: string[]) {
    const status = vi.fn(async ({ uproject }: { uproject: string }) => {
      const problems = (uproject === withStudio.uproject ? codes : []).map((code) => ({ code, what: code, fix: "" }));
      return { ok: true, report: JSON.stringify({ project: { name: "ue_mcp", engine: "5.7", engineAssociation: "5.7" }, plugin: {}, problems }) };
    });
    const launcheditor = vi.fn(async () => ({ ok: true }));
    const rebuild = vi.fn(async () => ({ ok: true, body: JSON.stringify({ steps: [{ step: "editor.stop_editor", ok: true }, { step: "project.build", ok: true }, { step: "editor.start_editor", ok: true }] }) }));
    Object.assign(h, { status, launcheditor, rebuild });
    return { status, launcheditor, rebuild };
  }

  it("says so on the project's row with Rebuild, and only on that row", async () => {
    const h = fakeHost();
    const { rebuild } = withStatus(h, ["bridge_engine_mismatch"]);
    render(<App />);
    const rows = await projectRows();
    await within(rows[0]).findByText("The bridge plugin was built for a different Unreal build.");
    expect(within(rows[1]).queryByText("The bridge plugin was built for a different Unreal build.")).toBeNull();
    fireEvent.click(within(rows[0]).getByRole("button", { name: "Rebuild" }));
    await waitFor(() => expect(rebuild).toHaveBeenCalledWith({ key: withStudio.key, uproject: withStudio.uproject }));
  });

  it("Launch editor offers Rebuild instead of starting Unreal, and Launch anyway still starts it", async () => {
    const h = fakeHost();
    const { launcheditor, rebuild } = withStatus(h, ["bridge_engine_mismatch"]);
    render(<App />);
    const rows = await projectRows();
    const launch = within(rows[0]).getByRole("button", { name: "Launch editor" }) as HTMLButtonElement;
    await waitFor(() => expect(launch.disabled).toBe(false));
    fireEvent.click(launch);
    await within(rows[0]).findByRole("button", { name: "Launch anyway" });
    expect(launcheditor).not.toHaveBeenCalled();
    fireEvent.click(within(rows[0]).getByRole("button", { name: "Launch anyway" }));
    await waitFor(() => expect(launcheditor).toHaveBeenCalledTimes(1));
    fireEvent.click(launch);
    await within(rows[0]).findByRole("button", { name: "Launch anyway" });
    const buttons = within(rows[0]).getAllByRole("button", { name: "Rebuild" });
    fireEvent.click(buttons[buttons.length - 1]);
    await waitFor(() => expect(rebuild).toHaveBeenCalledTimes(1));
    expect(launcheditor).toHaveBeenCalledTimes(1);
  });

  it("launches straight away when the report has no such problem, or the host cannot read one", async () => {
    const h = fakeHost();
    const { launcheditor } = withStatus(h, ["bridge_build_stale"]);
    render(<App />);
    const rows = await projectRows();
    const launch = within(rows[0]).getByRole("button", { name: "Launch editor" }) as HTMLButtonElement;
    await waitFor(() => expect(launch.disabled).toBe(false));
    fireEvent.click(launch);
    await waitFor(() => expect(launcheditor).toHaveBeenCalledTimes(1));
    expect(within(rows[0]).queryByRole("button", { name: "Launch anyway" })).toBeNull();
  });

  /** The daemon's 409 while other sessions use the editor (ue-mcp feature "editor.consent"), as the host passes it on. */
  const held = {
    ok: false,
    status: 409,
    error: "Not run yet.",
    body: JSON.stringify({
      error: "Not run yet.",
      request: {
        id: "r-5e6f70",
        op: "rebuild",
        action: "POST /v1/editor/rebuild",
        requester: { id: "http:the user in the UE-MCP Launcher", label: "the user in the UE-MCP Launcher" },
        state: "pending",
        createdAt: "2026-11-23T10:00:00Z",
        expiresAt: "2026-11-23T10:15:00Z",
        answers: [{ session: "mcp-1", label: "Claude Code", answer: "wait_until_released", reason: "busy (blueprint.add_variable)", auto: true }],
        self: { attestationRequired: false, attested: null, inflight: [] },
      },
    }),
  };

  it("shows who holds a rebuild and why, and Rebuild anyway overrides it", async () => {
    const h = fakeHost();
    const { rebuild } = withStatus(h, ["bridge_engine_mismatch"]);
    const ok = await rebuild();
    rebuild.mockReset();
    rebuild.mockResolvedValueOnce(held as never).mockResolvedValueOnce(ok);
    render(<App />);
    const rows = await projectRows();
    fireEvent.click(await within(rows[0]).findByRole("button", { name: "Rebuild" }));
    await within(rows[0]).findByText("Other sessions are using the editor");
    expect(within(rows[0]).getByTestId("editor-consent").textContent).toContain("Claude Code: Waiting, busy (blueprint.add_variable)");
    fireEvent.click(within(rows[0]).getByRole("button", { name: "Rebuild anyway" }));
    await waitFor(() => expect(rebuild).toHaveBeenLastCalledWith({ key: withStudio.key, uproject: withStudio.uproject, force: "yes" }));
    await waitFor(() => expect(within(rows[0]).queryByTestId("editor-consent")).toBeNull());
  });

  it("Cancel on a held rebuild denies its request", async () => {
    const h = fakeHost();
    const { rebuild } = withStatus(h, ["bridge_engine_mismatch"]);
    rebuild.mockResolvedValue(held as never);
    const denyconsent = vi.fn(async () => ({ ok: true }));
    Object.assign(h, { denyconsent });
    render(<App />);
    const rows = await projectRows();
    fireEvent.click(await within(rows[0]).findByRole("button", { name: "Rebuild" }));
    await within(rows[0]).findByText("Other sessions are using the editor");
    fireEvent.click(within(rows[0]).getByRole("button", { name: "Cancel" }));
    expect(denyconsent).toHaveBeenCalledWith({ key: withStudio.key, id: "r-5e6f70" });
    await waitFor(() => expect(within(rows[0]).queryByTestId("editor-consent")).toBeNull());
    expect(rebuild).toHaveBeenCalledTimes(1);
  });

  it("says why a rebuild failed, with Try again", async () => {
    const h = fakeHost();
    const { rebuild } = withStatus(h, ["bridge_engine_mismatch"]);
    rebuild.mockResolvedValue({ ok: true, body: JSON.stringify({ steps: [{ step: "editor.stop_editor", ok: true }, { step: "project.build", ok: false, reason: "UnrealBuildTool exited with code 6." }] }) });
    render(<App />);
    const rows = await projectRows();
    fireEvent.click(await within(rows[0]).findByRole("button", { name: "Rebuild" }));
    await within(rows[0]).findByText("The rebuild did not finish. UnrealBuildTool exited with code 6.");
    expect(within(rows[0]).getByRole("button", { name: "Try again" })).toBeTruthy();
  });
});

describe("a developer override that names a missing file", () => {
  it("says which variable and path the app ignored, and still lists the projects", async () => {
    const h = fakeHost();
    h.getstate.mockResolvedValue({ ...STATE, devPackageMissing: { variable: "UE_MCP_APP_PACKAGE", path: "C:\\dev\\ue-mcp-9.tgz" } });
    render(<App />);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("UE_MCP_APP_PACKAGE names C:\\dev\\ue-mcp-9.tgz, which is not there, so the app runs ue-mcp from the latest channel instead.");
    expect((await projectRows()).length).toBeGreaterThan(0);
  });
});

describe("a report this app cannot read", () => {
  it("offers Update UE-MCP, which opens Settings where the update is, beside Check again", async () => {
    const h = fakeHost();
    h.report.mockResolvedValue({ ok: false, reason: "version", ueMcp: "ue-mcp@2.0.0" } as never);
    render(<App />);
    await screen.findByRole("heading", { name: "Update UE-MCP to see your projects" });
    expect(screen.getByRole("button", { name: "Check again" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Update UE-MCP" }));
    await waitFor(() => expect(document.querySelector(".app-nav-item.active")?.textContent).toContain("Settings"));
  });
});

describe("a ue-mcp without the projects command", () => {
  it("names the installed and needed versions, and Update ue-mcp fetches the newest and reads the list with it", async () => {
    const h = fakeHost();
    const ok = h.report.getMockImplementation()!;
    h.report.mockResolvedValueOnce({ ok: false, reason: "unsupported", ueMcp: "ue-mcp@1.4.13", need: "1.4.14-beta.1" } as never);
    const updateuemcp = vi.fn(ok);
    (h as Record<string, unknown>).updateuemcp = updateuemcp;
    render(<App />);
    await screen.findByRole("heading", { name: "Update ue-mcp to see your projects" });
    expect(screen.getByText("ue-mcp 1.4.13 is installed. Listing your projects needs ue-mcp 1.4.14-beta.1 or newer.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Update ue-mcp" }));
    await waitFor(() => expect(updateuemcp).toHaveBeenCalled());
    expect(await projectRows()).toHaveLength(2);
    expect(screen.queryByRole("heading", { name: "Update ue-mcp to see your projects" })).toBeNull();
  });
});

describe("unverified state", () => {
  it("draws the last run's editor state and updates as checking until this session's read answers, then as fact", async () => {
    const open = { ...withStudio, editor: { running: true, pids: [42] } };
    const h = fakeHost({ reports: [[{ ...withStudio, editor: { running: false, pids: [] } }]] });
    h.cachedreport.mockResolvedValue(JSON.stringify({ version: 1, ueMcp: "1.4.13", daemonDir: "D", projects: [open], daemons: [] }) as never);
    let answer!: () => void;
    const first = h.report.getMockImplementation()!;
    h.report.mockImplementationOnce(() => new Promise((r) => (answer = () => r(first() as never))));
    render(<App />);
    const rows = await projectRows();
    expect(within(rows[0]).queryByText("Editor open")).toBeNull();
    expect(within(rows[0]).getByText("Checking editor")).toBeTruthy();
    expect(within(rows[0]).getByText("Checking updates")).toBeTruthy();
    expect((within(rows[0]).getByRole("button", { name: "Launch editor" }) as HTMLButtonElement).disabled).toBe(true);
    answer();
    await waitFor(() => expect(within(rows[0]).queryByText("Checking editor")).toBeNull());
    expect(within(rows[0]).queryByText("Editor open")).toBeNull();
  });

  it("says a read is waiting on the one-time ue-mcp install, not just Reading, while the host installs it", async () => {
    const h = fakeHost();
    h.cachedreport.mockResolvedValue(JSON.stringify({ version: 1, ueMcp: "1.4.13", daemonDir: "D", projects: [withStudio], daemons: [] }) as never);
    let answer!: () => void;
    const first = h.report.getMockImplementation()!;
    h.report.mockImplementationOnce(() => new Promise((r) => (answer = () => r(first() as never))));
    render(<App />);
    await projectRows();
    act(() => void window.dispatchEvent(new CustomEvent("ue-app", { detail: "installing" })));
    expect(await screen.findByRole("button", { name: "Installing ue-mcp (one time)" })).toBeTruthy();
    act(() => void window.dispatchEvent(new CustomEvent("ue-app", { detail: "installed" })));
    expect(await screen.findByRole("button", { name: "Reading" })).toBeTruthy();
    answer();
    expect(await screen.findByRole("button", { name: "Refresh" })).toBeTruthy();
  });

  it("says unknown, not the last value, when this session's read failed", async () => {
    const open = { ...withStudio, editor: { running: true, pids: [42] } };
    const h = fakeHost();
    h.report.mockResolvedValue({ ok: false, reason: "failed", error: "offline", cached: JSON.stringify({ version: 1, ueMcp: "1.4.13", daemonDir: "D", projects: [open], daemons: [] }), cachedAt: "2026-11-11T23:37:00Z" } as never);
    render(<App />);
    const rows = await projectRows();
    await waitFor(() => expect(within(rows[0]).getByText("Editor unknown")).toBeTruthy());
    expect(within(rows[0]).queryByText("Editor open")).toBeNull();
  });
});

describe("Hide this project", () => {
  it("keeps a removed project off an earlier list shown while the read fails", async () => {
    const h = fakeHost();
    const removeproject = vi.fn(async () => ({ ok: true }));
    (h as Record<string, unknown>).removeproject = removeproject;
    render(<App />);
    const rows = await projectRows();
    const first = await h.report.mock.results[0].value;
    h.report.mockResolvedValue({ ok: false, reason: "failed", error: "offline", cached: first.report, cachedAt: "2026-11-11T23:37:00Z" } as never);
    fireEvent.click(within(rows[0]).getByRole("button", { name: /more/i }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Hide this project" }));
    await waitFor(() => expect(removeproject).toHaveBeenCalledWith({ uproject: withStudio.uproject }));
    await waitFor(() => expect(document.querySelectorAll(".app-list > li.app-project")).toHaveLength(1));
  });

  it("shows Hiding on the row until the removal resolves, and ignores a second press", async () => {
    const h = fakeHost();
    let finish!: (v: { ok: boolean }) => void;
    const removeproject = vi.fn(() => new Promise<{ ok: boolean }>((r) => { finish = r; }));
    (h as Record<string, unknown>).removeproject = removeproject;
    render(<App />);
    const rows = await projectRows();
    fireEvent.click(within(rows[0]).getByRole("button", { name: /more/i }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Hide this project" }));
    expect(await within(rows[0]).findByText("Hiding")).toBeTruthy();
    expect(rows[0].getAttribute("aria-busy")).toBe("true");
    fireEvent.click(within(rows[0]).getByRole("button", { name: /more/i }));
    const again = screen.getByRole("menuitem", { name: "Hide this project" }) as HTMLButtonElement;
    expect(again.disabled).toBe(true);
    fireEvent.click(again);
    expect(removeproject).toHaveBeenCalledTimes(1);
    finish({ ok: false });
    await waitFor(() => expect(within(rows[0]).queryByText("Hiding")).toBeNull());
  });

  it("says why a removal failed instead of dropping it", async () => {
    const h = fakeHost();
    (h as Record<string, unknown>).removeproject = vi.fn(async () => ({ ok: false, error: "npm error code ETARGET" }));
    render(<App />);
    const rows = await projectRows();
    fireEvent.click(within(rows[0]).getByRole("button", { name: /more/i }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Hide this project" }));
    expect(await screen.findByText(/could not be hidden: npm error code ETARGET/)).toBeTruthy();
  });
});

describe("Hidden projects", () => {
  const gone = { name: "Gone", uproject: "C:/p/Gone/Gone.uproject", dir: "C:/p/Gone" };

  it("is absent with none hidden, and with a report that has no hidden list", async () => {
    fakeHost();
    render(<App />);
    await projectRows();
    expect(screen.queryByText(/Hidden projects/)).toBeNull();
    cleanup();
    fakeHost({ hidden: [] });
    render(<App />);
    await projectRows();
    expect(screen.queryByText(/Hidden projects/)).toBeNull();
  });

  it("is a collapsed fold with a count, and Show restores through the host then reads again", async () => {
    const h = fakeHost({ hidden: [gone] });
    let finish!: (v: { ok: boolean }) => void;
    const addproject = vi.fn(() => new Promise<{ ok: boolean }>((r) => { finish = r; }));
    (h as Record<string, unknown>).addproject = addproject;
    render(<App />);
    await projectRows();
    const fold = screen.getByText("Hidden projects (1)").closest("details") as HTMLDetailsElement;
    expect(fold.open).toBe(false);
    expect(screen.getByText("Gone")).toBeTruthy();
    const reads = h.report.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Show", hidden: true }));
    expect(await screen.findByRole("button", { name: "Showing", hidden: true })).toBeTruthy();
    expect(addproject).toHaveBeenCalledWith({ uproject: gone.uproject });
    finish({ ok: true });
    await waitFor(() => expect(h.report.mock.calls.length).toBeGreaterThan(reads));
  });
});

describe("Add project", () => {
  it("is disabled and reads Adding until the picker resolves", async () => {
    const h = fakeHost();
    let finish!: (v: { ok: boolean; cancelled: boolean }) => void;
    const addproject = vi.fn(() => new Promise<{ ok: boolean; cancelled: boolean }>((r) => { finish = r; }));
    (h as Record<string, unknown>).addproject = addproject;
    render(<App />);
    await projectRows();
    fireEvent.click(screen.getByRole("button", { name: "Add project" }));
    const busy = (await screen.findByRole("button", { name: "Adding" })) as HTMLButtonElement;
    expect(busy.disabled).toBe(true);
    fireEvent.click(busy);
    expect(addproject).toHaveBeenCalledTimes(1);
    finish({ ok: false, cancelled: true });
    await screen.findByRole("button", { name: "Add project" });
  });
});

describe("the UE-MCP app's Projects", () => {
  it("lists each project once with its folder, versions, daemon and an update badge from the channel's newest, without a daemon", async () => {
    const h = fakeHost();
    render(<App />);
    const rows = await projectRows();
    expect(rows).toHaveLength(2);
    expect(within(rows[0]).getByText("ue-mcp\\tests")).toBeTruthy();
    expect(within(rows[1]).getByText("ue-mcp-release\\tests")).toBeTruthy();
    await waitFor(() => expect(within(rows[0]).getByText("Update available")).toBeTruthy());
    expect(within(rows[0]).getByText("Daemon stopped")).toBeTruthy();
    // The versions are folded away under one Versions toggle, closed by default.
    const fold = rows[0].querySelector("details.app-versions-fold") as HTMLDetailsElement;
    expect(fold.open).toBe(false);
    expect(fold.querySelector("summary")?.textContent).toBe("Versions");
    expect(fold.textContent).toContain("Studio 0.1.34");
    expect(fold.textContent).toContain("Editor plugin 0.1.8");
    expect(h.daemon).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Updates" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Daemons" })).toBeNull();
  });

  it("opens a project's detail with what Update installs, and runs ue-mcp update for a project without Studio", async () => {
    const h = fakeHost();
    render(<App />);
    const rows = await projectRows();
    fireEvent.click(within(rows[1]).getByTitle("Details for ue_mcp"));
    await screen.findByText("What Update installs");
    expect(screen.getByText(/The bridge plugin from ue-mcp 1\.4\.14/)).toBeTruthy();
    expect(screen.getByText("Runs ue-mcp update --apply-only for ue_mcp.")).toBeTruthy();
    await screen.findByText(/listening on 127\.0\.0\.1/);
    fireEvent.click(screen.getByRole("button", { name: "Update" }));
    await waitFor(() => expect(h.updatebridge).toHaveBeenCalledWith({ uproject: bare.uproject, version: "1.4.14" }));
    await screen.findByText("The bridge plugin is updated");
  });

  it("View Updates on a project without Studio opens its detail, where Update is", async () => {
    fakeHost();
    render(<App />);
    const rows = await projectRows();
    await waitFor(() => expect(within(rows[1]).getByRole("button", { name: "View Updates" })).toBeTruthy());
    fireEvent.click(within(rows[1]).getByRole("button", { name: "View Updates" }));
    await screen.findByText("What Update installs");
    expect(screen.getByRole("button", { name: "Update" })).toBeTruthy();
  });

  it("hands a Studio project's update to its Studio while its daemon runs", async () => {
    const h = fakeHost({ live: STUDIO_LIVE });
    render(<App />);
    const rows = await projectRows();
    await waitFor(() => expect(within(rows[0]).getByRole("button", { name: "View Updates" })).toBeTruthy());
    fireEvent.click(within(rows[0]).getByRole("button", { name: "View Updates" }));
    await waitFor(() => expect(h.openstudio).toHaveBeenCalledWith({ key: withStudio.key, uproject: withStudio.uproject, location: "#/settings/general" }));
  });

  it("updates a Studio project whose daemon is not running without opening Studio (#363)", async () => {
    const h = fakeHost();
    render(<App />);
    const rows = await projectRows();
    await waitFor(() => expect(within(rows[0]).getByRole("button", { name: "View Updates" })).toBeTruthy());
    // View Updates opens the project's detail here, not its Studio.
    fireEvent.click(within(rows[0]).getByRole("button", { name: "View Updates" }));
    await screen.findByText("What Update installs");
    expect(screen.getByText("Runs ue-mcp update --apply-only, then ue-mcp install studio for ue_mcp. Its daemon is not running, so Studio does not open.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Update" }));
    await waitFor(() => expect(h.install).toHaveBeenCalledWith({ uproject: withStudio.uproject }));
    expect(h.updatebridge).toHaveBeenCalledWith({ uproject: withStudio.uproject, version: "1.4.14" });
    expect(h.updatebridge.mock.invocationCallOrder[0]).toBeLessThan(h.install.mock.invocationCallOrder[0]);
    expect(h.openstudio).not.toHaveBeenCalled();
    expect(h.startdaemon).not.toHaveBeenCalled();
  });

  it("does not install Studio when the bridge plugin's update failed", async () => {
    const h = fakeHost();
    h.job.mockImplementation(async () => ({ running: false, ok: false, lines: ["failed"] }));
    render(<App />);
    const rows = await projectRows();
    fireEvent.click(within(rows[0]).getByTitle("Details for ue_mcp"));
    await screen.findByText("What Update installs");
    fireEvent.click(screen.getByRole("button", { name: "Update" }));
    await waitFor(() => expect(h.updatebridge).toHaveBeenCalled());
    await screen.findByText("The bridge plugin was not updated");
    expect(h.install).not.toHaveBeenCalled();
    expect(h.openstudio).not.toHaveBeenCalled();
  });

  it("takes a Studio project's update to its Studio while Unreal has it open, even with no daemon", async () => {
    const h = fakeHost({ reports: [[{ ...withStudio, editor: { running: true, pids: [42] } }]] });
    render(<App />);
    const rows = await projectRows();
    await waitFor(() => expect(within(rows[0]).getByRole("button", { name: "View Updates" })).toBeTruthy());
    fireEvent.click(within(rows[0]).getByRole("button", { name: "View Updates" }));
    await waitFor(() => expect(h.openstudio).toHaveBeenCalled());
    expect(h.install).not.toHaveBeenCalled();
  });

  it("starts a stopped daemon, and asks again before stopping one in use", async () => {
    const h = fakeHost({ live: { [withStudio.key]: { pid: 11, port: 41001, version: "1.4.13" } }, health: JSON.stringify({ editors: [{ name: "x", connected: true }], clients: 2 }) });
    render(<App />);
    const rows = await projectRows();
    await waitFor(() => expect(within(rows[0]).getByText("Daemon running")).toBeTruthy());
    fireEvent.click(within(rows[1]).getByRole("button", { name: "Start" }));
    await waitFor(() => expect(h.startdaemon).toHaveBeenCalledWith({ uproject: bare.uproject }));
    fireEvent.click(within(rows[0]).getByRole("button", { name: "Stop" }));
    await within(rows[0]).findByText(/disconnects 1 editor connected, 2 clients/);
    expect(h.stopdaemon).not.toHaveBeenCalled();
    fireEvent.click(within(rows[0]).getByRole("button", { name: "Stop anyway" }));
    await waitFor(() => expect(h.stopdaemon).toHaveBeenCalledWith({ uproject: withStudio.uproject }));
  });

  it("reads the list again when the host says a watched file changed, and says when it was read", async () => {
    const updated = { ...withStudio, extensions: { studio: "0.1.35" } };
    const h = fakeHost({ reports: [[withStudio, bare], [updated, bare]] });
    render(<App />);
    const rows = await projectRows();
    await waitFor(() => expect(rows[0].textContent).toContain("Studio 0.1.34"));
    expect(await screen.findByText(/^Read at /)).toBeTruthy();
    window.dispatchEvent(new CustomEvent("ue-app", { detail: "changed" }));
    await waitFor(() => expect(document.querySelector(".app-list > li.app-project")!.textContent).toContain("Studio 0.1.35"));
    expect(h.report).toHaveBeenCalledTimes(2);
  });

  it("reads the list again every time the window is activated", async () => {
    const h = fakeHost();
    render(<App />);
    await projectRows();
    await waitFor(() => expect(h.report).toHaveBeenCalledTimes(1));
    window.dispatchEvent(new CustomEvent("ue-app", { detail: "focus" }));
    await waitFor(() => expect(h.report).toHaveBeenCalledTimes(2));
  });

  it("reads once more when a change lands while a read runs", async () => {
    const h = fakeHost();
    render(<App />);
    await projectRows();
    await waitFor(() => expect(h.report).toHaveBeenCalledTimes(1));
    let finish: (v: unknown) => void = () => {};
    h.report.mockImplementationOnce(() => new Promise((r) => (finish = r)) as never);
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(h.report).toHaveBeenCalledTimes(2));
    window.dispatchEvent(new CustomEvent("ue-app", { detail: "changed" }));
    finish({ ok: true, report: JSON.stringify({ version: 1, ueMcp: "1.4.13", daemonDir: "D", projects: [withStudio, bare], daemons: [] }) });
    await waitFor(() => expect(h.report).toHaveBeenCalledTimes(3));
  });

  it("after handing an update to Studio, reads the list again until the project's versions change", async () => {
    const every = WATCH_UPDATE.everyMs;
    WATCH_UPDATE.everyMs = 20;
    try {
      const updated = { ...withStudio, extensions: { studio: "0.1.35" } };
      fakeHost({ live: STUDIO_LIVE, reports: [[withStudio, bare], [withStudio, bare], [withStudio, bare], [updated, bare]] });
      render(<App />);
      const rows = await projectRows();
      await waitFor(() => expect(within(rows[0]).getByRole("button", { name: "View Updates" })).toBeTruthy());
      fireEvent.click(within(rows[0]).getByRole("button", { name: "View Updates" }));
      await screen.findByText(/Studio is running the update/);
      await waitFor(() => expect(document.querySelector(".app-list > li.app-project")!.textContent).toContain("Studio 0.1.35"));
      await waitFor(() => expect(screen.queryByText(/Studio is running the update/)).toBeNull());
    } finally {
      WATCH_UPDATE.everyMs = every;
    }
  });

  it("opens a project in its IDE, or with another from Open with..., and shows it in Explorer", async () => {
    const h = fakeHost();
    render(<App />);
    const rows = await projectRows();
    fireEvent.click(within(rows[0]).getByTitle("Details for ue_mcp"));
    const open = await screen.findByRole("button", { name: "Open in Visual Studio" });
    expect(open.getAttribute("title")).toBe("Visual Studio Community 2022. Opens ue_mcp.sln.");
    fireEvent.click(open);
    await waitFor(() => expect(h.openide).toHaveBeenCalledWith({ key: withStudio.key, uproject: withStudio.uproject }));
    fireEvent.click(screen.getByRole("button", { name: "Open ue_mcp with" }));
    const code = screen.getByRole("menuitemradio", { name: /Visual Studio Code/ });
    expect(screen.getByRole("menuitemradio", { name: /Community 2022/ }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(code);
    await waitFor(() => expect(h.openide).toHaveBeenLastCalledWith({ key: withStudio.key, uproject: withStudio.uproject, ide: "vscode", remember: "yes" }));
    fireEvent.click(screen.getByRole("button", { name: "Show in Explorer" }));
    expect(h.reveal).toHaveBeenCalledWith({ uproject: withStudio.uproject });
  });

  it("offers to generate the project files when Visual Studio has no solution, then opens it", async () => {
    const h = fakeHost({ ides: { ...IDES, solution: null }, openide: { ok: false, needsProjectFiles: true, ide: "vs:afb8a0c3", name: "Visual Studio Community 2022" } });
    render(<App />);
    const rows = await projectRows();
    fireEvent.click(within(rows[0]).getByRole("button", { name: "More for ue_mcp" }));
    const open = await within(rows[0]).findByRole("menuitem", { name: "Open in Visual Studio" });
    await waitFor(() => expect((open as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(open);
    await within(rows[0]).findByText(/has no Visual Studio solution yet/);
    expect(within(rows[0]).getByRole("button", { name: "Open folder in VS Code" })).toBeTruthy();
    h.openide.mockResolvedValue({ ok: true });
    fireEvent.click(within(rows[0]).getByRole("button", { name: "Generate project files" }));
    await waitFor(() => expect(h.projectfiles).toHaveBeenCalledWith({ uproject: withStudio.uproject }));
    await within(rows[0]).findByText("The project files are generated");
    await waitFor(() => expect(h.openide).toHaveBeenLastCalledWith({ key: withStudio.key, uproject: withStudio.uproject, ide: "vs:afb8a0c3" }));
  });

  it("adds a project from a .uproject dropped on the list, and says so for another file (#364)", async () => {
    const h = fakeHost();
    const dropproject = vi.fn(async () => ({ ok: true }));
    Object.assign(h, { dropproject });
    render(<App />);
    await projectRows();
    const screenEl = document.querySelector<HTMLElement>(".app-screen")!;
    const uproject = new File(["{}"], "Vale.uproject");
    const transfer = (files: File[]) => ({ types: ["Files"], files, dropEffect: "none" });
    fireEvent.dragOver(screenEl, { dataTransfer: transfer([uproject]) });
    expect(screen.getByText("Drop the .uproject to add its project")).toBeTruthy();
    const reads = h.report.mock.calls.length;
    fireEvent.drop(screenEl, { dataTransfer: transfer([new File(["x"], "notes.txt"), uproject]) });
    await waitFor(() => expect(dropproject).toHaveBeenCalledWith(uproject));
    await waitFor(() => expect(h.report.mock.calls.length).toBeGreaterThan(reads));
    expect(screen.queryByText("Drop the .uproject to add its project")).toBeNull();
    fireEvent.drop(screenEl, { dataTransfer: transfer([new File(["x"], "notes.txt")]) });
    expect(screen.getByText("Drop a .uproject file to add its project.")).toBeTruthy();
    expect(dropproject).toHaveBeenCalledTimes(1);
  });

  it("Update all lists who is behind on what, then updates each project in turn and reports each (#363)", async () => {
    const every = WATCH_UPDATE.everyMs;
    WATCH_UPDATE.everyMs = 20;
    try {
      const h = fakeHost({ live: STUDIO_LIVE });
      let studioDone = false;
      let bridgeDone = false;
      const now = () => [studioDone ? { ...withStudio, extensions: { studio: "0.1.35" }, ueMcp: { ...withStudio.ueMcp, bridge: { version: "1.4.14", kind: "binary" as const } }, plugins: [{ name: "UE_MCP_Studio", version: "0.1.8" }] } : withStudio, bridgeDone ? { ...bare, ueMcp: { ...bare.ueMcp, bridge: { version: "1.4.14", kind: "binary" as const } } } : bare];
      h.report.mockImplementation(async () => ({ ok: true, report: JSON.stringify({ version: 1, ueMcp: "1.4.13", daemonDir: "D", projects: now(), daemons: [] }) }));
      h.openstudio.mockImplementation(async () => ((studioDone = true), { ok: true }));
      h.updatebridge.mockImplementation(async () => ((bridgeDone = true), { ok: true, job: 7 }));
      render(<App />);
      await projectRows();
      const card = (await waitFor(() => document.querySelector<HTMLElement>(".app-update-all")!)) as HTMLElement;
      expect(within(card).getByText("2 projects are behind")).toBeTruthy();
      const cells = [...card.querySelectorAll("tbody tr")].map((r) => [...r.querySelectorAll("td")].map((c) => c.textContent));
      expect(cells).toEqual([["ue_mcp", "1.4.13 to 1.4.14", "0.1.34 to 0.1.35", "current"], ["ue_mcp", "1.4.13 to 1.4.14", "-", "-"]]);
      fireEvent.click(within(card).getByRole("button", { name: "Update all 2" }));
      await waitFor(() => expect(card.querySelectorAll(".pill.ok").length).toBe(2), { timeout: 4000 });
      expect(h.openstudio).toHaveBeenCalledWith({ key: withStudio.key, uproject: withStudio.uproject, location: "#/settings/general" });
      expect(h.updatebridge).toHaveBeenCalledWith({ uproject: bare.uproject, version: "1.4.14" });
      expect(h.openstudio.mock.invocationCallOrder[0]).toBeLessThan(h.updatebridge.mock.invocationCallOrder[0]);
      expect([...card.querySelectorAll("tbody tr td:last-child")].map((c) => c.textContent)).toEqual(["DoneUpdated.", "DoneUpdated."]);
    } finally {
      WATCH_UPDATE.everyMs = every;
    }
  });

  it("Update all updates a Studio project whose daemon is not running without opening Studio (#363)", async () => {
    const h = fakeHost();
    let bridgeDone = false;
    let studioDone = false;
    const now = () => ({
      ...withStudio,
      ...(bridgeDone ? { ueMcp: { ...withStudio.ueMcp, bridge: { version: "1.4.14", kind: "binary" as const } } } : {}),
      ...(studioDone ? { extensions: { studio: "0.1.35" } } : {}),
    });
    h.report.mockImplementation(async () => ({ ok: true, report: JSON.stringify({ version: 1, ueMcp: "1.4.13", daemonDir: "D", projects: [now()], daemons: [] }) }));
    h.updatebridge.mockImplementation(async () => ((bridgeDone = true), { ok: true, job: 7 }));
    h.install.mockImplementation(async () => ((studioDone = true), { ok: true, job: 11 }));
    render(<App />);
    await projectRows();
    const card = (await waitFor(() => document.querySelector<HTMLElement>(".app-update-all")!)) as HTMLElement;
    fireEvent.click(within(card).getByRole("button", { name: "Update" }));
    await within(card).findByText("Updated.");
    expect(h.updatebridge).toHaveBeenCalledWith({ uproject: withStudio.uproject, version: "1.4.14" });
    expect(h.install).toHaveBeenCalledWith({ uproject: withStudio.uproject });
    expect(h.openstudio).not.toHaveBeenCalled();
  });

  it("Update all skips a project without Studio while Unreal has it open, and says why", async () => {
    const open = { ...bare, editor: { running: true, pids: [42] } };
    const h = fakeHost({ reports: [[open]] });
    render(<App />);
    await projectRows();
    const card = (await waitFor(() => document.querySelector<HTMLElement>(".app-update-all")!)) as HTMLElement;
    fireEvent.click(within(card).getByRole("button", { name: "Update" }));
    await within(card).findByText("Skipped");
    expect(within(card).getByText(/Close ue_mcp in Unreal, then update it/)).toBeTruthy();
    expect(h.updatebridge).not.toHaveBeenCalled();
    fireEvent.click(within(card).getByRole("button", { name: "Dismiss" }));
    expect(within(card).queryByText("Skipped")).toBeNull();
  });

  it("shows no Updates card while the newest releases are unknown", async () => {
    const h = fakeHost();
    h.newest.mockImplementation(() => new Promise(() => {}));
    render(<App />);
    await projectRows();
    expect(document.querySelector(".app-update-all")).toBeNull();
  });

  it("shows a project's health: the editor's bridge, the last crash, and a diagnostics bundle (#367)", async () => {
    const h = fakeHost();
    const status = vi.fn(async () => ({
      ok: true,
      report: JSON.stringify({ project: { name: "ue_mcp", engine: "5.7" }, plugin: {}, problems: [], editor: { running: true, instances: [{ pid: 4242, port: 9877, state: "ready", alive: true, startedAt: "2026-12-11T00:00:00Z" }, { pid: 17, port: 9878, state: null, alive: false, startedAt: null }] } }),
    }));
    const lastcrash = vi.fn(async () => ({ ok: true, crash: { name: "UECC-Windows-1", at: "2026-12-10T20:00:00Z", message: "Assertion failed: Ptr != nullptr", dir: "C:\\work\\ue-mcp\\tests\\ue_mcp\\Saved\\Crashes\\UECC-Windows-1" } }));
    const diagnostics = vi.fn(async (_: { key: string; uproject: string; status?: string }) => ({ ok: true, path: "C:\\Users\\d\\AppData\\Local\\UE-MCP\\diagnostics\\ue-mcp-diagnostics-ue_mcp-20261211-010203.zip" }));
    const openfolder = vi.fn(async () => true);
    Object.assign(h, { status, lastcrash, diagnostics, openfolder });
    render(<App />);
    await projectRows();
    fireEvent.click(screen.getAllByTitle("Details for ue_mcp")[0]);
    const card = (await waitFor(() => document.querySelector<HTMLElement>(".app-health")!)) as HTMLElement;
    await within(card).findByText("9877");
    expect(within(card).getByText("ready")).toBeTruthy();
    expect(within(card).getByText("Gone, stale lockfile")).toBeTruthy();
    await within(card).findByText(/Assertion failed: Ptr != nullptr/);
    fireEvent.click(within(card).getByRole("button", { name: "Open the crash folder" }));
    expect(openfolder).toHaveBeenCalledWith({ path: "C:\\work\\ue-mcp\\tests\\ue_mcp\\Saved\\Crashes\\UECC-Windows-1" });
    fireEvent.click(within(card).getByRole("button", { name: "Diagnostics bundle" }));
    await within(card).findByRole("status");
    const sent = diagnostics.mock.calls[0][0];
    expect(sent.key).toBe(withStudio.key);
    expect(JSON.parse(sent.status!).editor.instances[0].port).toBe(9877);
    fireEvent.click(within(card).getByRole("button", { name: "Show in folder" }));
    expect(openfolder).toHaveBeenLastCalledWith({ path: "C:\\Users\\d\\AppData\\Local\\UE-MCP\\diagnostics" });
  });

  it("keeps the channel and UE-MCP's own update in Settings", async () => {
    fakeHost();
    render(<App initial="settings" />);
    await screen.findByRole("radiogroup", { name: "Release channel" });
    expect(screen.getByText(/Node\.js v22\.11\.0 is installed/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add project" })).toBeTruthy();
  });
});
