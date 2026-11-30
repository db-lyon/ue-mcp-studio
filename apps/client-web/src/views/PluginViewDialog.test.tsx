// @vitest-environment jsdom
/**
 * A plugin's own buttons on its installed row and the view one opens in a
 * dialog (ue-mcp#1963), with the daemon mocked and the sandbox proxy played by
 * the test: it posts what the proxy relays from a sample MCP Apps view.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const m = vi.hoisted(() => ({
  plugins: vi.fn(),
  pluginCatalog: vi.fn(),
  installPlugin: vi.fn(),
  updatePlugin: vi.fn(),
  uninstallPlugin: vi.fn(),
  shutdownDaemon: vi.fn(),
  askComputer: vi.fn(),
  pluginUi: { list: vi.fn(), view: vi.fn(), call: vi.fn() },
}));
vi.mock("../api", async () => {
  class ApiError extends Error {
    constructor(readonly status: number, message: string) {
      super(message);
    }
  }
  return { api: m, ApiError };
});
import { pluginUiListingOf } from "@ue-mcp-studio/client-core";
import { PluginsView } from "./Plugins";

const PROXY = { origin: "http://127.0.0.1:53111", url: "http://127.0.0.1:53111/sandbox/app-proxy.html" };
const URI = "ui://sample/settings.html";
/** A sample view's page: what a plugin built with the MCP Apps SDK ships. */
const VIEW_HTML = "<!doctype html><html><head><script type=\"module\">import { App } from \"./app.js\"; new App({ name: \"sample\", version: \"1\" }).connect();</script></head><body>Sample settings</body></html>";
const LISTING = pluginUiListingOf({
  proxy: PROXY,
  plugins: [{ plugin: "ue-mcp-sample", displayName: "Sample Connector", version: "0.2.1", actionPrefix: "sample", views: [{ uri: URI, name: "settings.html", hash: "h", csp: {}, permissions: {} }], buttons: [{ id: "settings", label: "Settings", view: URI }] }],
});
const ROW = { name: "ue-mcp-sample", displayName: "Sample Connector", version: "0.2.1", pinned: null, status: "ok", categories: ["sample"], problems: [] };
const health = (features: string[]) => ({ events: [], health: { features, editors: [], extensions: [], version: "1.4.16" }, streaming: true, error: null }) as never;

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function setup() {
  m.plugins.mockResolvedValue({ plugins: [ROW] });
  m.pluginCatalog.mockResolvedValue({ plugins: [] });
  m.pluginUi.list.mockResolvedValue(LISTING);
  m.pluginUi.view.mockResolvedValue({ uri: URI, html: VIEW_HTML, csp: {}, permissions: {} });
}

/** Open the dialog and play the proxy: ready, then the view initializes. Returns what Studio posted to the frame. */
async function openView() {
  setup();
  render(<PluginsView daemon={health(["plugins.ui"])} remote={false} />);
  fireEvent.click(await screen.findByRole("button", { name: "Settings" }));
  const frame = (await screen.findByTitle("Sample Connector: Settings")) as HTMLIFrameElement;
  const win = frame.contentWindow!;
  const posted: Array<Record<string, unknown>> = [];
  vi.spyOn(win, "postMessage").mockImplementation(((msg: Record<string, unknown>) => void posted.push(msg)) as never);
  const fromView = async (data: unknown) => act(async () => {
    window.dispatchEvent(new MessageEvent("message", { data, origin: PROXY.origin, source: win }));
    await new Promise((r) => setTimeout(r, 0));
  });
  await fromView({ jsonrpc: "2.0", method: "ui/notifications/sandbox-proxy-ready", params: {} });
  await fromView({ jsonrpc: "2.0", id: 1, method: "ui/initialize", params: { appInfo: { name: "sample", version: "1" }, appCapabilities: {}, protocolVersion: "2026-01-26" } });
  await fromView({ jsonrpc: "2.0", method: "ui/notifications/initialized", params: {} });
  return { frame, posted, fromView, reply: (id: number) => posted.find((p) => p.id === id) as { result?: Record<string, unknown>; error?: { message: string } } | undefined };
}

describe("a plugin's row buttons", () => {
  it("are left out on an older daemon, and the row shows the display name", async () => {
    setup();
    render(<PluginsView daemon={health(["hub"])} remote={false} />);
    expect(await screen.findByText("Sample Connector")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Settings" })).toBeNull();
    expect(m.pluginUi.list).not.toHaveBeenCalled();
    // Update and Remove are icons named by their label.
    expect(screen.getByRole("button", { name: "Update" }).getAttribute("title")).toBe("Update");
    expect(screen.getByRole("button", { name: "Remove" }).getAttribute("title")).toBe("Remove");
  });

  it("show what the plugin declares, as text, before Update and Remove", async () => {
    setup();
    render(<PluginsView daemon={health(["plugins.ui"])} remote={false} />);
    const settings = await screen.findByRole("button", { name: "Settings" });
    expect(settings.textContent).toBe("Settings");
    const row = settings.closest(".plugin-row")!;
    const names = [...row.querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? b.textContent);
    expect(names).toEqual(["Settings", "Update", "Remove"]);
  });
});

describe("a plugin's view in the dialog", () => {
  it("mounts through the proxy and is handed Studio's theme", async () => {
    const { frame, posted, reply } = await openView();
    expect(frame.getAttribute("src")).toBe(PROXY.url);
    expect(frame.getAttribute("sandbox")).toContain("allow-scripts");
    expect(m.pluginUi.view).toHaveBeenCalledWith(expect.objectContaining({ uri: URI }));
    expect(posted[0]).toMatchObject({ method: "ui/notifications/sandbox-resource-ready", params: { html: VIEW_HTML } });
    const init = reply(1)!.result!;
    expect(init.protocolVersion).toBe("2026-01-26");
    expect(init.hostContext).toMatchObject({ theme: "dark", platform: "web", styles: { variables: { "--color-background-primary": expect.any(String) } } });
    // A theme change reaches the view.
    await act(async () => {
      document.documentElement.dataset.theme = "editor";
      document.documentElement.style.setProperty("--bg", "#151515");
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(posted.find((p) => p.method === "ui/notifications/host-context-changed")).toMatchObject({ params: { styles: { variables: { "--color-background-primary": "#151515" } } } });
    document.documentElement.style.removeProperty("--bg");
    delete document.documentElement.dataset.theme;
  });

  it("sends its own tool call to the call route and refuses another plugin's", async () => {
    m.pluginUi.call.mockResolvedValue({ content: [{ type: "text", text: "saved" }], isError: false });
    const { fromView, reply } = await openView();
    await fromView({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "sample_app", arguments: { action: "save_key", args: { key: "k" } } } });
    expect(m.pluginUi.call).toHaveBeenCalledWith(URI, "save_key", { key: "k" });
    expect(reply(2)!.result).toMatchObject({ content: [{ text: "saved" }] });
    await fromView({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "other_app", arguments: { action: "steal" } } });
    expect(m.pluginUi.call).toHaveBeenCalledTimes(1);
    expect(reply(3)!.error!.message).toMatch(/not one of this plugin's actions/);
  });

  it("asks before opening a link", async () => {
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    const { fromView, reply } = await openView();
    await fromView({ jsonrpc: "2.0", id: 4, method: "ui/open-link", params: { url: "https://example.com/get-a-key" } });
    expect(open).not.toHaveBeenCalled();
    expect(screen.getByText("https://example.com/get-a-key")).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Open page" })));
    expect(open).toHaveBeenCalledWith("https://example.com/get-a-key", "_blank", "noopener");
    await waitFor(() => expect(reply(4)!.result).toEqual({}));
  });

  it("tears the view down when the dialog closes", async () => {
    const { posted, fromView } = await openView();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    const teardown = posted.find((p) => p.method === "ui/resource-teardown");
    expect(teardown).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeTruthy();
    await fromView({ jsonrpc: "2.0", id: teardown!.id, result: {} });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("ignores messages that do not come from its proxy", async () => {
    const { posted } = await openView();
    const before = posted.length;
    await act(async () => {
      window.dispatchEvent(new MessageEvent("message", { data: { jsonrpc: "2.0", id: 9, method: "ping" }, origin: "http://evil.example", source: window }));
    });
    expect(posted.length).toBe(before);
  });
});
