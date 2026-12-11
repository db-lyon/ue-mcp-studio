import { useEffect, useRef, useState } from "react";
import type { Machine } from "./App";
import { host, type LastCrash } from "./native";
import { BRIDGE_MODE_NAME, FIRST_BINARY_ENGINE, actionsOf, bridgeModeLine, bridgeModeOf, bridgeModes, channelLabel, defaultBridgeMode, engineBlocked, listReadAt, nameHint, running, updateHow, updateRoute, updatesOf, uptime, type BridgeMode, type MachineProject } from "./model";
import { connectedTo, installing, projectActions, useInstallReport, useWorks } from "./actions";
import { useBusy } from "./busy";
import { Busy } from "./BusyLabel";
import { Unverified } from "./Unverified";
import { DaemonChip, IdeButton, InstallProblem, WorkPanel } from "./Projects";

/** One project: its versions and updates, its daemon with the log, and its editor. */
export function ProjectDetail({ p, m, onBack }: { p: MachineProject; m: Machine; onBack: () => void }) {
  const works = useWorks();
  const work = works[p.key] ?? null;
  const busy = installing(works);
  const mine = (work?.kind === "install" || work?.kind === "update" || work?.kind === "bridge") && !!work.job?.running;
  const a = actionsOf(p, mine && work?.kind === "install", busy && !mine, m.newest?.pluginEngines);
  // The bridge's install mode: what Add Studio sets up, or what Switch reinstalls it as.
  const [bridge, setBridge] = useState<BridgeMode>(() => defaultBridgeMode(p));
  const installedMode = bridgeModeOf(p);
  useEffect(() => setBridge(defaultBridgeMode(p)), [p.key, installedMode, p.engine.version]);
  const engine = engineBlocked(p, m.newest?.pluginEngines);
  const act = projectActions(p, m, work);
  const u = updatesOf(p, m.newest);
  const route = updateRoute(u, p, m.live, m.verified);
  const hint = nameHint(p, m.report?.projects ?? []);
  const pending = (k: string) => work?.kind === k && !work.error && !work.done && !work.beforeLaunch && !work.consent;
  const [removing, run] = useBusy();
  const channel = channelLabel(m.newest?.channel ?? "stable");

  return (
    <section className="app-screen app-detail" aria-labelledby="detail-head">
      <button className="ghost small app-back" onClick={onBack}>
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M12 4.5 6.5 10l5.5 5.5" /></svg>
        All projects
      </button>
      <header className="app-head">
        <div>
          <div className="app-row-title">
            <h1 id="detail-head">{p.name}</h1>
            {hint && <span className="app-row-hint dim">{hint}</span>}
            {p.engine.version && <span className="app-engine">UE {p.engine.version}</span>}
            {m.verified ? u?.pill && <span className={`pill ${u.tone}`}>{u.pill}</span> : <Unverified m={m} what="updates" className="pill dim" />}
          </div>
          <p className="app-detail-path dim small">{p.dir}</p>
        </div>
        <div className="app-row-actions">
          {a.openStudio && (
            <button className="primary" disabled={pending("studio")} onClick={() => void act.openStudio()}>{pending("studio") ? <Busy>Opening</Busy> : "Open Studio"}</button>
          )}
          {a.addStudio && (
            <button className="primary" disabled={!!a.addBlocked} title={a.addBlocked ?? undefined} onClick={() => void act.addStudio(bridge)}>{pending("install") ? <Busy>Adding Studio</Busy> : "Add Studio"}</button>
          )}
          <button disabled={!m.verified || !!a.launchBlocked || pending("launch") || pending("rebuild")} title={!m.verified ? "Checking whether the editor is already open" : a.launchBlocked ?? undefined} onClick={() => void act.launch()}>{pending("launch") ? <Busy>Starting</Busy> : "Launch editor"}</button>
          <IdeButton p={p} act={act} work={work} />
          <button className="ghost" title={`Opens ${p.dir} with ${p.name}.uproject selected`} onClick={act.reveal}>Show in Explorer</button>
        </div>
      </header>
      {a.addStudio && !p.editor.running && !mine && !busy && engine && <p className="dim small">{engine}</p>}
      {p.ueMcp.setUp && <InstallProblem p={p} work={work} act={act} className="app-detail-work" />}
      {work && work.kind !== "update" && work.kind !== "bridge" && <div className="app-detail-work"><WorkPanel p={p} work={work} act={act} /></div>}

      <div className="app-card">
        <div className="app-card-head">
          <h2>Versions and updates</h2>
          <span className="dim small">Newest on {channel}</span>
          <span className="spacer" />
          {m.readAt !== null && <span className="dim small">{listReadAt(m.readAt)}</span>}
          <button className="ghost small" disabled={!m.newest || m.loading} onClick={() => { m.refreshNewest(); void m.refresh(); }}>{m.newest && !m.loading ? "Check again" : <Busy>Checking</Busy>}</button>
        </div>
        <table className="app-table">
          <thead>
            <tr><th>Part</th><th>Installed</th><th>Newest</th><th /></tr>
          </thead>
          <tbody>
            <UeMcpRow p={p} m={m} />
            {(u?.parts ?? []).map((x) => (
              <tr key={x.part}>
                <td>{x.name}</td>
                <td className="mono">{x.installed ?? "unknown"}</td>
                <td className="mono">{x.latest ?? (m.newest ? "not known" : "checking")}</td>
                <td>{x.available ? <span className="pill warn">Update</span> : x.latest ? <span className="pill ok">Current</span> : x.error ? <span className="dim small" title={x.error}>Not checked</span> : null}</td>
              </tr>
            ))}
            {!a.openStudio && p.ueMcp.setUp && (
              <tr><td>Studio</td><td className="dim">not added</td><td className="mono">{m.newest?.studio ?? ""}</td><td /></tr>
            )}
          </tbody>
        </table>
        {u && <p className="muted small app-card-line">{u.line}</p>}
        {m.verified && u && u.waiting.length > 0 && (
          <div className="app-installs">
            <div className="small app-installs-head">What Update installs</div>
            <ul>
              {u.waiting.map((x) => <li key={x.part} className="small">{x.installs}</li>)}
            </ul>
            <p className="dim small">{updateHow(u, p, route)}</p>
            <div className="row">
              <span className="spacer" />
              <button className="primary" disabled={(route === "ue-mcp" && p.editor.running) || (route !== "window" && busy) || pending("update")} onClick={() => void act.update()}>
                {work?.watching ? <Busy>Updating in Studio</Busy> : pending("update") ? <Busy>{route === "window" ? "Opening Studio" : "Updating"}</Busy> : route === "window" ? "Update in Studio" : "Update"}
              </button>
            </div>
          </div>
        )}
        {work?.kind === "update" && <WorkPanel p={p} work={work} act={act} />}
      </div>

      <BridgeCard p={p} act={act} work={work} mode={bridge} onMode={setBridge} busy={busy && !mine} />

      {p.ueMcp.setUp && <DaemonCard p={p} m={m} act={act} work={work} />}

      {p.ueMcp.setUp && <HealthCard p={p} m={m} />}

      <div className="app-card">
        <div className="app-card-head"><h2>Editor</h2></div>
        <div className="app-facts small">
          <span><span className="dim">State</span> {!m.verified ? <Unverified m={m} what="editor" className="" /> : p.editor.running ? `open${p.editor.pids.length ? `, pid ${p.editor.pids.join(", ")}` : ""}` : "not running"}</span>
          <span><span className="dim">Engine</span> {p.engine.version ? `UE ${p.engine.version}` : p.engine.association ?? "unknown"}</span>
          <span className="app-facts-wide"><span className="dim">Project file</span> {p.uproject}</span>
        </div>
      </div>

      <div className="row app-detail-foot">
        <span className="spacer" />
        <button className="ghost small" disabled={removing} onClick={() => void run(() => m.removeProject(p)).then((ok) => ok && onBack())}>{removing ? <Busy>Hiding</Busy> :"Hide this project"}</button>
      </div>
    </section>
  );
}

/**
 * How the bridge plugin is installed: the mode installed now, the modes this
 * project's engine can have, and Switch to reinstall it in another. Before
 * Studio is added, the mode picked here is the one Add Studio sets up.
 */
function BridgeCard({ p, act, work, mode, onMode, busy }: {
  p: MachineProject;
  act: ReturnType<typeof projectActions>;
  work: ReturnType<typeof useWorks>[string] | null;
  mode: BridgeMode;
  onMode: (m: BridgeMode) => void;
  /** Another project's install runs. */
  busy: boolean;
}) {
  const modes = bridgeModes(p);
  const now = bridgeModeOf(p);
  const switching = work?.kind === "bridge" && !!work.job?.running;
  const blocked = p.editor.running ? `Close ${p.name} in Unreal first: the bridge plugin cannot be replaced while the editor has it loaded.` : busy ? "Another install is running." : null;
  return (
    <div className="app-card">
      <div className="app-card-head">
        <h2>Bridge install</h2>
        <span className="spacer" />
        {now && <span className="dim small">Installed as {BRIDGE_MODE_NAME[now]}</span>}
      </div>
      <div className="app-modes" role="radiogroup" aria-label="Bridge install">
        {modes.map((x) => (
          <label key={x} className="app-mode small">
            <input type="radio" name={`bridge-${p.key}`} checked={mode === x} disabled={switching} onChange={() => onMode(x)} />
            <span><strong>{BRIDGE_MODE_NAME[x]}</strong> <span className="dim">{bridgeModeLine(x, p.engine.version)}</span></span>
          </label>
        ))}
      </div>
      {modes.length === 1 && (
        <p className="dim small app-card-line">Prebuilt bridges start at UE {FIRST_BINARY_ENGINE}, so {p.engine.version ? `a UE ${p.engine.version} project` : "a project whose engine is not known"} installs the source.</p>
      )}
      {p.ueMcp.setUp && now !== mode && (
        <div className="row">
          <span className="spacer" />
          <button disabled={!!blocked || switching} title={blocked ?? undefined} onClick={() => void act.switchBridge(mode)}>
            {switching ? <Busy>Reinstalling</Busy> : `Switch to ${BRIDGE_MODE_NAME[mode]}`}
          </button>
        </div>
      )}
      {work?.kind === "bridge" && <WorkPanel p={p} work={work} act={act} />}
    </div>
  );
}

/** ue-mcp itself: the daemon's version while it runs, else the one the app runs for the project, against the channel's newest. */
function UeMcpRow({ p, m }: { p: MachineProject; m: Machine }) {
  if (!p.ueMcp.setUp) return null;
  const d = running(p, m.live);
  const runs = d?.version ?? m.report?.ueMcp ?? null;
  return (
    <tr>
      <td>ue-mcp</td>
      <td className="mono">{runs ?? "unknown"}{!d && <span className="dim"> (when started)</span>}</td>
      <td className="mono">{m.newest?.ueMcp ?? (m.newest ? "not known" : "checking")}</td>
      <td><span className="dim small">{d ? "running" : "not running"}</span></td>
    </tr>
  );
}

function DaemonCard({ p, m, act, work }: { p: MachineProject; m: Machine; act: ReturnType<typeof projectActions>; work: ReturnType<typeof useWorks>[string] | null }) {
  const d = running(p, m.live);
  const [use, setUse] = useState<string | null>(null);
  useEffect(() => {
    setUse(null);
    if (d) void connectedTo(p.key).then(setUse);
  }, [p.key, d?.pid]);
  const snap = p.daemon.running && d && p.daemon.running.pid === d.pid ? p.daemon.running : null;
  return (
    <div className="app-card">
      <div className="app-card-head">
        <h2>Daemon</h2>
        <span className="spacer" />
        <DaemonChip p={p} m={m} work={work} act={act} />
      </div>
      <p className="dim small app-card-line">The ue-mcp process this project runs while Unreal, Studio or an MCP client uses it. It stops on its own after 30 minutes with nothing connected.</p>
      {d && (
        <div className="app-facts small">
          <span><span className="dim">ue-mcp</span> {d.version}</span>
          <span><span className="dim">pid</span> {d.pid}</span>
          <span><span className="dim">port</span> {d.port}</span>
          {snap && uptime(snap.startedAt) && <span><span className="dim">up</span> {uptime(snap.startedAt)}</span>}
          <span><span className="dim">connected</span> {use === null ? "checking" : use || "nothing"}</span>
        </div>
      )}
      <DaemonLog id={p.key} />
    </div>
  );
}

/**
 * Health (#367): the editor and its bridge as ue-mcp's install report sees
 * them (each instance's pid, bridge port and state, from its lockfile), the
 * newest crash Unreal wrote for the project, and one zip of the logs and
 * reports for a bug report. Nothing is said until it has been read.
 */
function HealthCard({ p, m }: { p: MachineProject; m: Machine }) {
  const report = useInstallReport(p, m.readAt);
  const [crash, setCrash] = useState<LastCrash | null | undefined>(undefined);
  const [bundle, setBundle] = useState<{ path?: string; error?: string } | null>(null);
  const [making, run] = useBusy();
  useEffect(() => {
    setCrash(undefined);
    const call = host()?.lastcrash;
    if (!call) return setCrash(null);
    void call({ uproject: p.uproject }).then((r) => setCrash(r?.ok ? r.crash ?? null : null), () => setCrash(null));
  }, [p.key, m.readAt]);
  const canBundle = !!host()?.diagnostics;
  const make = () =>
    void run(async () => {
      setBundle(null);
      const r = await host()!.diagnostics!({ key: p.key, uproject: p.uproject, ...(report ? { status: JSON.stringify(report) } : {}) });
      setBundle(r.ok ? { path: r.path } : { error: r.error ?? "The bundle was not written." });
    });
  // An older ue-mcp's report may have no editor block: nothing is known about the bridge then.
  const editor = report?.editor ?? null;
  const instances = editor?.instances ?? [];
  return (
    <div className="app-card app-health">
      <div className="app-card-head">
        <h2>Health</h2>
        <span className="spacer" />
        {canBundle && <button className="ghost small" disabled={making} onClick={make}>{making ? <Busy>Making the bundle</Busy> : "Diagnostics bundle"}</button>}
      </div>
      <div className="small app-installs-head">Editor and bridge</div>
      {!report ? (
        <p className="dim small"><Busy>Reading ue-mcp's report</Busy></p>
      ) : !editor ? (
        <p className="dim small">This project's ue-mcp does not report the editor's bridge. Update it to see it here.</p>
      ) : instances.length === 0 ? (
        <p className="dim small">{editor.running ? "Unreal is open, and its bridge has not written a lockfile yet." : "Unreal is not running this project, so no bridge is listening."}</p>
      ) : (
        <table className="app-table">
          <thead><tr><th>Editor pid</th><th>Bridge port</th><th>State</th><th>Started</th></tr></thead>
          <tbody>
            {instances.map((x) => (
              <tr key={`${x.pid}-${x.port}`}>
                <td className="mono">{x.pid}</td>
                <td className="mono">{x.port}</td>
                <td>{x.alive ? x.state ?? "running" : <span className="pill warn">Gone, stale lockfile</span>}</td>
                <td className="dim">{x.startedAt ? new Date(x.startedAt).toLocaleString() : "unknown"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="small app-installs-head">Last crash</div>
      {crash === undefined ? (
        <p className="dim small"><Busy>Looking in Saved\Crashes</Busy></p>
      ) : crash === null ? (
        <p className="dim small">{host()?.lastcrash ? "Unreal has written no crash report for this project." : "This UE-MCP Launcher is too old to read crash reports. Update it in Settings."}</p>
      ) : (
        <div className="small">
          <div>{new Date(crash.at).toLocaleString()}{crash.message ? `: ${crash.message}` : ""}</div>
          <button className="ghost small" onClick={() => void host()?.openfolder({ path: crash.dir })}>Open the crash folder</button>
        </div>
      )}
      {bundle?.path && (
        <div className="banner ok small" role="status">
          Saved {bundle.path}. It holds the daemon and editor logs, the newest crash, and ue-mcp's reports, with the daemon's token removed.{" "}
          <button className="ghost small" onClick={() => void host()?.openfolder({ path: bundle.path!.replace(/[\\/][^\\/]+$/, "") })}>Show in folder</button>
        </div>
      )}
      {bundle?.error && <div className="banner bad small" role="alert">{bundle.error}</div>}
    </div>
  );
}

/** The end of a daemon's log, read again every few seconds. */
function DaemonLog({ id }: { id: string }) {
  const [text, setText] = useState<string | null>(null);
  const box = useRef<HTMLPreElement>(null);
  const [opening, run] = useBusy();
  useEffect(() => {
    let gone = false;
    const read = () => void host()?.readlog({ key: id }).then((t) => !gone && setText(t));
    read();
    const t = setInterval(read, 3000);
    return () => {
      gone = true;
      clearInterval(t);
    };
  }, [id]);
  useEffect(() => {
    if (box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [text]);
  const lines = (text ?? "").split(/\r?\n/).slice(-200).join("\n").trim();
  return (
    <div className="app-log">
      <div className="row">
        <span className="small app-installs-head">Log</span>
        <span className="spacer" />
        {lines && <button className="ghost small" disabled={opening} onClick={() => void run(async () => host()?.openlog({ key: id }))}>{opening ? <Busy>Opening</Busy> : "Open log file"}</button>}
      </div>
      <pre ref={box} className="app-log-text" tabIndex={0} aria-label="Daemon log">{text === null ? "Reading" : lines || "No log yet: ue-mcp has not run for this project."}</pre>
    </div>
  );
}
