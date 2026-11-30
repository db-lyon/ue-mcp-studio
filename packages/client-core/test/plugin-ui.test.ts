/**
 * Plugin UI (ue-mcp-studio#503, ue-mcp#1963): reading the daemon's list, the
 * row buttons, the call rules, and the host bridge, driven from the view side
 * by the MCP Apps SDK's own App class, so the bridge is checked against the
 * standard rather than against itself.
 */
import { describe, expect, it, vi } from "vitest";
import { App } from "@modelcontextprotocol/ext-apps";
import {
  MCP_APPS_PROTOCOL,
  PluginViewBridge,
  hostStyleVariables,
  pluginLabel,
  pluginRowButtons,
  pluginUiListingOf,
  pluginUiSupported,
  proxyFrameUrl,
  viewCallOf,
  viewCsp,
  viewHostContext,
  webViewDeliver,
  webViewHtml,
  type BridgeHost,
  type HostPalette,
  type JsonRpcMessage,
  type PluginView,
} from "../src/index.js";

/** GET /v1/plugins/ui as the ue-mcp#1963 comment "First slice as built" gives it. */
const LISTING = {
  proxy: { origin: "http://127.0.0.1:53111", url: "http://127.0.0.1:53111/sandbox/app-proxy.html" },
  plugins: [
    {
      plugin: "ue-mcp-sample",
      displayName: "Sample Connector",
      version: "0.2.1",
      actionPrefix: "sample",
      views: [{ uri: "ui://sample/settings.html", name: "settings.html", title: "Sample", mimeType: "text/html;profile=mcp-app", hash: "abc", prefersBorder: true, csp: { connectDomains: [], resourceDomains: [], frameDomains: [], baseUriDomains: [] }, permissions: {} }],
      buttons: [
        { id: "settings", label: "Settings", view: "ui://sample/settings.html" },
        { id: "theirs", label: "Other", view: "ui://other/page.html" },
        { id: "missing", label: "Missing", view: "ui://sample/none.html" },
      ],
    },
  ],
};

const PALETTE: HostPalette = {
  bg: "#0c0c0b", panel: "#131312", text: "#ece9e3", muted: "#b3b0a8", dim: "#8a8985", line: "rgba(255,255,255,0.07)", lineStrong: "rgba(255,255,255,0.12)",
  accent: "#e8720c", onAccent: "#140a02", ok: "#6cc08b", warn: "#e0a43a", bad: "#e5604f", sans: "system-ui", mono: "monospace", radius: 6, radiusLg: 10,
};

describe("the plugin UI list", () => {
  it("is shown only when the daemon has the feature", () => {
    expect(pluginUiSupported({ features: ["hub", "plugins.ui"] })).toBe(true);
    expect(pluginUiSupported({ features: ["hub"] })).toBe(false);
    expect(pluginUiSupported(null)).toBe(false);
  });

  it("reads the proxy, the plugins and their buttons, dropping buttons that name another plugin's view or none", () => {
    const l = pluginUiListingOf(LISTING);
    expect(l.proxy).toEqual(LISTING.proxy);
    expect(l.plugins).toHaveLength(1);
    expect(l.plugins[0]).toMatchObject({ plugin: "ue-mcp-sample", displayName: "Sample Connector", actionPrefix: "sample" });
    expect(pluginRowButtons(l, "ue-mcp-sample").map((b) => b.id)).toEqual(["settings"]);
    expect(pluginRowButtons(l, "ue-mcp-sample")[0].view).toMatchObject({ uri: "ui://sample/settings.html", plugin: "ue-mcp-sample", prefersBorder: true, csp: {} });
    expect(pluginRowButtons(l, "nobody")).toEqual([]);
    expect(pluginUiListingOf({}).proxy).toBeNull();
  });

  it("labels a row by its display name, else its package name", () => {
    expect(pluginLabel({ name: "ue-mcp-sample", displayName: "Sample Connector" })).toBe("Sample Connector");
    expect(pluginLabel({ name: "ue-mcp-sample", displayName: null })).toBe("ue-mcp-sample");
    expect(pluginLabel({ name: "ue-mcp-sample", displayName: "  " })).toBe("ue-mcp-sample");
  });

  it("puts a declared CSP on the proxy URL and leaves the default alone", () => {
    expect(proxyFrameUrl("http://127.0.0.1:1/sandbox/app-proxy.html", {})).toBe("http://127.0.0.1:1/sandbox/app-proxy.html");
    const url = new URL(proxyFrameUrl("http://127.0.0.1:1/sandbox/app-proxy.html", { connectDomains: ["https://api.example.com"] }));
    expect(JSON.parse(url.searchParams.get("csp")!)).toEqual({ connectDomains: ["https://api.example.com"] });
  });
});

describe("a view's calls", () => {
  const uri = "ui://sample/settings.html";
  it("reach the plugin's own actions by app tool, category tool or name", () => {
    expect(viewCallOf(uri, { name: "sample_app", arguments: { action: "auth_status", args: { a: 1 } } })).toEqual({ action: "auth_status", args: { a: 1 } });
    expect(viewCallOf(uri, { name: "sample", arguments: { action: "save_key", key: "x" } })).toEqual({ action: "save_key", args: { key: "x" } });
    expect(viewCallOf(uri, { name: "sample.auth_status", arguments: { a: 1 } })).toEqual({ action: "auth_status", args: { a: 1 } });
  });
  it("are refused for another plugin or a core tool", () => {
    expect(viewCallOf(uri, { name: "other_app", arguments: { action: "x" } })).toHaveProperty("refused");
    expect(viewCallOf(uri, { name: "project", arguments: { action: "get_status" } })).toHaveProperty("refused");
    expect(viewCallOf(uri, { name: "sample", arguments: { action: "project.get_status" } })).toHaveProperty("refused");
    expect(viewCallOf(uri, { name: "sample_app", arguments: { action: "nope" } }, ["auth_status"])).toHaveProperty("refused");
  });
});

describe("the theme", () => {
  it("maps Studio's tokens onto the spec's variables, dark for Studio's palette", () => {
    const v = hostStyleVariables(PALETTE);
    expect(v["--color-background-primary"]).toBe("#0c0c0b");
    expect(v["--color-text-primary"]).toBe("#ece9e3");
    expect(v["--font-sans"]).toBe("system-ui");
    expect(v["--border-radius-md"]).toBe("6px");
    expect(viewHostContext(PALETTE, { platform: "web" }).theme).toBe("dark");
    expect(viewHostContext({ ...PALETTE, bg: "#fafafa" }, { platform: "web" }).theme).toBe("light");
  });
});

describe("the phone's page", () => {
  it("puts the CSP first in the head and escapes what it delivers", () => {
    const html = webViewHtml({ uri: "ui://sample/settings.html", html: "<!doctype html><html><head><title>x</title></head><body></body></html>", csp: {}, permissions: {} });
    expect(html.indexOf("Content-Security-Policy")).toBeLessThan(html.indexOf("<title>"));
    expect(viewCsp({})).toContain("connect-src 'none'");
    expect(webViewDeliver({ jsonrpc: "2.0", method: "m", params: { s: "</script>" } })).not.toContain("</script>");
  });
});

/** The bridge on one side, the SDK's App on the other, joined by an in-memory transport. */
function connect(o: { proxied?: boolean; call?: BridgeHost["call"]; confirm?: boolean } = {}) {
  const view: PluginView = pluginRowButtons(pluginUiListingOf(LISTING), "ue-mcp-sample")[0].view;
  const toView: Array<(m: JsonRpcMessage) => void> = [];
  const posted: JsonRpcMessage[] = [];
  const host = {
    post: vi.fn((m: JsonRpcMessage) => {
      posted.push(m);
      queueMicrotask(() => toView.forEach((f) => f(m)));
    }),
    call: vi.fn(o.call ?? (async () => ({ content: [{ type: "text", text: "ok" }], isError: false }))),
    read: vi.fn(),
    confirmLink: vi.fn(async () => o.confirm ?? false),
    openLink: vi.fn(),
    log: vi.fn(),
    resize: vi.fn(),
    requestClose: vi.fn(),
  } satisfies BridgeHost;
  const bridge = new PluginViewBridge(view, { uri: view.uri, html: "<p>view</p>", csp: {}, permissions: {} }, host, viewHostContext(PALETTE, { platform: "web" }), { proxied: !!o.proxied, teardownMs: 200 });
  const app = new App({ name: "sample-view", version: "1.0.0" }, {}, { autoResize: false });
  const transport = {
    onmessage: undefined as undefined | ((m: unknown) => void),
    onclose: undefined as undefined | (() => void),
    onerror: undefined as undefined | ((e: Error) => void),
    async start() {
      toView.push((m) => transport.onmessage?.(m));
    },
    async send(m: unknown) {
      queueMicrotask(() => bridge.receive(m));
    },
    async close() {
      transport.onclose?.();
    },
  };
  return { app, bridge, host, posted, transport };
}

describe("the host bridge, against the MCP Apps SDK", () => {
  it("initializes the view with Studio's theme and sends theme changes after", async () => {
    const { app, bridge, posted, transport } = connect();
    await app.connect(transport as never);
    expect(bridge.state).toBe("ready");
    expect(app.getHostContext()?.theme).toBe("dark");
    expect(app.getHostContext()?.styles?.variables?.["--color-background-primary"]).toBe("#0c0c0b");
    expect(app.getHostCapabilities()).toMatchObject({ openLinks: {}, serverTools: {} });
    const changed = new Promise((r) => (app.onhostcontextchanged = r));
    bridge.setContext({ styles: { variables: hostStyleVariables({ ...PALETTE, bg: "#151515" }) } });
    expect(await changed).toMatchObject({ styles: { variables: { "--color-background-primary": "#151515" } } });
    expect(posted.some((m) => m.method === "ui/notifications/host-context-changed")).toBe(true);
  });

  it("sends the page through the proxy once it is ready", () => {
    const { bridge, posted } = connect({ proxied: true });
    expect(bridge.state).toBe("proxy");
    bridge.receive({ jsonrpc: "2.0", method: "ui/notifications/sandbox-proxy-ready", params: {} });
    expect(posted[0]).toMatchObject({ method: "ui/notifications/sandbox-resource-ready", params: { html: "<p>view</p>", permissions: {} } });
    expect(bridge.state).toBe("starting");
  });

  it("forwards the view's own tool call to the call route", async () => {
    const { app, host, transport } = connect({ call: async () => ({ content: [{ type: "text", text: "saved" }], isError: false }) });
    await app.connect(transport as never);
    const r = await app.callServerTool({ name: "sample_app", arguments: { action: "save_key", args: { key: "k" } } });
    expect(host.call).toHaveBeenCalledWith("save_key", { key: "k" });
    expect(r.content[0]).toMatchObject({ text: "saved" });
  });

  it("refuses a call to another plugin before the round trip, and passes on core's refusal", async () => {
    const refusal = Object.assign(new Error("not_own_action"), { status: 403 });
    const { app, host, transport } = connect({ call: async () => Promise.reject(refusal) });
    await app.connect(transport as never);
    await expect(app.callServerTool({ name: "other_app", arguments: { action: "x" } })).rejects.toThrow(/not one of this plugin's actions/);
    expect(host.call).not.toHaveBeenCalled();
    await expect(app.callServerTool({ name: "sample_app", arguments: { action: "y" } })).rejects.toThrow(/not_own_action/);
  });

  it("asks before a link opens, and opens it only on yes", async () => {
    const no = connect({ confirm: false });
    await no.app.connect(no.transport as never);
    expect((await no.app.openLink({ url: "https://example.com/key" })).isError).toBe(true);
    expect(no.host.confirmLink).toHaveBeenCalledWith("https://example.com/key");
    expect(no.host.openLink).not.toHaveBeenCalled();
    const yes = connect({ confirm: true });
    await yes.app.connect(yes.transport as never);
    await yes.app.openLink({ url: "https://example.com/key" });
    expect(yes.host.openLink).toHaveBeenCalledWith("https://example.com/key");
    expect((await yes.app.openLink({ url: "javascript:alert(1)" })).isError).toBe(true);
  });

  it("sizes the frame, logs to diagnostics, and refuses other plugins' resources", async () => {
    const { app, host, transport } = connect();
    await app.connect(transport as never);
    await app.sendSizeChanged({ height: 321.4 });
    await app.sendLog({ level: "warning", data: "slow" });
    await new Promise((r) => setTimeout(r, 0));
    expect(host.resize).toHaveBeenCalledWith(322);
    expect(host.log).toHaveBeenCalledWith("warning", "slow", undefined);
    await expect(app.readServerResource({ uri: "ui://other/page.html" })).rejects.toThrow(/not one of this plugin's pages/);
    const own = await app.readServerResource({ uri: "ui://sample/settings.html" });
    expect(own.contents[0]).toMatchObject({ mimeType: "text/html;profile=mcp-app", text: "<p>view</p>" });
  });

  it("tears the view down on close and answers nothing after", async () => {
    const { app, bridge, host, posted, transport } = connect();
    const teardown = vi.fn(() => ({}));
    app.onteardown = teardown;
    await app.connect(transport as never);
    expect(MCP_APPS_PROTOCOL).toBe("2026-01-26");
    await bridge.teardown();
    expect(teardown).toHaveBeenCalled();
    expect(bridge.state).toBe("closed");
    const before = posted.length;
    bridge.receive({ jsonrpc: "2.0", id: 99, method: "ping" });
    expect(posted.length).toBe(before);
    void host;
  });
});
