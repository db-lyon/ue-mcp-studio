/**
 * A plugin's own view (an MCP Apps view, ue-mcp#1963) in a dialog, opened from
 * a button the plugin adds to its row under Settings > Plugins. The view runs
 * in an iframe on the daemon's sandbox proxy origin, never this page's, and
 * talks only through client-core's PluginViewBridge. Closing the dialog tears
 * the view down first. Nothing here knows any one plugin.
 */
import { useEffect, useRef, useState } from "react";
import {
  PLUGIN_UI_COPY,
  PluginViewBridge,
  VIEW_START_HEIGHT,
  proxyFrameUrl,
  viewHostContext,
  type BridgeState,
  type HostPalette,
  type PluginButton,
  type PluginUiListing,
  type PluginViewResource,
} from "@ue-mcp-studio/client-core";
import { api } from "../api";
import { recordDiag } from "../diag";
import { inEditor, openExternal } from "../native";
import { Sheet } from "./settings/controls";

/** Studio's tokens as the page draws them now, for the view's theme. */
export function pagePalette(root: HTMLElement = document.documentElement): HostPalette {
  const s = getComputedStyle(root);
  const v = (name: string, fallback: string) => s.getPropertyValue(name).trim() || fallback;
  const px = (name: string, fallback: number) => parseFloat(s.getPropertyValue(name)) || fallback;
  return {
    bg: v("--bg", "#0c0c0b"),
    panel: v("--panel", "#131312"),
    panel2: v("--panel-2", v("--panel", "#131312")),
    text: v("--text", "#ece9e3"),
    muted: v("--muted", "#b3b0a8"),
    dim: v("--dim", "#8a8985"),
    line: v("--line", "rgba(255, 255, 255, 0.07)"),
    lineStrong: v("--line-strong", "rgba(255, 255, 255, 0.12)"),
    accent: v("--accent", "#e8720c"),
    onAccent: v("--on-accent", "#140a02"),
    ok: v("--ok", "#6cc08b"),
    warn: v("--warn", "#e0a43a"),
    bad: v("--bad", "#e5604f"),
    sans: v("--sans", "system-ui, sans-serif"),
    mono: v("--mono", "ui-monospace, monospace"),
    radius: px("--radius", 6),
    radiusLg: px("--radius-lg", 10),
  };
}

const locale = () => (typeof navigator !== "undefined" ? navigator.language : undefined);
const timeZone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return undefined;
  }
};

/** The dialog: the plugin's name as its title, the view below. */
export function PluginViewDialog({ plugin, button, proxy, onClose }: { plugin: string; button: PluginButton; proxy: PluginUiListing["proxy"]; onClose: () => void }) {
  const bridge = useRef<PluginViewBridge | null>(null);
  const [closing, setClosing] = useState(false);
  const close = () => {
    if (closing) return;
    setClosing(true);
    void (bridge.current?.teardown() ?? Promise.resolve()).finally(onClose);
  };
  return (
    <Sheet title={`${plugin}: ${button.label}`} onClose={close}>
      <div className="plugin-view-body">
        <PluginViewFrame plugin={plugin} button={button} proxy={proxy} bridgeRef={bridge} onRequestClose={close} />
      </div>
    </Sheet>
  );
}

/**
 * One view through the sandbox proxy. Loads the page, frames the proxy, hands
 * the view's messages to the bridge, and follows the page's theme.
 */
export function PluginViewFrame({ plugin, button, proxy, bridgeRef, onRequestClose }: {
  plugin: string;
  button: PluginButton;
  proxy: PluginUiListing["proxy"];
  bridgeRef: { current: PluginViewBridge | null };
  onRequestClose: () => void;
}) {
  const frame = useRef<HTMLIFrameElement | null>(null);
  const [resource, setResource] = useState<PluginViewResource | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [state, setState] = useState<BridgeState>("proxy");
  const [height, setHeight] = useState(VIEW_START_HEIGHT);
  const [ask, setAsk] = useState<{ url: string; answer: (yes: boolean) => void } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const view = button.view;

  useEffect(() => {
    let live = true;
    setError(null);
    setResource(null);
    api.pluginUi.view(view).then((r) => live && setResource(r), (e: Error) => live && setError(PLUGIN_UI_COPY.loadFailed(plugin, e.message)));
    return () => {
      live = false;
    };
  }, [view.uri, attempt]);

  useEffect(() => {
    if (!resource || !proxy) return;
    const target = () => frame.current?.contentWindow ?? null;
    const bridge = new PluginViewBridge(view, resource, {
      post: (m) => target()?.postMessage(m, proxy.origin),
      call: (action, args) => api.pluginUi.call(view.uri, action, args),
      read: () => Promise.reject(new Error(PLUGIN_UI_COPY.notOwnResource(""))),
      confirmLink: (url) => new Promise<boolean>((answer) => setAsk({ url, answer })),
      openLink: openExternal,
      log: (level, data, logger) => recordDiag("plugin-ui.log", { plugin, view: view.uri, level, data, ...(logger ? { logger } : {}) }),
      resize: setHeight,
      requestClose: onRequestClose,
      onState: setState,
    }, viewHostContext(pagePalette(), { platform: inEditor() ? "desktop" : "web", width: frame.current?.clientWidth, locale: locale(), timeZone: timeZone() }), { proxied: true });
    bridgeRef.current = bridge;
    setState(bridge.state);
    const onMessage = (e: MessageEvent) => {
      if (e.source !== target() || e.origin !== proxy.origin) return;
      bridge.receive(e.data);
    };
    window.addEventListener("message", onMessage);
    // The page's theme changes with data-theme, and the editor theme's colors with the root's style.
    const observer = new MutationObserver(() => {
      const ctx = viewHostContext(pagePalette(), { platform: inEditor() ? "desktop" : "web" });
      bridge.setContext({ theme: ctx.theme, styles: ctx.styles });
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "style"] });
    return () => {
      window.removeEventListener("message", onMessage);
      observer.disconnect();
      // Unmounted without Close (the page went away): tell the view, it goes with the frame.
      void bridge.teardown();
      if (bridgeRef.current === bridge) bridgeRef.current = null;
    };
  }, [resource, proxy?.url]);

  const answer = (yes: boolean) => {
    ask?.answer(yes);
    setAsk(null);
  };

  if (!proxy) return <p className="muted">{PLUGIN_UI_COPY.noSandbox}</p>;
  if (error) {
    return (
      <div className="banner bad" role="alert">
        {error} <button onClick={() => setAttempt((n) => n + 1)}>{PLUGIN_UI_COPY.retry}</button>
      </div>
    );
  }
  return (
    <div className="plugin-view">
      {ask && (
        <div className="banner warn plugin-view-link" role="alertdialog" aria-label={PLUGIN_UI_COPY.linkAsk(plugin)}>
          <span>{PLUGIN_UI_COPY.linkAsk(plugin)} <code className="plugin-view-url">{ask.url}</code></span>
          <span className="row">
            <button className="primary" onClick={() => answer(true)}>{PLUGIN_UI_COPY.linkOpen}</button>
            <button onClick={() => answer(false)}>{PLUGIN_UI_COPY.linkCancel}</button>
          </span>
        </div>
      )}
      {state !== "ready" && <p className="muted small" role="status">{PLUGIN_UI_COPY.loading}</p>}
      {resource && (
        <iframe
          ref={frame}
          title={`${plugin}: ${button.label}`}
          className={`plugin-view-frame ${view.prefersBorder ? "bordered" : ""}`}
          src={proxyFrameUrl(proxy.url, resource.csp)}
          sandbox="allow-scripts allow-same-origin allow-forms"
          referrerPolicy="origin"
          style={{ height }}
        />
      )}
    </div>
  );
}
