/**
 * A plugin's own buttons on its row and the view one opens in a sheet
 * (ue-mcp#1963), as a paired phone draws them: in a WebView with the bridge
 * shim, against the web harness's daemon for the plugin UI scenarios, through
 * the computer's paired-client rules.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen } from "@testing-library/react";
import { WEBVIEW_BRIDGE_SHIM } from "@ue-mcp-studio/client-core";
import { PluginsScreen } from "../src/screens/plugins/PluginsScreen";
import { webViews } from "./mocks/webview";
import { renderArea, settled } from "./area-b";
import { SAMPLE_VIEW_URI } from "../../client-web/src/visual-qa/plugin-ui-fixtures";

/** Every message the app handed the view, read back from the scripts it injected. */
function delivered(): Array<Record<string, unknown>> {
  return webViews[0].injected.map((s) => JSON.parse(/__mcpAppDeliver\((.*)\); true;$/s.exec(s)![1]));
}

/** A message from the view, as the WebView's native channel delivers it. */
async function fromView(m: Record<string, unknown>) {
  await act(async () => {
    webViews[0].props.onMessage?.({ nativeEvent: { data: JSON.stringify({ jsonrpc: "2.0", ...m }) } });
    await new Promise((r) => setTimeout(r, 0));
  });
  await settled(2);
}

async function openView() {
  const area = renderArea("plugins-ui-buttons", (d) => <PluginsScreen daemon={d} />);
  await settled();
  fireEvent.click(screen.getByLabelText("Settings"));
  await settled();
  expect(webViews).toHaveLength(1);
  await fromView({ id: 1, method: "ui/initialize", params: { appInfo: { name: "sample", version: "1" }, appCapabilities: {}, protocolVersion: "2026-01-26" } });
  await fromView({ method: "ui/notifications/initialized", params: {} });
  return area;
}

afterEach(() => vi.restoreAllMocks());

describe("a plugin's row buttons on the phone", () => {
  it("show the display name and the plugin's Settings button", async () => {
    renderArea("plugins-ui-buttons", (d) => <PluginsScreen daemon={d} />);
    await settled();
    expect(screen.getByText("Sample Connector")).toBeTruthy();
    expect(screen.getByText("pie-studio")).toBeTruthy();
    expect(screen.getAllByLabelText("Settings")).toHaveLength(1);
  });

  it("are left out on an older daemon, which is never asked for plugin views", async () => {
    const { sent } = renderArea("plugins-remote", (d) => <PluginsScreen daemon={d} />);
    await settled();
    expect(screen.queryByLabelText("Settings")).toBeNull();
    expect(sent.some((s) => s.path.startsWith("/v1/plugins/ui"))).toBe(false);
  });
});

describe("a plugin's view on the phone", () => {
  it("mounts in a WebView with its CSP and the shim, and is handed the app's theme", async () => {
    await openView();
    const { props } = webViews[0];
    expect(props.injectedJavaScriptBeforeContentLoaded).toBe(WEBVIEW_BRIDGE_SHIM);
    expect(props.source.html).toMatch(/^<!doctype html><html><head><meta http-equiv="Content-Security-Policy"/);
    expect(props.source.html).toContain("Sample service");
    expect(props.onShouldStartLoadWithRequest).toBeTypeOf("function");
    expect((props.onShouldStartLoadWithRequest as (r: { url: string }) => boolean)({ url: "https://example.com" })).toBe(false);
    expect(props.allowFileAccess).toBe(false);
    const init = delivered().find((m) => m.id === 1) as { result: { hostContext: Record<string, unknown> } };
    expect(init.result.hostContext).toMatchObject({ theme: "dark", platform: "mobile", styles: { variables: { "--color-background-primary": "#0c0c0b" } } });
  });

  it("sends its own call to the call route and refuses another plugin's", async () => {
    const { writes } = await openView();
    await fromView({ id: 2, method: "tools/call", params: { name: "sample_app", arguments: { action: "save_key", args: { key: "k" } } } });
    expect(writes()).toEqual([expect.objectContaining({ method: "POST", path: "/v1/plugins/ui/call", json: { uri: SAMPLE_VIEW_URI, action: "save_key", args: { key: "k" } }, status: 200 })]);
    expect(delivered().find((m) => m.id === 2)).toMatchObject({ result: { structuredContent: { set: true } } });
    await fromView({ id: 3, method: "tools/call", params: { name: "other_app", arguments: { action: "steal" } } });
    expect(writes()).toHaveLength(1);
    expect(delivered().find((m) => m.id === 3)).toMatchObject({ error: { message: expect.stringMatching(/not one of this plugin's actions/) } });
  });

  it("asks before opening a link", async () => {
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    await openView();
    await fromView({ id: 4, method: "ui/open-link", params: { url: "https://example.com/get-a-key" } });
    expect(open).not.toHaveBeenCalled();
    expect(screen.getByText("https://example.com/get-a-key")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Open page"));
    await settled();
    expect(open).toHaveBeenCalled();
    expect(delivered().find((m) => m.id === 4)).toMatchObject({ result: {} });
  });

  it("tears the view down when the sheet closes", async () => {
    await openView();
    fireEvent.click(screen.getAllByLabelText("Close").at(-1)!);
    await settled(2);
    const teardown = delivered().find((m) => m.method === "ui/resource-teardown");
    expect(teardown).toBeTruthy();
    await fromView({ id: teardown!.id, result: {} });
    await settled();
    expect(webViews).toHaveLength(0);
  });
});
