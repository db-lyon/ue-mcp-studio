/**
 * A plugin's own view (an MCP Apps view, ue-mcp#1963) in a sheet, opened from a
 * button the plugin adds to its row (client-web views/PluginViewDialog.tsx).
 * The phone has no iframe origins, so the view runs in its own WebView: its
 * CSP in a meta tag ahead of the page, navigation blocked, file access off,
 * and client-core's shim mapping the view's postMessage to the app and back,
 * so the standard App class works unchanged. Closing the sheet tears the view
 * down first. Nothing here knows any one plugin.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Linking, View } from "react-native";
import { WebView as RNWebView } from "react-native-webview";
import type { ComponentType, Ref } from "react";
import {
  PLUGIN_UI_COPY,
  PluginViewBridge,
  VIEW_START_HEIGHT,
  WEBVIEW_BRIDGE_SHIM,
  pluginUiApiOver,
  viewHostContext,
  webViewDeliver,
  webViewHtml,
  type BridgeState,
  type HostPalette,
  type PluginButton,
  type PluginViewResource,
} from "@ue-mcp-studio/client-core";
import { useProjectNav } from "../../nav";
import { Banner, Button, Sheet, T, bannerText, useTheme, type Theme } from "../../ui";
import { useSheetInsets } from "../../ui/insets";

/** What the host calls on its WebView. */
interface WebViewHandle {
  injectJavaScript(script: string): void;
}
/**
 * The WebView props this host sets. react-native-webview's own props type
 * collapses to never against this React Native's types (its iOS, Android and
 * Windows prop sets intersect), so the component is typed by what is used.
 */
interface HostWebViewProps {
  ref?: Ref<WebViewHandle>;
  testID?: string;
  accessibilityLabel?: string;
  source: { html: string; baseUrl?: string };
  originWhitelist?: string[];
  injectedJavaScriptBeforeContentLoaded?: string;
  onMessage?: (e: { nativeEvent: { data: string } }) => void;
  onShouldStartLoadWithRequest?: (r: { url: string }) => boolean;
  setSupportMultipleWindows?: boolean;
  allowFileAccess?: boolean;
  allowFileAccessFromFileURLs?: boolean;
  allowUniversalAccessFromFileURLs?: boolean;
  geolocationEnabled?: boolean;
  javaScriptCanOpenWindowsAutomatically?: boolean;
  mediaCapturePermissionGrantType?: "deny";
  style?: object;
}
const WebView = RNWebView as unknown as ComponentType<HostWebViewProps>;

const FONTS: Record<string, string> = {
  jakarta: "'Plus Jakarta Sans', system-ui, sans-serif",
  roboto: "Roboto, system-ui, sans-serif",
  jetbrains: "'JetBrains Mono', ui-monospace, monospace",
  "system-mono": "ui-monospace, monospace",
  instrument: "Georgia, serif",
};

/** The app's theme as the view's palette. */
export function themePalette(t: Theme): HostPalette {
  return {
    bg: t.c.bg, panel: t.c.panel, panel2: t.c.panel2, text: t.c.text, muted: t.c.muted, dim: t.c.dim, line: t.c.line, lineStrong: t.c.lineStrong,
    accent: t.c.accent, onAccent: t.c.onAccent, ok: t.c.ok, warn: t.c.warn, bad: t.c.bad,
    sans: FONTS[t.sans] ?? "system-ui, sans-serif", mono: FONTS[t.mono] ?? "monospace",
    radius: t.radius, radiusLg: t.radiusLg, textSize: t.base.size,
  };
}

/** The sheet: the plugin's name and the button's label as its title, the view below. Close tears the view down, then the sheet goes. */
export function PluginViewSheet({ plugin, button, onClose }: { plugin: string; button: PluginButton; onClose: () => void }) {
  const bridge = useRef<PluginViewBridge | null>(null);
  const [open, setOpen] = useState(true);
  const close = () => {
    if (!open) return;
    void (bridge.current?.teardown() ?? Promise.resolve()).finally(() => {
      setOpen(false);
      onClose();
    });
  };
  return (
    <Sheet open={open} title={`${plugin}: ${button.label}`} onClose={close}>
      <PluginViewHost plugin={plugin} button={button} bridgeRef={bridge} onRequestClose={close} />
    </Sheet>
  );
}

export function PluginViewHost({ plugin, button, bridgeRef, onRequestClose }: { plugin: string; button: PluginButton; bridgeRef: { current: PluginViewBridge | null }; onRequestClose: () => void }) {
  const t = useTheme();
  const { project } = useProjectNav();
  const api = useMemo(() => pluginUiApiOver(project.transport), [project.transport]);
  const insets = useSheetInsets();
  const web = useRef<WebViewHandle | null>(null);
  const [resource, setResource] = useState<PluginViewResource | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [state, setState] = useState<BridgeState>("starting");
  const [height, setHeight] = useState(VIEW_START_HEIGHT);
  const [ask, setAsk] = useState<{ url: string; answer: (yes: boolean) => void } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const view = button.view;

  useEffect(() => {
    let live = true;
    setError(null);
    setResource(null);
    api.view(view).then((r) => live && setResource(r), (e: Error) => live && setError(PLUGIN_UI_COPY.loadFailed(plugin, e.message)));
    return () => {
      live = false;
    };
  }, [api, view.uri, attempt]);

  const bridge = useMemo(() => {
    if (!resource) return null;
    return new PluginViewBridge(view, resource, {
      post: (m) => web.current?.injectJavaScript(webViewDeliver(m)),
      call: (action, args) => api.call(view.uri, action, args),
      read: () => Promise.reject(new Error(PLUGIN_UI_COPY.notOwnResource(""))),
      confirmLink: (url) => new Promise<boolean>((answer) => setAsk({ url, answer })),
      openLink: (url) => void Linking.openURL(url),
      log: (level, data, logger) => console.info(`[plugin ${plugin}${logger ? ` ${logger}` : ""}] ${level}`, data),
      resize: setHeight,
      requestClose: onRequestClose,
      onState: setState,
    }, viewHostContext(themePalette(t), { platform: "mobile", locale: Intl.DateTimeFormat().resolvedOptions().locale, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, safeAreaInsets: { top: 0, right: 0, bottom: insets.bottom, left: 0 } }), { proxied: false });
  }, [resource]);

  useEffect(() => {
    bridgeRef.current = bridge;
    return () => {
      void bridge?.teardown();
      if (bridgeRef.current === bridge) bridgeRef.current = null;
    };
  }, [bridge]);

  // A theme change reaches the view.
  useEffect(() => {
    if (!bridge) return;
    const ctx = viewHostContext(themePalette(t), { platform: "mobile" });
    bridge.setContext({ theme: ctx.theme, styles: ctx.styles });
  }, [t, bridge]);

  const answer = (yes: boolean) => {
    ask?.answer(yes);
    setAsk(null);
  };
  const html = useMemo(() => (resource ? webViewHtml(resource) : null), [resource]);

  if (error) {
    return (
      <Banner kind="bad">
        <T style={{ color: bannerText(t, "bad") }}>{error}</T>
        <Button title={PLUGIN_UI_COPY.retry} onPress={() => setAttempt((n) => n + 1)} />
      </Banner>
    );
  }
  return (
    <View style={{ gap: 10 }}>
      {ask ? (
        <Banner kind="warn">
          <T style={{ color: bannerText(t, "warn") }}>{PLUGIN_UI_COPY.linkAsk(plugin)}</T>
          <T selectable style={{ color: bannerText(t, "warn") }}>{ask.url}</T>
          <View style={{ flexDirection: "row", gap: 10, marginTop: 6 }}>
            <Button variant="primary" title={PLUGIN_UI_COPY.linkOpen} onPress={() => answer(true)} />
            <Button title={PLUGIN_UI_COPY.linkCancel} onPress={() => answer(false)} />
          </View>
        </Banner>
      ) : null}
      {state !== "ready" ? <T accessibilityRole="text" style={{ color: t.c.muted }}>{PLUGIN_UI_COPY.loading}</T> : null}
      {html && bridge ? (
        <View style={{ height, borderWidth: view.prefersBorder ? 1 : 0, borderColor: t.c.line, borderRadius: t.radius, overflow: "hidden" }}>
          <WebView
            ref={web}
            testID="plugin-view"
            accessibilityLabel={`${plugin}: ${button.label}`}
            source={{ html, baseUrl: "about:blank" }}
            originWhitelist={["about:*"]}
            injectedJavaScriptBeforeContentLoaded={WEBVIEW_BRIDGE_SHIM}
            onMessage={(e) => bridge.receive(e.nativeEvent.data)}
            onShouldStartLoadWithRequest={(r) => r.url === "about:blank" || r.url.startsWith("about:")}
            setSupportMultipleWindows={false}
            allowFileAccess={false}
            allowFileAccessFromFileURLs={false}
            allowUniversalAccessFromFileURLs={false}
            geolocationEnabled={false}
            javaScriptCanOpenWindowsAutomatically={false}
            mediaCapturePermissionGrantType="deny"
            style={{ backgroundColor: "transparent" }}
          />
        </View>
      ) : null}
    </View>
  );
}
