import { useEffect, useMemo, useState } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  catalogDetails,
  isInstalled,
  searchCatalog,
  pluginLabel,
  pluginRowButtons,
  pluginUiSupported,
  PLUGIN_ROW_ICONS,
  PLUGIN_UI_CHANGED,
  PLUGIN_UI_COPY,
  REMOTE_PLUGINS_NOTE,
  type CatalogPlugin,
  type InstalledPlugin,
  type PluginButton,
  type PluginCommandResult,
  type PluginUiListing,
} from "@ue-mcp-studio/client-core";
import { ApiError, api } from "../api";
import { PluginViewDialog } from "./PluginViewDialog";
import { onRemotePage } from "../connection";
import { inEditor, native } from "../native";
import type { DaemonState } from "../state";
import { AskComputer } from "./remote/AskComputer";
import { readUpdates } from "./Updates";
import { startUpdate } from "./UpdateOverlay";

export { isInstalled, searchCatalog, REMOTE_PLUGINS_NOTE };

/** The way on from an old ue-mcp: update it from here, then the plugin tools load. */
export function UpdateUeMcp() {
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const go = () => {
    setBusy(true);
    setNote(null);
    readUpdates()
      .then((u) => {
        if (!u.ueMcp?.target) return setNote("No newer ue-mcp was found. Check again under Settings, General, Updates, or run npx ue-mcp@latest in the project folder.");
        startUpdate({ studio: null, ueMcp: u.ueMcp });
      })
      .catch((e: Error) => setNote(`The update check failed: ${e.message}`))
      .finally(() => setBusy(false));
  };
  return (
    <p>
      <button className="primary" disabled={busy} onClick={go}>Update ue-mcp</button>
      {note && <span className="dim small" role="status"> {note}</span>}
    </p>
  );
}

/**
 * The project's ue-mcp plugins: the installed ones, with update and remove,
 * and the registry's catalog to browse and install from. Changes load when
 * the daemon restarts, which Apply does from here. A paired browser sees the
 * same lists read only: the computer refuses it every change.
 */
export function PluginsView({ daemon, remote = onRemotePage() }: { daemon: DaemonState; remote?: boolean }) {
  const [installed, setInstalled] = useState<InstalledPlugin[] | null>(null);
  const [catalog, setCatalog] = useState<CatalogPlugin[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [unsupported, setUnsupported] = useState(false);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [working, setWorking] = useState<string | null>(null);
  const [last, setLast] = useState<{ what: string; result: PluginCommandResult } | null>(null);
  const [pending, setPending] = useState(false);
  // Plugins' own buttons and views (feature "plugins.ui"). A paired browser cannot reach the computer's sandbox origin, so it has none.
  const uiOn = !remote && pluginUiSupported(daemon.health);
  const [ui, setUi] = useState<PluginUiListing | null>(null);
  const [viewing, setViewing] = useState<{ plugin: string; button: PluginButton } | null>(null);
  const uiChanges = daemon.events.filter((e) => e.type === PLUGIN_UI_CHANGED).length;
  useEffect(() => {
    if (!uiOn) return setUi(null);
    api.pluginUi.list().then(setUi, () => setUi(null));
  }, [uiOn, uiChanges]);

  const load = () => {
    api.plugins().then((r) => setInstalled(r.plugins), (e: Error) => {
      if (e instanceof ApiError && e.status === 404) setUnsupported(true);
      else setError(e.message);
    });
    api.pluginCatalog().then((r) => setCatalog(r.plugins), (e: Error) => setError(e.message));
  };
  useEffect(load, []);
  // Another client changed the plugins: read them again.
  const changes = daemon.events.filter((e) => e.type === "plugins.changed").length;
  useEffect(() => {
    if (changes) api.plugins().then((r) => setInstalled(r.plugins), () => {});
  }, [changes]);

  const shown = useMemo(() => searchCatalog(catalog ?? [], query), [catalog, query]);

  const act = (what: string, run: () => Promise<PluginCommandResult>) => {
    setWorking(what);
    setLast(null);
    run().then((result) => {
      setLast({ what, result });
      if (result.restartRequired) setPending(true);
      load();
    }, (e: Error) => setLast({ what, result: { ok: false, exitCode: null, output: e.message, restartRequired: false } }))
      .finally(() => setWorking(null));
  };

  const apply = async () => {
    setWorking("Restarting ue-mcp");
    await api.shutdownDaemon().catch(() => {});
    // The editor starts it again and the panel reconnects to it.
    if (inEditor()) await native().startdaemon?.().catch(() => false);
    setPending(false);
    setWorking(null);
  };

  if (unsupported) {
    return (
      <section className="card">
        <h2>Plugins</h2>
        <p className="muted">Managing plugins here needs ue-mcp 1.4.0-beta.2 or later. Until then: <code>npx ue-mcp plugin install &lt;name&gt;</code> in the project folder.</p>
        {remote ? <AskComputer what="update" /> : <UpdateUeMcp />}
      </section>
    );
  }

  return (
    <div className="stack plugins">
      {error && <div className="banner bad" onClick={() => setError(null)}>{error}</div>}
      {remote && <p className="banner plugins-remote-note">{REMOTE_PLUGINS_NOTE} <AskComputer what="plugins" /></p>}
      {pending && !remote && (
        <div className="banner warn plugins-apply">
          <span>Plugin changes load when ue-mcp restarts.{!inEditor() && " Run npx ue-mcp daemon stop, then open Studio from the editor."}</span>
          {inEditor() && <button className="primary" disabled={!!working} onClick={() => void apply()}>Apply changes</button>}
        </div>
      )}
      {working && <div className="banner">{working}</div>}
      {last && (
        <details className={`banner ${last.result.ok ? "ok" : "bad"}`} open={!last.result.ok}>
          <summary>{last.what}: {last.result.ok ? "done" : "failed"}</summary>
          <pre className="output">{last.result.output || "No output."}</pre>
        </details>
      )}

      <section className="card">
        <h2>Installed</h2>
        {installed === null && <p className="muted">Loading</p>}
        {installed?.length === 0 && <p className="muted">No plugins in this project yet. Browse the catalog below.</p>}
        {installed?.map((p) => (
          <div key={p.name} className="plugin-row">
            <strong title={p.displayName ? p.name : undefined}>{pluginLabel(p)}</strong>
            <span className="dim small">{p.version ?? "not installed"}{p.pinned ? `, pinned ${p.pinned}` : ""}</span>
            <span className={`pill ${p.status === "ok" ? "ok" : "bad"}`}>{p.status}</span>
            {p.categories.length > 0 && <span className="dim small">adds {p.categories.join(", ")}</span>}
            <span className="spacer" />
            {pluginRowButtons(ui, p.name).map((b) => (
              <button key={b.id} className="plugin-ui-button" onClick={() => setViewing({ plugin: pluginLabel(p), button: b })}>{b.label}</button>
            ))}
            {!remote && (
              <>
                <IconButton label={PLUGIN_UI_COPY.update} icon={PLUGIN_ROW_ICONS.update} busy={working === `Update ${p.name}`} disabled={!!working} onClick={() => act(`Update ${p.name}`, () => api.updatePlugin(p.name))} />
                <RemoveButton disabled={!!working} onRemove={() => act(`Remove ${p.name}`, () => api.uninstallPlugin(p.name))} />
              </>
            )}
            {p.problems.length > 0 && <div className="plugin-problems dim small">{p.problems.join("; ")}</div>}
          </div>
        ))}
      </section>

      <section className="card">
        <div className="row">
          <h2>Browse</h2>
          <span className="spacer" />
          <input className="plugin-search" placeholder="Search plugins" aria-label="Search plugins" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <p className="muted small">From the ue-mcp plugin registry at plugins.ue-mcp.com.</p>
        {catalog === null && <p className="muted">Loading</p>}
        {catalog !== null && shown.length === 0 && <p className="muted">No plugin matches.</p>}
        <div className="plugin-grid">
          {shown.map((c) => {
            const have = installed ? isInstalled(c, installed) : undefined;
            const isOpen = open === c.slug;
            return (
              <article key={c.slug} className={`plugin-card ${isOpen ? "open" : ""}`}>
                <div className="row">
                  <strong>{c.name}</strong>
                  {c.category && <span className="pill">{c.category}</span>}
                  <span className="spacer" />
                  {have ? (
                    <span className="pill ok">installed</span>
                  ) : remote ? null : (
                    <button className="primary" disabled={!!working} onClick={() => act(`Install ${c.name}`, () => api.installPlugin(c.slug))}>Install</button>
                  )}
                </div>
                {c.tagline && <p className="small">{c.tagline}</p>}
                <div className="row small">
                  <button className="ghost small-button" onClick={() => setOpen(isOpen ? null : c.slug)}>{isOpen ? "Hide details" : "Details"}</button>
                  {c.repoUrl && <a href={c.repoUrl} target="_blank" rel="noreferrer">Source</a>}
                  {c.homepageUrl && <a href={c.homepageUrl} target="_blank" rel="noreferrer">Homepage</a>}
                </div>
                {isOpen && (
                  <div className="plugin-readme md">
                    <Markdown remarkPlugins={[remarkGfm]} components={{ a: ({ href, children }) => <a href={href} target="_blank" rel="noreferrer">{children}</a> }}>
                      {catalogDetails(c)}
                    </Markdown>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      </section>
      {viewing && <PluginViewDialog plugin={viewing.plugin} button={viewing.button} proxy={ui?.proxy ?? null} onClose={() => setViewing(null)} />}
    </div>
  );
}

/** An icon-only button: its label is the tooltip and the accessible name; busy shows while its action runs. */
function IconButton({ label, icon, disabled, busy = false, onClick }: { label: string; icon: string; disabled?: boolean; busy?: boolean; onClick: () => void }) {
  return (
    <button className={`icon-button plugin-row-icon ${busy ? "busy" : ""}`} title={label} aria-label={label} aria-busy={busy || undefined} disabled={disabled} onClick={onClick}>
      <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d={icon} />
      </svg>
    </button>
  );
}

/** Remove asks once more before it runs. */
function RemoveButton({ disabled, onRemove }: { disabled: boolean; onRemove: () => void }) {
  const [confirm, setConfirm] = useState(false);
  return confirm ? (
    <button className="danger-button" disabled={disabled} onClick={() => { setConfirm(false); onRemove(); }} onBlur={() => setConfirm(false)}>{PLUGIN_UI_COPY.removeConfirm}</button>
  ) : (
    <IconButton label={PLUGIN_UI_COPY.remove} icon={PLUGIN_ROW_ICONS.remove} disabled={disabled} onClick={() => setConfirm(true)} />
  );
}
