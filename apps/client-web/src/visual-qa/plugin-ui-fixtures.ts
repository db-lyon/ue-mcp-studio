/**
 * A plugin that ships its own UI (ue-mcp#1963), for the visual QA harness and
 * the phone's tests: a row with the plugin's display name and its Settings
 * button, and the sample settings view that button opens. The view is a tiny
 * MCP Apps page written against the wire protocol alone, so it draws in the
 * web harness's proxy stand-in (visual-qa-proxy.html) and the phone's WebView
 * alike, styled only by the host's standard CSS variables.
 */
import type { Scenario } from "./fixtures";

export const SAMPLE_VIEW_URI = "ui://sample/settings.html";

export const SAMPLE_VIEW_HTML = `<!doctype html><html><head><meta charset="utf-8"><style>
html{color-scheme:dark}
body{margin:0;padding:2px;font:var(--font-text-md-size,14px)/var(--font-text-md-line-height,1.5) var(--font-sans,system-ui);color:var(--color-text-primary,#ddd);background:transparent}
h2{margin:0 0 4px;font-size:var(--font-heading-sm-size,14px);font-weight:var(--font-weight-semibold,600)}
p{margin:0 0 12px;color:var(--color-text-secondary,#aaa)}
label{display:block;color:var(--color-text-secondary,#aaa);font-size:var(--font-text-sm-size,13px);margin-bottom:6px}
input{box-sizing:border-box;width:100%;padding:7px 9px;border:1px solid var(--color-border-primary,#555);border-radius:var(--border-radius-md,6px);background:var(--color-background-primary,#111);color:var(--color-text-primary,#ddd);font:inherit}
.row{display:flex;gap:8px;align-items:center;margin-top:10px;flex-wrap:wrap}
button{padding:6px 12px;border-radius:var(--border-radius-md,6px);border:1px solid var(--color-border-primary,#555);background:var(--color-background-tertiary,#222);color:var(--color-text-primary,#ddd);font:inherit;cursor:pointer}
button.primary{background:var(--color-ring-primary,#e8720c);border-color:var(--color-ring-primary,#e8720c);color:var(--color-background-primary,#111)}
.status{color:var(--color-text-tertiary,#888);font-size:var(--font-text-sm-size,13px)}
.status.ok{color:var(--color-text-success,#6c6)}
</style></head><body>
<h2>Sample service</h2>
<p>Paste the API key from your Sample account. It is kept on this computer.</p>
<label for="key">API key</label><input id="key" type="password" placeholder="Paste your key">
<div class="row"><button class="primary" id="save">Save key</button><button id="get">Get a key</button><span class="status" id="status">No key saved</span></div>
<script>
(function(){
  var id=0,wait={};
  function send(m){m.jsonrpc="2.0";window.parent.postMessage(m,"*")}
  function req(method,params){return new Promise(function(done){var i=++id;wait[i]=done;send({id:i,method:method,params:params})})}
  function apply(ctx){var v=ctx&&ctx.styles&&ctx.styles.variables;if(v)for(var k in v)document.documentElement.style.setProperty(k,v[k]);if(ctx&&ctx.theme)document.documentElement.style.colorScheme=ctx.theme}
  function size(){send({method:"ui/notifications/size-changed",params:{height:Math.ceil(document.body.getBoundingClientRect().height)+4}})}
  function saved(){var s=document.getElementById("status");s.textContent="Key saved";s.className="status ok";size()}
  window.addEventListener("message",function(e){
    if(e.source!==window.parent)return;
    var m=e.data;if(!m||m.jsonrpc!=="2.0")return;
    if(m.id!=null&&!m.method&&wait[m.id]){var w=wait[m.id];delete wait[m.id];w(m);return}
    if(m.method==="ui/notifications/host-context-changed")apply(m.params);
    if(m.method==="ui/resource-teardown")send({id:m.id,result:{}});
  });
  req("ui/initialize",{appInfo:{name:"sample-settings",version:"1.0.0"},appCapabilities:{},protocolVersion:"2026-01-26"}).then(function(r){
    apply(r.result&&r.result.hostContext);
    send({method:"ui/notifications/initialized",params:{}});
    size();
    req("tools/call",{name:"sample_app",arguments:{action:"auth_status",args:{}}}).then(function(a){var s=a.result&&a.result.structuredContent;if(s&&s.set)saved()});
  });
  document.getElementById("save").onclick=function(){req("tools/call",{name:"sample_app",arguments:{action:"save_key",args:{key:document.getElementById("key").value}}}).then(saved)};
  document.getElementById("get").onclick=function(){req("ui/open-link",{url:"https://example.com/get-a-key"})};
})();
</script></body></html>`;

/** The daemon with plugin views. */
const HEALTH_UI = {
  ok: true, pid: 1, version: "1.4.16-beta.11", apiVersion: 1, projectRoot: "c:/projects/studioe2e", startedAt: "2026-11-04T23:20:00Z",
  editors: [{ name: "StudioE2E", connected: true, port: 1, pid: 1, lastDisconnect: null }],
  clients: 1, inflight: 0, lastEventId: 0, extensions: [{ name: "studio", version: "dev" }], ui: "dev", features: ["checkpoints", "plugins.ui"],
};

const INSTALLED = {
  plugins: [
    { name: "ue-mcp-sample", displayName: "Sample Connector", version: "0.2.1", pinned: null, status: "ok", categories: ["sample"], problems: [] },
    { name: "pie-studio", displayName: null, version: "0.4.1", pinned: "0.4.1", status: "ok", categories: ["qa"], problems: [] },
  ],
};

const CATALOG = { plugins: [{ slug: "pie-studio", name: "PIE Studio", packageName: "pie-studio", tagline: "Record and replay play-in-editor sessions as playtests", category: "gameplay" }] };

/** GET /v1/plugins/ui, with the proxy on the page's own server in the harness (the daemon's second origin in Studio). */
const listing = (origin: string) => ({
  proxy: { origin, url: `${origin}/ui/visual-qa-proxy.html` },
  plugins: [
    {
      plugin: "ue-mcp-sample", displayName: "Sample Connector", version: "0.2.1", actionPrefix: "sample",
      views: [{ uri: SAMPLE_VIEW_URI, name: "settings.html", title: "Sample", mimeType: "text/html;profile=mcp-app", hash: "qa", prefersBorder: false, csp: { connectDomains: [], resourceDomains: [], frameDomains: [], baseUriDomains: [] }, permissions: {} }],
      buttons: [{ id: "settings", label: "Settings", view: SAMPLE_VIEW_URI }],
    },
  ],
});

const pluginUiGet: Scenario["get"] = (p, url) =>
  p === "/v1/health" ? HEALTH_UI
  : p === "/v1/plugins" ? INSTALLED
  : p === "/v1/plugins/catalog" ? CATALOG
  : p === "/v1/plugins/ui" ? listing(url.origin)
  : p === "/v1/plugins/ui/view" && url.searchParams.get("uri") === SAMPLE_VIEW_URI ? { uri: SAMPLE_VIEW_URI, mimeType: "text/html;profile=mcp-app", text: SAMPLE_VIEW_HTML, hash: "qa", _meta: { ui: { csp: {}, permissions: {} } } }
  : undefined;

/** The view's own app actions, as core answers them. */
const pluginUiPost: Scenario["post"] = (p, body) => {
  if (p !== "/v1/plugins/ui/call") return undefined;
  const b = (body ?? {}) as { action?: string };
  const set = b.action === "save_key";
  return { status: 200, body: { content: [{ type: "text", text: set ? "saved" : "not set" }], structuredContent: { set }, isError: false } };
};

export const PLUGIN_UI_SCENARIOS: Record<string, Scenario> = {
  "plugins-ui-buttons": {
    title: "Plugins with a plugin that ships its own UI: its display name, its Settings button, then Update and Remove as icons",
    hash: "#/settings/plugins",
    height: 1200,
    get: pluginUiGet,
    post: pluginUiPost,
  },
  "plugins-ui-view": {
    title: "A plugin's Settings button opened: the plugin's own settings page in a dialog, drawn in the Studio theme it was handed",
    hash: "#/settings/plugins",
    height: 1200,
    get: pluginUiGet,
    post: pluginUiPost,
    clicks: ['.plugin-ui-button'],
    waitFor: { selector: ".plugin-view-frame", timeout: 10_000 },
  },
};
