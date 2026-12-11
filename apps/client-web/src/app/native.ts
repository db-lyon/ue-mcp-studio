/**
 * The UE-MCP app's host, UE-MCP.exe, as the page reaches it: window.ue.app,
 * each call a Promise answered over postMessage (apps/window/src/app.cpp).
 * Visual QA installs a stand-in with the same calls.
 */

export interface HostState {
  mode: "app" | "setup";
  version: string;
  node: { found: boolean; version: string; ok: boolean; min: string };
  winget: boolean;
  channel: "latest" | "beta";
  installDir: string;
  installed: { version: string; dir: string } | null;
  /** This exe against the installed one. */
  compare?: "newer" | "same" | "older";
  /** A developer override naming a file that is not there: the app ignores it and runs the channel's ue-mcp. */
  devPackageMissing?: { variable: string; path: string };
}

export interface ReportAnswer {
  ok: boolean;
  /** The machine report's JSON. */
  report?: string;
  /** node: no Node.js; unsupported: the ue-mcp found has no `projects`; version: a report this app cannot read; failed: the command failed. */
  reason?: "node" | "unsupported" | "version" | "failed";
  error?: string;
  /** The ue-mcp package spec the host ran. */
  ueMcp?: string;
  /** The oldest ue-mcp with the projects command. */
  need?: string;
  /** The last good report, when this read failed. */
  cached?: string;
  cachedAt?: string;
}

/** Whether closing the window keeps the app in the notification area, and whether it starts with Windows. */
export interface Background {
  ok: boolean;
  tray: boolean;
  startup: boolean;
  error?: string;
}

/** A crash report under the project's Saved\Crashes: its folder, when it was written, and Unreal's error message. */
export interface LastCrash {
  name: string;
  at: string;
  message: string;
  dir: string;
}

export interface JobState {
  running: boolean;
  ok: boolean;
  lines?: string[];
  error?: string;
}

export interface Done {
  ok: boolean;
  error?: string;
  job?: number;
  cancelled?: boolean;
}

export interface StatusAnswer {
  ok: boolean;
  /** The StatusReport's JSON. */
  report?: string;
  error?: string;
}

export interface RebuildAnswer {
  ok: boolean;
  /** Why the rebuild could not be asked for (no daemon, an HTTP error). */
  error?: string;
  /** The daemon's answer to POST /v1/editor/rebuild, with its steps, or the consent request on a 409. */
  body?: string;
  /** The HTTP status the daemon answered with. */
  status?: number;
}

export interface DaemonAnswer {
  status?: number;
  body?: string;
  error?: string;
}

export interface Live {
  pid: number;
  port: number;
  version: string;
}

/** Studio's release channel, one choice for the machine: the app updates from it and runs ue-mcp's matching npm tag. */
export type Channel = "stable" | "beta";

export interface AppUpdate {
  ok: boolean;
  /** The channel the check read. */
  channel?: Channel;
  version?: string;
  newer?: boolean;
  started?: boolean;
  error?: string;
}

/**
 * The newest release of each part a project runs, on the channel, read by the
 * host without any daemon: ue-mcp from npm, Studio from latest.json, the
 * Studio editor plugin from its plugin.json. A part it could not read is
 * missing, with why under errors.
 */
export interface Newest {
  channel?: Channel;
  ueMcp?: string;
  studio?: string;
  plugin?: string;
  /** The UE versions the newest editor plugin has a build for; absent from an older host. */
  pluginEngines?: string[];
  errors?: { ueMcp?: string; studio?: string; plugin?: string };
}

export type IdeKind = "vs" | "vscode" | "rider";

/** An IDE the host found: each Visual Studio vswhere lists ("vs:<instance>"), VS Code ("vscode") and Rider ("rider"). */
export interface Ide {
  id: string;
  kind: IdeKind;
  name: string;
}

/** The IDEs on this computer and how a project opens in them. */
export interface IdeInfo {
  ok: boolean;
  error?: string;
  ides?: Ide[];
  /** The IDE Open in IDE uses: the one chosen for the project with Open with..., else the engine's preference, else what its files suit; "" when none was found. */
  chosen?: string;
  /** The IDE chosen for this project with Open with..., or "". */
  remembered?: string;
  /** The engine's Source Code Access preference for the project, or "". */
  preferred?: IdeKind | "";
  /** The project's solution (.sln or .slnx) and VS Code workspace, as full paths. */
  solution?: string | null;
  workspace?: string | null;
  /** The project has C++ source. */
  source?: boolean;
  /** Its project files can be generated here (an engine's UnrealBuildTool, or the .uproject's shell verb). */
  generate?: boolean;
}

export interface OpenIde extends Done {
  ide?: string;
  name?: string;
  /** Visual Studio has no solution to open: the project's files have to be generated first. */
  needsProjectFiles?: boolean;
}

type Call = (arg?: unknown) => Promise<unknown>;

/** What the host's notify answered: shown or not, Windows' notification setting for the app, and why it failed. */
export interface NotifyAnswer {
  ok: boolean;
  via?: string;
  setting?: string;
  hr?: string;
  error?: string;
  duplicate?: boolean;
}

export interface AppHost {
  getstate(): Promise<HostState>;
  refreshnode(): Promise<HostState>;
  report(): Promise<ReportAnswer>;
  /** Ask npm for the channel's newest ue-mcp again and read the report with it. Older hosts lack it. */
  updateuemcp?(): Promise<ReportAnswer>;
  /** The last report read, as its JSON, or null. */
  cachedreport(): Promise<string | null>;
  job(id: number): Promise<JobState>;
  daemon(arg: { key: string; method: "GET" | "POST" | "DELETE"; path: string; body?: string }): Promise<DaemonAnswer>;
  live(arg: { keys: string[] }): Promise<Record<string, Live>>;
  /** `bridge`: the install mode when Add Studio sets the project up, or switches it to; an older host ignores it. */
  install(arg: { uproject: string; bridge?: "binary" | "source" | "both" }): Promise<Done>;
  /** Reinstall the bridge in another mode (`ue-mcp init --yes --install=<mode>`). Older hosts lack it. */
  bridgemode?(arg: { uproject: string; mode: "binary" | "source" | "both" }): Promise<Done>;
  startdaemon(arg: { uproject: string }): Promise<Done>;
  stopdaemon(arg: { uproject: string }): Promise<Done>;
  updatebridge(arg: { uproject: string; version: string }): Promise<Done>;
  installnode(arg: { consent: "yes" }): Promise<Done>;
  openstudio(arg: { key: string; uproject: string; location?: string }): Promise<Done>;
  launcheditor(arg: { key: string; uproject: string; setUp: boolean }): Promise<Done>;
  /** The project's install report (`ue-mcp status --json`, ue-mcp's StatusReport). Older hosts lack it. */
  status?(arg: { uproject: string }): Promise<StatusAnswer>;
  /** Start the project's daemon if needed, then its rebuild: stop the editor, build the project's C++, start the editor. Older hosts lack it. */
  rebuild?(arg: { key: string; uproject: string; force?: "yes" }): Promise<RebuildAnswer>;
  /** Deny the consent request a held rebuild opened, by its id (ue-mcp feature "editor.consent"). */
  denyconsent?(arg: { key: string; id: string }): Promise<Done>;
  /** Without a uproject, opens a file picker; with one, adds (shows again) that project. */
  addproject(arg?: { uproject: string }): Promise<Done>;
  /** The newest crash Unreal wrote for a project (#367); absent from an older host. */
  lastcrash?(arg: { uproject: string }): Promise<{ ok: boolean; crash?: LastCrash | null; error?: string }>;
  /** One zip of a project's logs and reports for a bug report (#367); absent from an older host. */
  diagnostics?(arg: { key: string; uproject: string; status?: string }): Promise<{ ok: boolean; path?: string; error?: string }>;
  /** The notification area and starting with Windows (#365); absent from an older host. */
  getbackground?(): Promise<Background>;
  setbackground?(arg: { tray?: boolean; startup?: boolean }): Promise<Background>;
  /** Follow these projects' daemons for their notices (#365); absent from an older host. */
  notices?(arg: { keys: string[] }): Promise<boolean>;
  /** Show a notice as a Windows notification (#365); absent from an older host. */
  notify?(arg: { key: string; id: string; title: string; text: string; target: { sessionId?: string; runId?: string; approvalId?: string; dialogId?: string }; group: string; actions?: Array<{ id: string; label: string }> }): Promise<NotifyAnswer>;
  /** A .uproject dropped on the page (#364); absent from an older host. */
  dropproject?(file: File): Promise<Done>;
  removeproject(arg: { uproject: string }): Promise<Done>;
  readlog(arg: { key: string }): Promise<string>;
  openlog(arg: { key: string }): Promise<boolean>;
  openfolder(arg: { path: string }): Promise<boolean>;
  openurl(arg: { url: string }): Promise<boolean>;
  ides(arg: { key: string; uproject: string }): Promise<IdeInfo>;
  /** Open the project in an IDE: the one named (kept for the project with remember), else the one it opens in. */
  openide(arg: { key: string; uproject: string; ide?: string; remember?: "yes" }): Promise<OpenIde>;
  /** Generate the project's files (UnrealBuildTool -projectfiles), as a job. */
  projectfiles(arg: { uproject: string }): Promise<Done>;
  /** Explorer on the project's folder with the .uproject selected. */
  reveal(arg: { uproject: string }): Promise<boolean>;
  getchannel(): Promise<{ channel: Channel }>;
  setchannel(arg: { channel: Channel }): Promise<Done & { channel?: Channel }>;
  appupdate(arg?: { install?: "yes" }): Promise<AppUpdate>;
  newest(): Promise<Newest>;
  setup(): Promise<Done>;
  launch(): Promise<boolean>;
  close(): Promise<boolean>;
}

/** Where the host puts its calls: window.ue.app, beside Studio's window.ue.studio. */
export const appSlot = (): { ue?: { app?: Record<string, Call> } } => window as unknown as { ue?: { app?: Record<string, Call> } };

/** The host's calls, or null outside UE-MCP.exe. */
export function host(): AppHost | null {
  return (appSlot().ue?.app as unknown as AppHost | undefined) ?? null;
}

/**
 * What the host tells the page unasked: `changed` when a file the report
 * comes from changed (a daemon's discovery file, ~/.ue-mcp/state.json, a
 * project's .uproject, solution or plugin descriptors), once the burst has
 * settled; `focus` when the window is activated; `installing` and `installed`
 * around the one-time install of a ue-mcp version into the app's own folder.
 */
export type HostEvent = "changed" | "focus" | "installing" | "installed";

/** Hear the host's events; returns the unsubscribe. */
export function onHostEvent(listener: (e: HostEvent) => void): () => void {
  const on = (e: Event) => {
    const d = (e as CustomEvent<unknown>).detail;
    if (d === "changed" || d === "focus" || d === "installing" || d === "installed") listener(d);
  };
  window.addEventListener("ue-app", on);
  return () => window.removeEventListener("ue-app", on);
}

/** Poll a job until it ends, reporting each state. */
export async function follow(id: number, onState: (s: JobState) => void, everyMs = 700): Promise<JobState> {
  const h = host();
  if (!h) return { running: false, ok: false, error: "UE-MCP's host is not here." };
  for (;;) {
    const s = await h.job(id);
    onState(s);
    if (!s.running) return s;
    await new Promise((r) => setTimeout(r, everyMs));
  }
}
