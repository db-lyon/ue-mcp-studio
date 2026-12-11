import { useEffect, useRef, useState } from "react";
import type { Machine } from "./App";
import { host, type IdeInfo } from "./native";
import { beforeLaunch, consentCopy, consentHolders, type ProblemCopy } from "@ue-mcp-studio/client-core";
import { actionsOf, engineBlocked, filterProjects, ideButton, ideOpens, installedKey, listReadAt, nameHint, running, updateRoute, updatesOf, versionsOf, type MachineProject } from "./model";
import { JobOutput } from "./NodeCard";
import { useBusy } from "./busy";
import { Busy } from "./BusyLabel";
import { Unverified } from "./Unverified";
import { dismissUpdateAll, installing, projectActions, updateAll, useIdes, useInstallReport, useUpdateAll, useWorks, workTitle, type UpdateAllEntry, type Work } from "./actions";

/** A filter appears once the list is long enough to need one. */
const FILTER_FROM = 7;

/** Every project on this computer, one row each, with everything about it; a row opens the project's detail. */
export function ProjectsView({ m, onOpen }: { m: Machine; onOpen: (key: string) => void }) {
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState<string | null>(null);
  const works = useWorks();
  const projects = m.report?.projects ?? [];
  const shown = filterProjects(projects, query);
  const waiting = projects.filter((p) => updatesOf(p, m.newest)?.waiting.length).length;

  const [addBusy, run] = useBusy();
  const add = () =>
    run(async () => {
      setAdding(null);
      const r = await host()?.addproject();
      if (r && !r.ok && !r.cancelled) setAdding(r.error ?? "That project could not be added.");
      if (r?.ok) void m.refresh();
    });
  /** A .uproject dragged over the list: the drop target shows while it is held there. */
  const [dragging, setDragging] = useState(false);
  const canDrop = !!host()?.dropproject;
  const onDragOver = (e: React.DragEvent) => {
    if (!canDrop || ![...e.dataTransfer.types].includes("Files")) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    setDragging(true);
  };
  const onDrop = (e: React.DragEvent) => {
    if (!canDrop) return;
    e.preventDefault();
    setDragging(false);
    const file = [...e.dataTransfer.files].find((f) => f.name.toLowerCase().endsWith(".uproject"));
    if (!file) return setAdding("Drop a .uproject file to add its project.");
    void run(async () => {
      setAdding(null);
      const r = await host()!.dropproject!(file);
      if (!r.ok) setAdding(r.error ?? "That project could not be added.");
      else void m.refresh();
    });
  };

  return (
    <section className={`app-screen${dragging ? " app-dropping" : ""}`} aria-labelledby="projects-head" onDragOver={onDragOver} onDragLeave={(e) => e.currentTarget === e.target && setDragging(false)} onDrop={onDrop}>
      {dragging && <div className="app-drop-hint" aria-hidden="true">Drop the .uproject to add its project</div>}
      <header className="app-head">
        <div>
          <h1 id="projects-head">Projects</h1>
          {projects.length > 0 && (
            <p className="dim small">
              {projects.length === 1 ? "1 project" : `${projects.length} projects`} on this computer
              {m.newest ? (waiting ? `, ${waiting === 1 ? "1 with an update" : `${waiting} with updates`}` : "") : ", checking for updates"}
            </p>
          )}
        </div>
        <span className="spacer" />
        {projects.length >= FILTER_FROM && (
          <input className="app-filter" type="search" placeholder="Filter" aria-label="Filter projects" value={query} onChange={(e) => setQuery(e.target.value)} />
        )}
        {m.readAt !== null && <span className="dim small app-read-at" title="The list reads again by itself when a project, daemon or Studio changes">{listReadAt(m.readAt)}</span>}
        <button onClick={() => void m.refresh()} disabled={m.loading}>{m.loading ? <Busy>{m.installing ? "Installing ue-mcp (one time)" : "Reading"}</Busy> : "Refresh"}</button>
        <button className="primary" disabled={addBusy} onClick={() => void add()}>{addBusy ? <Busy>Adding</Busy> : "Add project"}</button>
      </header>
      {adding && <div className="banner bad small">{adding}</div>}
      {!m.report && m.loading && <Skeleton />}
      {m.report && projects.length === 0 && (
        <div className="app-empty">
          <h2>No projects yet</h2>
          <p className="muted">UE-MCP lists the projects Unreal Editor has opened on this computer. Open one in Unreal, or add its .uproject file here{canDrop ? ": press Add project, or drop the file on this window" : ""}.</p>
          <button className="primary" disabled={addBusy} onClick={() => void add()}>{addBusy ? <Busy>Adding</Busy> : "Add project"}</button>
        </div>
      )}
      <UpdateAllCard m={m} projects={projects} busy={installing(works)} />
      {projects.length > 0 && shown.length === 0 && <p className="muted app-none">No project matches "{query}".</p>}
      <ul className="app-list">
        {shown.map((p) => (
          <ProjectRow key={p.key} p={p} all={projects} m={m} work={works[p.key] ?? null} busy={installing(works)} onOpen={() => onOpen(p.key)} />
        ))}
      </ul>
      <HiddenProjects m={m} />
    </section>
  );
}

const ENTRY_LABEL: Record<UpdateAllEntry["state"], string> = { waiting: "Waiting", running: "Updating", done: "Done", failed: "Not updated", skipped: "Skipped" };
const ENTRY_TONE: Record<UpdateAllEntry["state"], string> = { waiting: "dim", running: "dim", done: "ok", failed: "bad", skipped: "warn" };

/**
 * Update all (#363): which projects are behind on the bridge plugin, Studio
 * and the editor plugin, in one table, and one button that updates each in
 * turn. Shown only once this session's read and the newest releases are in,
 * so nothing is called behind or current before it is known.
 */
function UpdateAllCard({ m, projects, busy }: { m: Machine; projects: MachineProject[]; busy: boolean }) {
  const run = useUpdateAll();
  if (!m.verified || !m.newest) return null;
  const behind = projects.map((p) => ({ p, u: updatesOf(p, m.newest) })).filter((x) => x.u?.waiting.length);
  if (!behind.length && !run) return null;
  const entryOf = (key: string) => run?.entries.find((e) => e.key === key);
  const cell = (u: ReturnType<typeof updatesOf>, part: string) => {
    const x = u?.parts.find((y) => y.part === part);
    if (!x) return <span className="dim">-</span>;
    return x.available ? <span className="mono">{x.installed} to {x.latest}</span> : <span className="dim">current</span>;
  };
  const rows = run ? run.entries.map((e) => ({ e, p: projects.find((p) => p.key === e.key) })) : behind.map(({ p }) => ({ e: undefined, p }));
  return (
    <div className="app-card app-update-all">
      <div className="app-card-head">
        <h2>Updates</h2>
        <span className="dim small">{run?.running ? "One project at a time" : behind.length === 1 ? "1 project is behind" : `${behind.length} projects are behind`}</span>
        <span className="spacer" />
        {run && !run.running ? <button className="ghost small" onClick={dismissUpdateAll}>Dismiss</button> : null}
        {behind.length > 0 && (
          <button className="primary" disabled={busy || !!run?.running} onClick={() => void updateAll(projects, m)}>
            {run?.running ? <Busy>Updating all</Busy> : behind.length === 1 ? "Update" : `Update all ${behind.length}`}
          </button>
        )}
      </div>
      <table className="app-table">
        <thead>
          <tr><th>Project</th><th>Bridge plugin</th><th>Studio</th><th>Editor plugin</th>{run ? <th>Result</th> : null}</tr>
        </thead>
        <tbody>
          {rows.map(({ e, p }) => {
            const u = p ? updatesOf(p, m.newest) : null;
            const key = e?.key ?? p!.key;
            return (
              <tr key={key}>
                <td>{e?.name ?? p!.name}</td>
                <td>{cell(u, "bridge")}</td>
                <td>{cell(u, "studio")}</td>
                <td>{cell(u, "plugin")}</td>
                {run ? (
                  <td>
                    {entryOf(key)?.state === "running" ? <Busy>{ENTRY_LABEL.running}</Busy> : <span className={`pill ${ENTRY_TONE[entryOf(key)!.state]}`}>{ENTRY_LABEL[entryOf(key)!.state]}</span>}
                    {entryOf(key)?.note && entryOf(key)?.state !== "running" ? <div className="dim small">{entryOf(key)!.note}</div> : null}
                  </td>
                ) : null}
              </tr>
            );
          })}
        </tbody>
      </table>
      {!run && <p className="dim small app-card-line">A project with Studio updates in its own Studio, which waits for running turns. When its daemon and editor are both closed, it updates from here without opening Studio. One without Studio runs ue-mcp update, after Unreal has closed it.</p>}
    </div>
  );
}

/** Hidden projects, folded away and quiet: a Show button each puts one back on the list. */
function HiddenProjects({ m }: { m: Machine }) {
  const hidden = m.report?.hidden ?? [];
  const [showing, run] = useBusy();
  const [failed, setFailed] = useState<string | null>(null);
  const [which, setWhich] = useState<string | null>(null);
  if (hidden.length === 0) return null;
  const show = (uproject: string) =>
    void run(async () => {
      setFailed(null);
      setWhich(uproject);
      const r = await host()?.addproject({ uproject });
      if (r && !r.ok) setFailed(r.error ?? "That project could not be shown.");
      if (r?.ok) await m.refresh();
    });
  return (
    <details className="app-hidden dim small">
      <summary>Hidden projects ({hidden.length})</summary>
      {failed && <div className="banner bad small">{failed}</div>}
      <ul className="app-hidden-list">
        {hidden.map((h) => (
          <li key={h.uproject} className="app-hidden-row">
            <span className="app-hidden-name">{h.name}</span>
            <span className="app-hidden-path" title={h.dir}>{h.dir}</span>
            <button className="ghost small" disabled={showing} onClick={() => show(h.uproject)}>{showing && which === h.uproject ? <Busy>Showing</Busy> : "Show"}</button>
          </li>
        ))}
      </ul>
    </details>
  );
}

function ProjectRow({ p, all, m, work, busy, onOpen }: { p: MachineProject; all: MachineProject[]; m: Machine; work: Work | null; busy: boolean; onOpen: () => void }) {
  const mine = (work?.kind === "install" || work?.kind === "update" || work?.kind === "bridge") && !!work.job?.running;
  const a = actionsOf(p, mine && work?.kind === "install", busy && !mine, m.newest?.pluginEngines);
  const act = projectActions(p, m, work);
  const u = updatesOf(p, m.newest);
  const route = updateRoute(u, p, m.live, m.verified);
  const hint = nameHint(p, all);
  const engine = engineBlocked(p, m.newest?.pluginEngines);
  const versions = versionsOf(p, m.live, m.report?.ueMcp ?? null);
  const pending = (k: Work["kind"]) => work?.kind === k && !work.error && !work.done && !work.beforeLaunch && !work.consent;
  const [removing, run] = useBusy();
  const remove = () => void run(() => m.removeProject(p));

  return (
    <li className="app-row app-project" aria-busy={removing || undefined} style={removing ? { opacity: 0.6 } : undefined}>
      <div className="app-row-main">
        <div className="app-row-title">
          <button className="app-row-open" onClick={onOpen} title={`Details for ${p.name}`}>
            <span className="app-row-name">{p.name}</span>
            {hint && <span className="app-row-hint dim">{hint}</span>}
          </button>
          {p.engine.version && <span className="app-engine">UE {p.engine.version}</span>}
          {m.verified ? u?.pill && <span className={`pill ${u.tone}`} title={u.line}>{u.pill}</span> : <Unverified m={m} what="updates" className="pill dim" />}
        </div>
        <div className="app-row-path dim small" title={p.dir}>{p.dir}</div>
        {versions.length > 0 && (
          <details className="app-versions-fold small">
            <summary className="dim">Versions</summary>
            <div className="app-versions">
              {versions.map((v) => (
                <span key={v.label}><span className="dim">{v.label}</span> {v.version}</span>
              ))}
            </div>
          </details>
        )}
        <div className="app-chips">
          {!p.ueMcp.setUp && <span className="app-chip dim">ue-mcp not set up</span>}
          {p.ueMcp.setUp && <DaemonChip p={p} m={m} work={work} act={act} />}
          {m.verified ? p.editor.running && <span className="app-chip warn">Editor open</span> : <Unverified m={m} what="editor" />}
          {removing && <span className="app-chip dim" role="status"><Busy>Hiding</Busy></span>}
        </div>
      </div>
      <div className="app-row-actions">
        {m.verified && u?.via && (
          // View Updates: a Studio project whose daemon runs has its updates on its Studio's Updates card; any other project's are on its detail here, beside Update.
          <button className="primary" disabled={route === "window" && pending("update")} title={u.line} onClick={() => (route === "window" ? void act.update() : onOpen())}>
            {work?.watching ? <Busy>Updating in Studio</Busy> : pending("update") ? <Busy>{route === "window" ? "Opening" : "Updating"}</Busy> : "View Updates"}
          </button>
        )}
        {a.openStudio && (
          <button className={u?.via ? "" : "primary"} disabled={pending("studio")} onClick={() => void act.openStudio()}>
            {pending("studio") ? <Busy>Opening</Busy> : "Open Studio"}
          </button>
        )}
        {a.addStudio && (
          <button className={u?.via ? "" : "primary"} disabled={!!a.addBlocked} title={a.addBlocked ?? undefined} onClick={() => void act.addStudio()}>
            {pending("install") ? <Busy>Adding Studio</Busy> : "Add Studio"}
          </button>
        )}
        <button className="app-launch" disabled={!m.verified || !!a.launchBlocked || pending("launch") || pending("rebuild")} title={!m.verified ? "Checking whether the editor is already open" : a.launchBlocked ?? undefined} onClick={() => void act.launch()}>
          {pending("launch") ? <Busy>Starting</Busy> : "Launch editor"}
        </button>
        <RowMenu p={p} act={act} onOpen={onOpen} onRemove={remove} removing={removing} />
      </div>
      {m.verified && a.addStudio && p.editor.running && !mine && <p className="app-row-note dim small">{a.addBlocked}</p>}
      {a.addStudio && !p.editor.running && !mine && !busy && engine && <p className="app-row-note dim small">{engine}</p>}
      {p.ueMcp.setUp && <InstallProblem p={p} work={work} act={act} />}
      <WorkPanel p={p} work={work} act={act} />
    </li>
  );
}

type Actions = ReturnType<typeof projectActions>;

/** The daemon's state, with Start or Stop beside it. */
export function DaemonChip({ p, m, work, act }: { p: MachineProject; m: Machine; work: Work | null; act: Actions }) {
  const d = running(p, m.live);
  const busy = (work?.kind === "start" || work?.kind === "stop") && !!work.job?.running;
  return (
    <span className="app-daemon-chip">
      {d ? (
        <span className="app-chip accent" title={`ue-mcp ${d.version}, pid ${d.pid}, port ${d.port}`}>Daemon running</span>
      ) : (
        <span className="app-chip dim">Daemon stopped</span>
      )}
      <button className="ghost small app-chip-action" disabled={busy || !!work?.confirm} onClick={() => void (d ? act.stop() : act.start())}>
        {busy ? <Busy>{work?.kind === "start" ? "Starting" : "Stopping"}</Busy> : d ? "Stop" : "Start"}
      </button>
    </span>
  );
}

/** A project's work: a job's output, why an action failed, or Stop asking again. */
export function WorkPanel({ p, work, act }: { p: MachineProject; work: Work | null; act: Actions }) {
  if (!work) return null;
  if (work.confirm) {
    return (
      <div className="app-row-work">
        <div className="banner warn small">Stopping ue-mcp disconnects {work.confirm}. Unreal keeps running; ue-mcp starts again when it is next needed.</div>
        <div className="row">
          <span className="spacer" />
          <button className="ghost" onClick={act.cancel}>Cancel</button>
          <button className="primary" onClick={() => void act.stop()}>Stop anyway</button>
        </div>
      </div>
    );
  }
  if (work.beforeLaunch) {
    const c = work.beforeLaunch;
    return (
      <div className="app-row-work">
        <ProblemBanner copy={c} />
        <div className="row">
          <span className="spacer" />
          <button className="ghost" onClick={act.cancel}>Cancel</button>
          <button className={c.action === "rebuild" ? "" : "primary"} onClick={() => void act.launch(true)}>Launch anyway</button>
          {c.action === "rebuild" && <button className="primary" onClick={() => void act.rebuild()}>Rebuild</button>}
        </div>
      </div>
    );
  }
  if (work.consent) {
    const copy = consentCopy(work.consent.op);
    const holders = consentHolders(work.consent.request);
    return (
      <div className="app-row-work" data-testid="editor-consent">
        <div className="banner warn small" role="alert">
          <strong>{copy.title}</strong>
          <p>{copy.lead}</p>
          {holders.length > 0 && (
            <ul className="consent-holders">
              {holders.map((h) => (
                <li key={h.session}><strong>{h.label}</strong>: {h.state}{h.reason ? <span className="dim">, {h.reason}</span> : null}</li>
              ))}
            </ul>
          )}
        </div>
        <div className="row">
          <span className="spacer" />
          <button className="ghost" onClick={act.cancelConsent}>{copy.cancel}</button>
          <button className="primary" onClick={() => void act.rebuild(true)}>{copy.approve}</button>
        </div>
      </div>
    );
  }
  if (work.kind === "rebuild" && !work.error) {
    return (
      <div className="app-row-work">
        <div className="banner ok small" role="status"><Busy>Rebuilding</Busy> The project's C++ is building for your engine, and the editor opens when it is done. A full build can take several minutes.</div>
      </div>
    );
  }
  if (work.error) {
    return (
      <div className="app-row-work">
        <div className="banner bad small" role="alert">{work.error}</div>
        <div className="row">
          <span className="spacer" />
          {work.kind === "install" && <button onClick={() => void act.addStudio()}>Try again</button>}
          {work.kind === "rebuild" && <button onClick={() => void act.rebuild()}>Try again</button>}
          <button className="ghost" onClick={act.cancel}>Dismiss</button>
        </div>
      </div>
    );
  }
  if (work.needsFiles) {
    const n = work.needsFiles;
    return (
      <div className="app-row-work">
        <div className="banner warn small" role="status">
          {p.name} has no Visual Studio solution yet.{" "}
          {n.source
            ? "Generating its project files writes one, as Unreal's Generate Visual Studio project files does."
            : `${p.name} has no C++ source, so its solution would hold only the engine. VS Code can open the folder instead.`}
          {!n.generate && " No Unreal Engine was found here to generate them with."}
        </div>
        <div className="row">
          <span className="spacer" />
          <button className="ghost" onClick={act.cancel}>Cancel</button>
          {n.code && <button onClick={() => void act.openIde("vscode", false)}>Open folder in VS Code</button>}
          {n.generate && <button className="primary" onClick={() => void act.generateFiles(n.ide)}>Generate project files</button>}
        </div>
      </div>
    );
  }
  if (work.watching) {
    return (
      <div className="app-row-work">
        <div className="banner ok small" role="status">{p.name}'s Studio is running the update. The versions here refresh when it finishes.</div>
        <div className="row">
          <span className="spacer" />
          <button className="ghost" onClick={act.cancel}>Dismiss</button>
        </div>
      </div>
    );
  }
  if (!work.job) return null;
  return (
    <div className="app-row-work">
      <JobOutput job={work.job} title={workTitle(work.kind, work.job, p.name, work.part)} />
      {work.done && work.job.ok && work.kind === "install" && <p className="muted small">Studio opens from the Studio button on the editor toolbar, or from Open Studio here.</p>}
      {work.done && (
        <div className="row">
          <span className="spacer" />
          {!work.job.ok && work.kind === "install" && <button onClick={() => void act.addStudio()}>Try again</button>}
          {!work.job.ok && work.kind === "update" && <button onClick={() => void act.update()}>Try again</button>}
          {!work.job.ok && work.kind === "projectfiles" && <button onClick={() => void act.generateFiles()}>Try again</button>}
          <button className="ghost" onClick={act.cancel}>Dismiss</button>
        </div>
      )}
    </div>
  );
}

/** An install problem's title and what to do. */
function ProblemBanner({ copy }: { copy: ProblemCopy }) {
  return (
    <div className="banner warn small" role="status">
      <strong>{copy.title}</strong> {copy.detail}
    </div>
  );
}

/**
 * A problem in the project's install report that stops its modules loading,
 * with Rebuild, shown on its row and its detail without pressing anything.
 * Hidden while Launch editor already says it, or a rebuild runs.
 */
export function InstallProblem({ p, work, act, className = "app-row-work" }: { p: MachineProject; work: Work | null; act: Actions; className?: string }) {
  const report = useInstallReport(p, `${installedKey(p)}|${p.editor.running}`);
  const copy = beforeLaunch(report);
  if (!copy || work?.beforeLaunch || work?.kind === "rebuild") return null;
  const closeFirst = p.editor.running ? `Close ${p.name} in Unreal first.` : undefined;
  return (
    <div className={className}>
      <ProblemBanner copy={copy} />
      {copy.action === "rebuild" && (
        <div className="row">
          <span className="spacer" />
          <button className="primary" disabled={!!closeFirst} title={closeFirst} onClick={() => void act.rebuild()}>Rebuild</button>
        </div>
      )}
    </div>
  );
}

/** A menu's open state, closed by a press outside it. */
function useMenu() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  return { open, setOpen, ref };
}

/** Open with...: every IDE found here, the one the project opens in ticked. Picking one opens the project in it and keeps it for the project. */
function IdeChoices({ p, info, onPick }: { p: MachineProject; info: IdeInfo | null; onPick: (id: string) => void }) {
  return (
    <>
      <div className="app-menu-head">Open with</div>
      {!info && <div className="app-menu-note dim small">Looking for IDEs</div>}
      {info && !info.ides?.length && <div className="app-menu-note dim small">No IDE found. UE-MCP looks for Visual Studio, VS Code and Rider.</div>}
      {info?.ides?.map((ide) => (
        <button key={ide.id} className="app-menu-ide" role="menuitemradio" aria-checked={ide.id === info.chosen} title={ideOpens(ide, info, p)} onClick={() => onPick(ide.id)}>
          <span className="app-menu-check" aria-hidden="true">{ide.id === info.chosen ? "✓" : ""}</span>
          <span>{ide.name}</span>
        </button>
      ))}
    </>
  );
}

/** Open in IDE with Open with... beside it, for a project's detail. */
export function IdeButton({ p, act, work }: { p: MachineProject; act: Actions; work: Work | null }) {
  const info = useIdes(p, true);
  const b = ideButton(info, p);
  const { open, setOpen, ref } = useMenu();
  const pending = work?.kind === "ide" && !work.error && !work.needsFiles;
  return (
    <div className="app-menu app-split" ref={ref}>
      <button disabled={!b.ide || pending} title={b.title} onClick={() => void act.openIde()}>{pending ? <Busy>Opening</Busy> : b.label}</button>
      <button className="app-split-more" aria-label={`Open ${p.name} with`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5.5 8l4.5 4.5L14.5 8" /></svg>
      </button>
      {open && (
        <div className="app-menu-list" role="menu">
          <IdeChoices p={p} info={info} onPick={(id) => { setOpen(false); void act.openIde(id); }} />
        </div>
      )}
    </div>
  );
}

/** The row's quieter actions: Open in IDE and Open with..., Show in Explorer, the detail, and leaving the list. */
function RowMenu({ p, act, onOpen, onRemove, removing }: { p: MachineProject; act: Actions; onOpen: () => void; onRemove: () => void; removing: boolean }) {
  const { open, setOpen, ref } = useMenu();
  const info = useIdes(p, open);
  const b = ideButton(info, p);
  return (
    <div className="app-menu" ref={ref}>
      <button className="ghost app-menu-button" aria-label={`More for ${p.name}`} aria-expanded={open} onClick={() => setOpen(!open)}>
        <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="4.5" cy="10" r="1.4" /><circle cx="10" cy="10" r="1.4" /><circle cx="15.5" cy="10" r="1.4" /></svg>
      </button>
      {open && (
        <div className="app-menu-list" role="menu">
          <button role="menuitem" disabled={!b.ide} title={b.title} onClick={() => { setOpen(false); void act.openIde(); }}>{b.label}</button>
          <button role="menuitem" onClick={() => { setOpen(false); act.reveal(); }}>Show in Explorer</button>
          <div className="app-menu-sep" />
          <IdeChoices p={p} info={info} onPick={(id) => { setOpen(false); void act.openIde(id); }} />
          <div className="app-menu-sep" />
          <button role="menuitem" onClick={() => { setOpen(false); onOpen(); }}>Details</button>
          <button role="menuitem" disabled={removing} onClick={() => { setOpen(false); onRemove(); }}>Hide this project</button>
        </div>
      )}
    </div>
  );
}

function Skeleton() {
  return (
    <ul className="app-list" aria-busy="true" aria-label="Reading your projects">
      {[0, 1, 2].map((i) => (
        <li key={i} className="app-row app-row-skeleton">
          <div className="app-row-main">
            <span className="app-bar" style={{ width: "34%" }} />
            <span className="app-bar" style={{ width: "58%" }} />
            <span className="app-bar" style={{ width: "26%" }} />
          </div>
        </li>
      ))}
    </ul>
  );
}
