/**
 * UI that ue-mcp plugins ship as MCP Apps views (ue-mcp-studio#503, core side
 * ue-mcp#1963), shared by every client: the daemon's list of views and the
 * buttons a plugin adds to its row in the installed list, the theme a view is
 * handed, and the host side of the MCP Apps message bridge (spec 2026-01-26).
 * A button opens its view in a dialog. Studio holds nothing about any one
 * plugin; it only hosts the views and buttons plugins declare.
 *
 * No DOM and no React Native here. Each client draws the frame (a sandboxed
 * iframe on the daemon's sandbox proxy origin on the web and in the window, a
 * WebView with a postMessage shim on the phone) and passes the view's
 * messages to a PluginViewBridge, which answers them.
 */
import type { DaemonHealth } from "ue-mcp/daemon";
import { requestJson, type Transport } from "./transport.js";

/** The daemon feature, in /v1/health, that says it serves plugin views. */
export const PLUGIN_UI_FEATURE = "plugins.ui";
/** The event the daemon sends when a plugin's views change: installed, updated or removed. */
export const PLUGIN_UI_CHANGED = "plugins.ui.changed";
/** The MCP Apps spec version this host speaks. */
export const MCP_APPS_PROTOCOL = "2026-01-26";
/** The MIME type of an MCP Apps view. */
export const MCP_APP_MIME = "text/html;profile=mcp-app";

const UI_BASE = "/v1/plugins/ui";

/** Origins a view may reach, as the plugin declared them. Empty or absent means the spec's default: none. */
export interface PluginUiCsp {
  connectDomains?: string[];
  resourceDomains?: string[];
  frameDomains?: string[];
  baseUriDomains?: string[];
}

/** Device permissions a view asks for. Studio grants none in this version. */
export type PluginUiPermissions = Partial<Record<"camera" | "microphone" | "geolocation" | "clipboardWrite", Record<string, never>>>;

/** One view a plugin ships: ui://<actionPrefix>/<view>. */
export interface PluginView {
  uri: string;
  plugin: string;
  version: string | null;
  title: string | null;
  hash: string | null;
  csp: PluginUiCsp;
  permissions: PluginUiPermissions;
  prefersBorder: boolean;
}

/** A button a plugin adds to its own row in the installed list; it opens one of the plugin's views in a dialog. */
export interface PluginButton {
  id: string;
  label: string;
  view: PluginView;
}

/** One plugin's UI as GET /v1/plugins/ui lists it. */
export interface PluginUiEntry {
  plugin: string;
  displayName: string | null;
  version: string | null;
  actionPrefix: string | null;
  views: PluginView[];
  buttons: PluginButton[];
}

/** GET /v1/plugins/ui, read the way every client uses it. */
export interface PluginUiListing {
  /** The sandbox proxy page on the daemon's second origin; null when the daemon names none. */
  proxy: { url: string; origin: string } | null;
  plugins: PluginUiEntry[];
}

/** A view's page as GET /v1/plugins/ui/view answers it. */
export interface PluginViewResource {
  uri: string;
  html: string;
  csp: PluginUiCsp;
  permissions: PluginUiPermissions;
}

/** Whether the daemon serves plugin views. Without the feature nothing about plugin UI is shown. */
export function pluginUiSupported(health: Pick<DaemonHealth, "features"> | { features?: readonly string[] } | null | undefined): boolean {
  const features = (health as { features?: unknown } | null | undefined)?.features;
  return Array.isArray(features) && features.includes(PLUGIN_UI_FEATURE);
}

// ── Reading the daemon's answers ────────────────────────────────────

type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw => (v && typeof v === "object" && !Array.isArray(v) ? (v as Raw) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);
const strings = (v: unknown): string[] => arr(v).filter((s): s is string => typeof s === "string");

/** The plugin a view belongs to by its URI: ui://<actionPrefix>/<view>. */
export function viewPrefix(uri: string): string | null {
  const m = /^ui:\/\/([^/?#]+)\//i.exec(uri);
  return m ? m[1].toLowerCase() : null;
}

function cspOf(raw: unknown): PluginUiCsp {
  const c = obj(raw);
  const out: PluginUiCsp = {};
  for (const k of ["connectDomains", "resourceDomains", "frameDomains", "baseUriDomains"] as const) {
    const list = strings(c[k]);
    if (list.length) out[k] = list;
  }
  return out;
}

function permissionsOf(raw: unknown): PluginUiPermissions {
  const out: PluginUiPermissions = {};
  const names = ["camera", "microphone", "geolocation", "clipboardWrite"] as const;
  // Declared either as the spec's object ({ camera: {} }) or the manifest's list (["camera"]).
  const listed = Array.isArray(raw) ? strings(raw) : Object.keys(obj(raw));
  for (const n of names) if (listed.includes(n)) out[n] = {};
  return out;
}

function viewOf(raw: unknown, plugin?: Raw): PluginView | null {
  const v = obj(raw);
  const meta = obj(obj(v._meta).ui);
  const uri = str(v.uri);
  if (!uri || !viewPrefix(uri)) return null;
  const name = str(plugin?.plugin) ?? str(plugin?.name) ?? viewPrefix(uri)!;
  return {
    uri,
    plugin: name,
    version: str(v.version) ?? str(plugin?.version),
    title: str(v.title),
    hash: str(v.hash) ?? str(v.etag),
    csp: cspOf(v.csp ?? meta.csp),
    permissions: permissionsOf(v.permissions ?? meta.permissions),
    prefersBorder: (v.prefersBorder ?? meta.prefersBorder) === true,
  };
}

/** At most this many buttons per plugin row, as core allows. */
export const MAX_PLUGIN_BUTTONS = 4;

/** A plugin's buttons, each naming one of its own views; a button whose view is not listed or not the plugin's is dropped. */
function buttonsOf(raw: unknown, views: PluginView[], prefix: string | null, plugin?: Raw): PluginButton[] {
  const out: PluginButton[] = [];
  for (const b of arr(raw).map(obj)) {
    const id = str(b.id);
    const label = str(b.label);
    const ref = str(b.view);
    if (!id || !label || !ref) continue;
    if (prefix && viewPrefix(ref) !== prefix.toLowerCase()) continue;
    const view = views.find((v) => v.uri === ref) ?? (views.length ? null : viewOf({ uri: ref }, plugin));
    if (!view || out.some((x) => x.id === id)) continue;
    out.push({ id, label, view });
    if (out.length === MAX_PLUGIN_BUTTONS) break;
  }
  return out;
}

/** GET /v1/plugins/ui as every client reads it (shape in the ue-mcp#1963 comment "First slice as built"). */
export function pluginUiListingOf(raw: unknown): PluginUiListing {
  const r = obj(raw);
  const p = obj(r.proxy);
  const url = str(p.url) ?? str(r.proxy);
  let origin = str(p.origin);
  if (url && !origin) {
    try {
      origin = new URL(url).origin;
    } catch {
      origin = null;
    }
  }
  const plugins: PluginUiEntry[] = [];
  for (const e of arr(r.plugins).map(obj)) {
    const plugin = str(e.plugin) ?? str(e.name);
    if (!plugin || plugins.some((x) => x.plugin === plugin)) continue;
    const actionPrefix = str(e.actionPrefix);
    const views = arr(e.views).map((v) => viewOf(v, e)).filter((v): v is PluginView => !!v && (!actionPrefix || viewPrefix(v.uri) === actionPrefix.toLowerCase()));
    plugins.push({ plugin, displayName: str(e.displayName), version: str(e.version), actionPrefix, views, buttons: buttonsOf(e.buttons, views, actionPrefix, e) });
  }
  return { proxy: url && origin ? { url, origin } : null, plugins };
}

/** The name a plugin's row shows: the display name it declares, else its package name. */
export const pluginLabel = (p: { name?: string; plugin?: string; displayName?: string | null }): string => (p.displayName && p.displayName.trim()) || p.name || p.plugin || "";

/** The buttons an installed plugin's row shows, from the plugin UI list. */
export function pluginRowButtons(listing: PluginUiListing | null, name: string): PluginButton[] {
  return listing?.plugins.find((p) => p.plugin === name)?.buttons ?? [];
}

/** The proxy page for one view: its declared CSP in `?csp=` (the proxy sets it as the page's header); none means the spec default. */
export function proxyFrameUrl(proxyUrl: string, csp: PluginUiCsp): string {
  const declared = Object.values(csp).some((l) => Array.isArray(l) && l.length);
  if (!declared) return proxyUrl;
  return `${proxyUrl}${proxyUrl.includes("?") ? "&" : "?"}csp=${encodeURIComponent(JSON.stringify(csp))}`;
}

/** A view's page from GET /v1/plugins/ui/view: the HTML and its _meta.ui (read-time wins, as the spec says). */
export function pluginViewResourceOf(raw: unknown, view: PluginView): PluginViewResource {
  const r = obj(raw);
  const content = obj(arr(r.contents)[0]);
  const meta = obj(obj(r._meta ?? content._meta).ui);
  const html = str(r.html) ?? str(r.text) ?? str(content.text);
  if (!html) throw new Error(PLUGIN_UI_COPY.noPage(view.plugin));
  const csp = cspOf(r.csp ?? meta.csp);
  const permissions = permissionsOf(r.permissions ?? meta.permissions);
  return {
    uri: str(r.uri) ?? view.uri,
    html,
    csp: Object.keys(csp).length ? csp : view.csp,
    permissions: Object.keys(permissions).length ? permissions : view.permissions,
  };
}

/** The request a client makes its JSON calls with: the web page's fetch, or the phone's sealed transport. */
export type PluginUiRequest = <T>(method: string, path: string, body?: unknown) => Promise<T>;

/** The plugin UI routes (ue-mcp#1963), over a client's own request function. */
export function pluginUiApi(request: PluginUiRequest) {
  return {
    list: () => request<unknown>("GET", UI_BASE).then(pluginUiListingOf),
    view: (view: PluginView) => request<unknown>("GET", `${UI_BASE}/view?uri=${encodeURIComponent(view.uri)}`).then((r) => pluginViewResourceOf(r, view)),
    /** One call from a view. Core checks it again: the owner, `app` visibility and the access mode. */
    call: (uri: string, action: string, args: Record<string, unknown>) => request<unknown>("POST", `${UI_BASE}/call`, { uri, action, args }),
  };
}
export type PluginUiApi = ReturnType<typeof pluginUiApi>;
/** The same routes over a Transport (the phone's sealed one); a refusal throws HttpError with its status. */
export const pluginUiApiOver = (t: Transport): PluginUiApi => pluginUiApi(<T>(method: string, path: string, body?: unknown) => requestJson<T>(t, method, path, body !== undefined ? { json: body } : {}));

// ── The installed row's own buttons ─────────────────────────────────

/** Update and Remove on an installed plugin's row draw as icons (16 by 16 stroke paths), their label as the tooltip and accessible name. */
export const PLUGIN_ROW_ICONS = {
  update: "M13.5 8a5.5 5.5 0 1 1-1.6-3.9M13.5 2v3.5H10",
  remove: "M2.5 4h11M6.5 4V2.5h3V4M4 4l.7 9.5h6.6L12 4M6.8 6.5v4.5M9.2 6.5v4.5",
} as const;

// ── Theme ───────────────────────────────────────────────────────────

/** The few tokens a client draws with, which a view's theme is made from. */
export interface HostPalette {
  bg: string;
  panel: string;
  /** A raised surface (inputs, hovered rows); the panel when the client has none. */
  panel2?: string;
  text: string;
  muted: string;
  dim: string;
  line: string;
  lineStrong: string;
  accent: string;
  onAccent: string;
  ok: string;
  warn: string;
  bad: string;
  sans: string;
  mono: string;
  /** Pixels. */
  radius: number;
  radiusLg: number;
  /** Body text size and line height, in pixels and as a multiple. */
  textSize?: number;
  lineHeight?: number;
}

/** Light or dark, from the background's brightness; dark when it cannot be read (Studio's themes are dark). */
export function themeOf(bg: string): "light" | "dark" {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(bg.trim());
  const rgb = /^rgba?\(\s*(\d+)[ ,]+(\d+)[ ,]+(\d+)/i.exec(bg.trim());
  let c: number[] | null = null;
  if (hex) {
    const h = hex[1].length === 3 ? [...hex[1]].map((x) => x + x).join("") : hex[1];
    c = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  } else if (rgb) c = [rgb[1], rgb[2], rgb[3]].map(Number);
  if (!c) return "dark";
  const lum = (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255;
  return lum > 0.5 ? "light" : "dark";
}

/** Studio's tokens as the spec's standard CSS variables (styles.variables). */
export function hostStyleVariables(p: HostPalette): Record<string, string> {
  const px = (n: number) => `${n}px`;
  const size = p.textSize ?? 13.5;
  const lh = String(p.lineHeight ?? 1.55);
  const raised = p.panel2 ?? p.panel;
  return {
    "--color-background-primary": p.bg,
    "--color-background-secondary": p.panel,
    "--color-background-tertiary": raised,
    "--color-background-inverse": p.text,
    "--color-background-ghost": "transparent",
    "--color-background-info": p.panel,
    "--color-background-danger": p.panel,
    "--color-background-success": p.panel,
    "--color-background-warning": p.panel,
    "--color-background-disabled": p.panel,
    "--color-text-primary": p.text,
    "--color-text-secondary": p.muted,
    "--color-text-tertiary": p.dim,
    "--color-text-inverse": p.bg,
    "--color-text-ghost": p.dim,
    "--color-text-info": p.accent,
    "--color-text-danger": p.bad,
    "--color-text-success": p.ok,
    "--color-text-warning": p.warn,
    "--color-text-disabled": p.dim,
    "--color-border-primary": p.lineStrong,
    "--color-border-secondary": p.line,
    "--color-border-tertiary": p.line,
    "--color-border-inverse": p.text,
    "--color-border-ghost": "transparent",
    "--color-border-info": p.accent,
    "--color-border-danger": p.bad,
    "--color-border-success": p.ok,
    "--color-border-warning": p.warn,
    "--color-border-disabled": p.line,
    "--color-ring-primary": p.accent,
    "--color-ring-secondary": p.lineStrong,
    "--color-ring-inverse": p.bg,
    "--color-ring-info": p.accent,
    "--color-ring-danger": p.bad,
    "--color-ring-success": p.ok,
    "--color-ring-warning": p.warn,
    "--font-sans": p.sans,
    "--font-mono": p.mono,
    "--font-weight-normal": "400",
    "--font-weight-medium": "500",
    "--font-weight-semibold": "600",
    "--font-weight-bold": "700",
    "--font-text-xs-size": px(Math.round(size * 0.8)),
    "--font-text-sm-size": px(Math.round(size * 0.9)),
    "--font-text-md-size": px(size),
    "--font-text-lg-size": px(Math.round(size * 1.15)),
    "--font-heading-xs-size": px(Math.round(size * 0.9)),
    "--font-heading-sm-size": px(size),
    "--font-heading-md-size": px(Math.round(size * 1.2)),
    "--font-heading-lg-size": px(Math.round(size * 1.4)),
    "--font-heading-xl-size": px(Math.round(size * 1.7)),
    "--font-heading-2xl-size": px(Math.round(size * 2)),
    "--font-heading-3xl-size": px(Math.round(size * 2.4)),
    "--font-text-xs-line-height": lh,
    "--font-text-sm-line-height": lh,
    "--font-text-md-line-height": lh,
    "--font-text-lg-line-height": lh,
    "--font-heading-xs-line-height": "1.3",
    "--font-heading-sm-line-height": "1.3",
    "--font-heading-md-line-height": "1.25",
    "--font-heading-lg-line-height": "1.2",
    "--font-heading-xl-line-height": "1.15",
    "--font-heading-2xl-line-height": "1.1",
    "--font-heading-3xl-line-height": "1.1",
    "--border-radius-xs": px(Math.max(2, Math.round(p.radius / 2))),
    "--border-radius-sm": px(p.radius),
    "--border-radius-md": px(p.radius),
    "--border-radius-lg": px(p.radiusLg),
    "--border-radius-xl": px(Math.round(p.radiusLg * 1.5)),
    "--border-radius-full": "9999px",
    "--border-width-regular": "1px",
    "--shadow-hairline": `0 0 0 1px ${p.line}`,
    "--shadow-sm": "0 1px 2px rgba(0, 0, 0, 0.3)",
    "--shadow-md": "0 4px 12px -4px rgba(0, 0, 0, 0.45)",
    "--shadow-lg": "0 20px 40px -24px rgba(0, 0, 0, 0.6)",
  };
}

/** The host context a view is handed (and handed again, in part, when it changes). */
export interface HostContext {
  theme: "light" | "dark";
  styles: { variables: Record<string, string> };
  displayMode: "inline";
  availableDisplayModes: Array<"inline">;
  containerDimensions: { maxHeight?: number; width?: number; maxWidth?: number };
  locale?: string;
  timeZone?: string;
  platform: "web" | "desktop" | "mobile";
  safeAreaInsets?: { top: number; right: number; bottom: number; left: number };
  [key: string]: unknown;
}

/** The context for a view in a dialog: the theme from the client's palette, inline only, as tall as the view asks. */
export function viewHostContext(palette: HostPalette, o: { platform: HostContext["platform"]; width?: number; locale?: string; timeZone?: string; safeAreaInsets?: HostContext["safeAreaInsets"] }): HostContext {
  return {
    theme: themeOf(palette.bg),
    styles: { variables: hostStyleVariables(palette) },
    displayMode: "inline",
    availableDisplayModes: ["inline"],
    containerDimensions: o.width ? { width: Math.round(o.width) } : {},
    ...(o.locale ? { locale: o.locale } : {}),
    ...(o.timeZone ? { timeZone: o.timeZone } : {}),
    platform: o.platform,
    ...(o.safeAreaInsets ? { safeAreaInsets: o.safeAreaInsets } : {}),
  };
}

/** The tallest a view grows to before the dialog scrolls it, and the height it starts at. */
export const VIEW_MAX_HEIGHT = 4000;
export const VIEW_START_HEIGHT = 160;
/** A height a view asked for, held to what a dialog shows. */
export const clampViewHeight = (h: unknown, max = VIEW_MAX_HEIGHT): number | null =>
  typeof h === "number" && Number.isFinite(h) && h >= 0 ? Math.min(Math.ceil(h), max) : null;

// ── The message bridge ──────────────────────────────────────────────

type Id = string | number;
export interface JsonRpcMessage {
  jsonrpc: "2.0";
  id?: Id;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

/** JSON-RPC error codes the bridge answers with. */
export const BRIDGE_ERRORS = { methodNotFound: -32601, invalidParams: -32602, internal: -32603, refused: -32001 } as const;

/** A tool call a view made, as the daemon's call route takes it. */
export interface ViewCall {
  action: string;
  args: Record<string, unknown>;
}

/**
 * A view's `tools/call` as an action of the plugin that owns the view, or the
 * reason it is refused. The view names the plugin's category tool (`<prefix>`
 * with `action`), its app tool (`<prefix>_app` with `action` and `args`), or
 * the action itself (`<prefix>.<action>` or `<prefix>_<action>`). Anything
 * reaching another plugin or a core tool is refused here, before core checks
 * the same again.
 */
export function viewCallOf(uri: string, params: unknown, actions?: readonly string[]): ViewCall | { refused: string } {
  const prefix = viewPrefix(uri);
  const p = obj(params);
  const name = str(p.name);
  if (!prefix || !name) return { refused: PLUGIN_UI_COPY.badCall };
  const a = obj(p.arguments);
  const lower = name.toLowerCase();
  let action: string | null = null;
  let args: Record<string, unknown> = {};
  const fromArgs = () => {
    action = str(a.action);
    const rest = { ...a };
    delete rest.action;
    args = a.args && typeof a.args === "object" ? obj(a.args) : a.params && typeof a.params === "object" ? obj(a.params) : rest;
  };
  const ours = lower === prefix || lower.startsWith(`${prefix}_`) || lower.startsWith(`${prefix}.`);
  if (ours && (typeof a.action === "string" || lower === prefix || lower === `${prefix}_app`)) fromArgs();
  else if (ours) {
    action = name.slice(prefix.length + 1);
    args = a;
  } else return { refused: PLUGIN_UI_COPY.notOwn(name) };
  if (!action) return { refused: PLUGIN_UI_COPY.badCall };
  const act: string = action;
  // A dotted action names its category: only this plugin's own.
  if (act.includes(".") && !act.toLowerCase().startsWith(`${prefix}.`)) return { refused: PLUGIN_UI_COPY.notOwn(act) };
  const bare = act.toLowerCase().startsWith(`${prefix}.`) ? act.slice(prefix.length + 1) : act;
  if (actions && actions.length && !actions.includes(bare)) return { refused: PLUGIN_UI_COPY.notOwn(act) };
  return { action: bare, args };
}

/** The daemon's answer to a view's call as the CallToolResult the view expects. */
export function callToolResultOf(raw: unknown): Record<string, unknown> {
  const r = obj(raw);
  if (Array.isArray(r.content)) return r;
  const inner = r.result !== undefined ? r.result : raw;
  const failed = r.ok === false || r.isError === true;
  const text = typeof inner === "string" ? inner : str(r.error) ?? JSON.stringify(inner ?? null);
  const structured = inner && typeof inner === "object" && !Array.isArray(inner) ? (inner as Raw) : undefined;
  return { content: [{ type: "text", text }], ...(structured ? { structuredContent: structured } : {}), ...(failed ? { isError: true } : {}) };
}

/** What a client does for the bridge: deliver messages, reach the daemon, ask the person, size the frame. */
export interface BridgeHost {
  /** Deliver a message to the view (through the proxy on the web, the shim on the phone). */
  post(message: JsonRpcMessage): void;
  /** POST /v1/plugins/ui/call for this view. Rejects with the daemon's refusal. */
  call(action: string, args: Record<string, unknown>): Promise<unknown>;
  /** One of this plugin's ui:// resources (resources/read). */
  read(uri: string): Promise<PluginViewResource>;
  /** Ask the person before a link opens; resolves to their answer. */
  confirmLink(url: string): Promise<boolean>;
  /** Open a web page outside Studio. */
  openLink(url: string): void;
  /** A view's log line, for the diagnostics log; never the transcript. */
  log(level: string, data: unknown, logger?: string): void;
  /** The view asked for this height (already clamped). */
  resize(height: number): void;
  /** The view asked to be closed (ui/notifications/request-teardown). */
  requestClose?(): void;
  /** The bridge's state changed, for the frame's loading and failure states. */
  onState?(state: BridgeState, detail?: string): void;
}

/**
 * proxy: waiting for the sandbox proxy to say it is ready (web).
 * starting: the view is loading and has not initialized.
 * ready: initialized; host notifications flow.
 * closing: teardown sent, waiting for its answer.
 * closed: nothing more is sent or answered.
 */
export type BridgeState = "proxy" | "starting" | "ready" | "closing" | "closed";

export interface BridgeOptions {
  /** The web's sandbox proxy: the bridge sends the page once the proxy says it is ready. */
  proxied: boolean;
  /** The plugin's own actions, when the daemon listed them, to refuse others before the round trip. */
  actions?: readonly string[];
  hostVersion?: string;
  /** How long teardown waits for the view's answer. */
  teardownMs?: number;
}

const WEB_LINK = /^https?:\/\/[^/\s]/i;

/**
 * The host side of one view's MCP Apps bridge. A client hands it every
 * message the view (or its proxy) sends, and it answers through BridgeHost.
 * One bridge per mounted view; discard it after teardown.
 */
export class PluginViewBridge {
  state: BridgeState;
  private context: HostContext;
  private nextId = 1;
  private pending = new Map<Id, (m: JsonRpcMessage) => void>();
  private queued: JsonRpcMessage[] = [];

  constructor(
    readonly view: PluginView,
    readonly resource: PluginViewResource,
    private readonly host: BridgeHost,
    context: HostContext,
    private readonly options: BridgeOptions,
  ) {
    this.context = context;
    this.state = options.proxied ? "proxy" : "starting";
  }

  private set(state: BridgeState, detail?: string): void {
    if (this.state === state) return;
    this.state = state;
    this.host.onState?.(state, detail);
  }

  private send(m: Omit<JsonRpcMessage, "jsonrpc">): void {
    if (this.state === "closed") return;
    this.host.post({ jsonrpc: "2.0", ...m });
  }

  private reply(id: Id, result: unknown): void {
    this.send({ id, result: result ?? {} });
  }

  private fail(id: Id, code: number, message: string): void {
    this.send({ id, error: { code, message } });
  }

  /** A notification to the view: held until it has initialized, as the spec asks. */
  notify(method: string, params: unknown): void {
    const m: JsonRpcMessage = { jsonrpc: "2.0", method, params };
    if (this.state === "ready") this.host.post(m);
    else if (this.state !== "closing" && this.state !== "closed") this.queued.push(m);
  }

  /** The context changed (theme, width): the view is told the fields that did. */
  setContext(next: Partial<HostContext>): void {
    const changed: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(next)) if (JSON.stringify(this.context[k]) !== JSON.stringify(v)) changed[k] = v;
    if (!Object.keys(changed).length) return;
    this.context = { ...this.context, ...changed } as HostContext;
    this.notify("ui/notifications/host-context-changed", changed);
  }

  get hostContext(): HostContext {
    return this.context;
  }

  /** Every message from the view or its proxy. Anything that is not JSON-RPC 2.0 is ignored. */
  receive(raw: unknown): void {
    let m = raw;
    if (typeof m === "string") {
      try {
        m = JSON.parse(m);
      } catch {
        return;
      }
    }
    const msg = obj(m) as Partial<JsonRpcMessage>;
    if (msg.jsonrpc !== "2.0" || this.state === "closed") return;
    if (msg.method === undefined) {
      // An answer to one of ours.
      if (msg.id !== undefined) {
        const done = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        done?.(msg as JsonRpcMessage);
      }
      return;
    }
    if (msg.id === undefined) return this.onNotification(msg.method, msg.params);
    void this.onRequest(msg.id, msg.method, msg.params);
  }

  private onNotification(method: string, params: unknown): void {
    switch (method) {
      case "ui/notifications/sandbox-proxy-ready": {
        if (this.state !== "proxy") return;
        // Studio never widens what the view declared, and grants no device permission in this version.
        this.send({ method: "ui/notifications/sandbox-resource-ready", params: { html: this.resource.html, csp: this.resource.csp, permissions: {} } });
        this.set("starting");
        return;
      }
      case "ui/notifications/initialized": {
        if (this.state !== "starting") return;
        this.set("ready");
        const q = this.queued;
        this.queued = [];
        for (const m of q) this.host.post(m);
        return;
      }
      case "ui/notifications/size-changed": {
        const h = clampViewHeight(obj(params).height);
        if (h !== null) this.host.resize(h);
        return;
      }
      case "notifications/message": {
        const p = obj(params);
        this.host.log(str(p.level) ?? "info", p.data, str(p.logger) ?? undefined);
        return;
      }
      default:
        // The view asks to be closed: the dialog closes, which tears it down. Anything newer is ignored.
        if (method === "ui/notifications/request-teardown") this.host.requestClose?.();
        return;
    }
  }

  private async onRequest(id: Id, method: string, params: unknown): Promise<void> {
    try {
      switch (method) {
        case "ui/initialize": {
          if (this.state === "proxy") this.set("starting");
          return this.reply(id, {
            protocolVersion: MCP_APPS_PROTOCOL,
            hostInfo: { name: "ue-mcp-studio", version: this.options.hostVersion ?? "0" },
            hostCapabilities: { openLinks: {}, serverTools: {}, serverResources: {}, logging: {}, sandbox: { csp: this.resource.csp, permissions: {} } },
            hostContext: this.context,
          });
        }
        case "ping":
          return this.reply(id, {});
        case "tools/call": {
          const c = viewCallOf(this.view.uri, params, this.options.actions);
          if ("refused" in c) return this.fail(id, BRIDGE_ERRORS.refused, c.refused);
          let answer: unknown;
          try {
            answer = await this.host.call(c.action, c.args);
          } catch (e) {
            const status = (e as { status?: number }).status;
            const message = e instanceof Error ? e.message : String(e);
            // Core refused the call (owner, visibility, access): an error, not a tool result.
            if (status === 403 || status === 404) return this.fail(id, BRIDGE_ERRORS.refused, message);
            return this.reply(id, { content: [{ type: "text", text: message }], isError: true });
          }
          return this.reply(id, callToolResultOf(answer));
        }
        case "resources/read": {
          const uri = str(obj(params).uri);
          if (!uri || viewPrefix(uri) !== viewPrefix(this.view.uri)) return this.fail(id, BRIDGE_ERRORS.refused, PLUGIN_UI_COPY.notOwnResource(uri ?? ""));
          const r = uri === this.resource.uri ? this.resource : await this.host.read(uri);
          return this.reply(id, { contents: [{ uri: r.uri, mimeType: MCP_APP_MIME, text: r.html, _meta: { ui: { csp: r.csp, permissions: r.permissions } } }] });
        }
        case "ui/open-link": {
          const url = str(obj(params).url);
          if (!url || !WEB_LINK.test(url)) return this.reply(id, { isError: true });
          const yes = await this.host.confirmLink(url);
          if (yes && this.state !== "closed") this.host.openLink(url);
          return this.reply(id, yes ? {} : { isError: true });
        }
        case "ui/request-display-mode":
          // A dialog draws its view inline only.
          return this.reply(id, { mode: "inline" });
        default:
          return this.fail(id, BRIDGE_ERRORS.methodNotFound, PLUGIN_UI_COPY.notHere(method));
      }
    } catch (e) {
      this.fail(id, BRIDGE_ERRORS.internal, e instanceof Error ? e.message : String(e));
    }
  }

  /**
   * The person left: the view is asked to tear down (ui/resource-teardown) and
   * given `teardownMs` to answer; then nothing more is sent or answered. The
   * client removes the frame when this resolves.
   */
  async teardown(): Promise<void> {
    if (this.state === "closed" || this.state === "closing") return;
    const initialized = this.state === "ready";
    this.queued = [];
    if (!initialized) {
      this.set("closed");
      return;
    }
    this.set("closing");
    const id = `studio-${this.nextId++}`;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, this.options.teardownMs ?? 500);
      this.pending.set(id, () => {
        clearTimeout(timer);
        resolve();
      });
      this.host.post({ jsonrpc: "2.0", id, method: "ui/resource-teardown", params: {} });
    });
    this.pending.clear();
    this.set("closed");
  }
}

// ── The phone's WebView shim ────────────────────────────────────────

/**
 * Injected into the phone's WebView before the view's own scripts. A WebView
 * page is its own top window, so the view's `window.parent.postMessage` is
 * this window's: it is sent to the app instead, and the app's messages arrive
 * as `message` events whose source is the parent, which the standard App
 * class listens for. Navigation is blocked by the app, not here.
 */
export const WEBVIEW_BRIDGE_SHIM = `(function(){
  var rn = window.ReactNativeWebView;
  if (!rn || window.__mcpAppShim) return;
  window.__mcpAppShim = true;
  window.postMessage = function(message){ try { rn.postMessage(JSON.stringify(message)); } catch (e) {} };
  window.__mcpAppDeliver = function(message){ window.dispatchEvent(new MessageEvent("message", { data: message, source: window })); };
})(); true;`;

/** A `<` in the delivered JSON, written so no `</script>` can close the injected script. */
const LT_ESCAPE = String.fromCharCode(92) + "u003c";
/** The script the app runs in the WebView to hand the view one message. */
export const webViewDeliver = (message: JsonRpcMessage): string => `window.__mcpAppDeliver && window.__mcpAppDeliver(${JSON.stringify(message).replace(/</g, LT_ESCAPE)}); true;`;

const cspList = (list: string[] | undefined): string => (list && list.length ? ` ${list.join(" ")}` : "");

/**
 * The view's Content-Security-Policy as the spec builds it: its default when
 * nothing is declared, and only the declared origins otherwise. The phone puts
 * it in a meta tag ahead of the page; the web proxy applies its own.
 */
export function viewCsp(csp: PluginUiCsp): string {
  const res = cspList(csp.resourceDomains);
  return [
    "default-src 'none'",
    `script-src 'self' 'unsafe-inline'${res}`,
    `style-src 'self' 'unsafe-inline'${res}`,
    `img-src 'self' data:${res}`,
    `font-src 'self' data:${res}`,
    `media-src 'self' data:${res}`,
    `connect-src${cspList(csp.connectDomains) || " 'none'"}`,
    `frame-src${cspList(csp.frameDomains) || " 'none'"}`,
    `base-uri${cspList(csp.baseUriDomains) || " 'self'"}`,
    "object-src 'none'",
  ].join("; ");
}

/** The view's page for the phone's WebView: its CSP as the first thing in the head. */
export function webViewHtml(resource: PluginViewResource): string {
  const meta = `<meta http-equiv="Content-Security-Policy" content="${viewCsp(resource.csp).replace(/"/g, "&quot;")}">`;
  const html = resource.html;
  const head = /<head[^>]*>/i.exec(html);
  if (head) return html.slice(0, head.index + head[0].length) + meta + html.slice(head.index + head[0].length);
  const doc = /<html[^>]*>/i.exec(html);
  if (doc) return html.slice(0, doc.index + doc[0].length) + `<head>${meta}</head>` + html.slice(doc.index + doc[0].length);
  return `<!doctype html><html><head>${meta}</head><body>${html}</body></html>`;
}

// ── Copy ────────────────────────────────────────────────────────────

/** Words both clients show around a plugin's view. */
export const PLUGIN_UI_COPY = {
  update: "Update",
  remove: "Remove",
  removeConfirm: "Remove for good",
  close: "Close",
  loading: "Loading the plugin's page",
  loadFailed: (plugin: string, why: string) => `The ${plugin} plugin's page did not load: ${why}`,
  noPage: (plugin: string) => `The ${plugin} plugin sent no page.`,
  noSandbox: "This ue-mcp has no sandbox page to show a plugin's page in. Update ue-mcp to show it.",
  remoteOnly: "This page opens in Studio on the computer and in the phone app.",
  linkAsk: (plugin: string) => `The ${plugin} plugin wants to open a web page outside Studio.`,
  linkOpen: "Open page",
  linkCancel: "Cancel",
  badCall: "The plugin's page made a call Studio cannot read.",
  notOwn: (name: string) => `Refused: ${name} is not one of this plugin's actions.`,
  notOwnResource: (uri: string) => `Refused: ${uri || "that resource"} is not one of this plugin's pages.`,
  notHere: (method: string) => `${method} is not available in a plugin's dialog.`,
  retry: "Try again",
};
