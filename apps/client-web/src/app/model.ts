/**
 * What the UE-MCP app shows, worked out from ue-mcp's machine report and the
 * host's live daemon reads. Pure: the screens only draw it.
 */
import { baseName } from "@ue-mcp-studio/client-core";
import { isNewer } from "@ue-mcp-studio/shared";
import type { AppUpdate, Channel, Ide, IdeInfo, IdeKind, Live, Newest } from "./native";

/** ue-mcp's MachineReport, version 1 (`ue-mcp projects --json`, exported by ue-mcp/daemon). */
export interface MachineReport {
  version: 1;
  ueMcp: string;
  daemonDir: string;
  projects: MachineProject[];
  /** Projects the user hid; absent from a report of an older ue-mcp. */
  hidden?: HiddenProject[];
  daemons: MachineDaemon[];
}

export interface HiddenProject {
  name: string;
  uproject: string;
  dir: string;
}

export interface MachineDaemon {
  key: string;
  projectRoot: string;
  uproject: string | null;
  pid: number;
  port: number;
  version: string;
  startedAt: string;
  discovery: string;
  log: string;
}

export interface MachineProject {
  name: string;
  uproject: string;
  dir: string;
  key: string;
  source: "recent" | "added";
  lastOpened: string | null;
  engine: { association: string | null; version: string | null };
  editor: { running: boolean; pids: number[] };
  /** `mode` comes from ue-mcp releases that report it; older ones report `kind` alone. */
  ueMcp: { setUp: boolean; bridge: { version: string; kind: "source" | "binary" | null; mode?: BridgeMode | null } | null; config: boolean };
  extensions: Record<string, string>;
  plugins: Array<{ name: string; version: string | null }>;
  daemon: { discovery: string; log: string; running: MachineDaemon | null };
}

export const STUDIO_PLUGIN = "UE_MCP_Studio";

/** Studio in a project: the version it records, and the editor plugin's. */
export function studioOf(p: MachineProject): { installed: boolean; version: string | null; plugin: string | null } {
  const plugin = p.plugins.find((x) => x.name === STUDIO_PLUGIN);
  const version = p.extensions.studio ?? null;
  return { installed: !!version || !!plugin, version, plugin: plugin ? plugin.version ?? "?" : null };
}

/** Whether the project's daemon runs: the host's live read wins over the report's snapshot. */
export function running(p: MachineProject, live: Record<string, Live> | null): Live | null {
  if (live) return live[p.key] ?? null;
  const d = p.daemon.running;
  return d ? { pid: d.pid, port: d.port, version: d.version } : null;
}

/** What a row offers, and why an action waits. */
/** "5.7", "5.7 and 5.8", "5.7, 5.8 and 5.9". */
function listed(items: string[]): string {
  return items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/**
 * Why Studio cannot be added to this project's engine, with what to do, or
 * null. `engines` are the UE versions the editor plugin has builds for; while
 * they or the project's engine are unknown, the install itself decides.
 */
export function engineBlocked(p: MachineProject, engines: string[] | undefined): string | null {
  const v = p.engine.version;
  if (!engines?.length || !v || engines.includes(v)) return null;
  const sorted = [...engines].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  return `Studio runs on UE ${listed(sorted)}, and ${p.name} uses ${v}. Switch its engine (right-click ${p.name}.uproject, Switch Unreal Engine Version), then Refresh.`;
}

/**
 * How the bridge plugin is installed (ue-mcp `init --install`): prebuilt
 * binaries, the source compiled with the project, or the binaries with the
 * source beside them for an editor built from source.
 */
export type BridgeMode = "binary" | "source" | "both";

/** The oldest engine ue-mcp publishes prebuilt bridge binaries for. */
export const FIRST_BINARY_ENGINE = "5.7";

export const BRIDGE_MODE_NAME: Record<BridgeMode, string> = { binary: "Binary", source: "Source", both: "Both" };

/** What each mode installs, for the project's engine. */
export function bridgeModeLine(mode: BridgeMode, engine: string | null): string {
  if (mode === "binary") return `The prebuilt bridge for UE ${engine ?? "this engine"}.`;
  if (mode === "source") return "The bridge source, compiled with the project's editor target.";
  return "The prebuilt bridge with its source beside it, for rebuilding with an editor you build yourself.";
}

/** The modes a project can have: source always, binary and both on engines prebuilt binaries are published for. */
export function bridgeModes(p: MachineProject): BridgeMode[] {
  const v = p.engine.version;
  return v && v.localeCompare(FIRST_BINARY_ENGINE, undefined, { numeric: true }) >= 0 ? ["binary", "source", "both"] : ["source"];
}

/** How the project's bridge is installed now, or null when it has none or ue-mcp did not say. */
export function bridgeModeOf(p: MachineProject): BridgeMode | null {
  const b = p.ueMcp.bridge;
  return b ? b.mode ?? b.kind ?? null : null;
}

/** The mode Add Studio installs unless another is picked: what is installed, else binary where there is one, else source. */
export function defaultBridgeMode(p: MachineProject): BridgeMode {
  const modes = bridgeModes(p);
  const now = bridgeModeOf(p);
  return now && modes.includes(now) ? now : modes[0];
}

/** `installing`: this project's install runs; `busy`: another project's does, and installs run one at a time. `engines`: see engineBlocked. */
export function actionsOf(p: MachineProject, installing: boolean, busy: boolean, engines?: string[]): { openStudio: boolean; addStudio: boolean; addBlocked: string | null; launchBlocked: string | null } {
  const s = studioOf(p);
  return {
    openStudio: s.installed,
    addStudio: !s.installed,
    addBlocked: installing ? "Adding Studio." : busy ? "Another install is running." : p.editor.running ? `Close ${p.name} in Unreal first.` : engineBlocked(p, engines),
    launchBlocked: installing ? "Wait for the install to finish." : p.editor.running ? `${p.name} is open in Unreal.` : null,
  };
}

/** Projects that match a filter by name, folder or engine. */
export function filterProjects(projects: MachineProject[], query: string): MachineProject[] {
  const q = query.trim().toLowerCase();
  if (!q) return projects;
  return projects.filter((p) => p.name.toLowerCase().includes(q) || p.dir.toLowerCase().includes(q) || (p.engine.version ?? "").includes(q));
}

/** "4m", "2h 05m", "3d 4h". */
export function uptime(startedAt: string, now = Date.now()): string {
  const t = Date.parse(startedAt);
  if (!Number.isFinite(t)) return "";
  const m = Math.max(0, Math.floor((now - t) / 60_000));
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h ${String(m % 60).padStart(2, "0")}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}

/** The report's text parsed, or null when it is not one this app reads. */
export function parseReport(text: string | undefined): MachineReport | null {
  if (!text) return null;
  try {
    const r = JSON.parse(text) as MachineReport;
    return r && r.version === 1 && Array.isArray(r.projects) && Array.isArray(r.daemons) ? r : null;
  } catch {
    return null;
  }
}

/**
 * An earlier report shown while a read fails, without the projects removed
 * since: that report was read before they were taken off, so it still lists
 * them. A report read now comes from ue-mcp and needs no filter.
 */
export function withoutRemoved(report: MachineReport | null, removed: readonly string[]): MachineReport | null {
  if (!report || removed.length === 0) return report;
  return { ...report, projects: report.projects.filter((p) => !removed.includes(p.key)) };
}

/** What the screen for a ue-mcp without the projects command says: the version installed, the one needed, and what Update does. */
export function updateUeMcpCopy(installed: string, need: string | undefined, afterUpdate: boolean): { heading: string; body: string; action: string } {
  const needed = need || "1.4.14";
  const have = installed ? `ue-mcp ${installed} is installed` : "The installed ue-mcp is older";
  return {
    heading: "Update ue-mcp to see your projects",
    body: afterUpdate
      ? `${have}, and it is still the newest on your release channel. Listing projects needs ue-mcp ${needed} or newer. Switch the channel to Beta in Settings, or check again once a newer ue-mcp is released.`
      : `${have}. Listing your projects needs ue-mcp ${needed} or newer.`,
    action: afterUpdate ? "Open Settings" : "Update ue-mcp",
  };
}

/** "Read at 14:05" for a cached report's time. */
export function readAt(iso: string | undefined): string {
  const t = iso ? new Date(iso) : null;
  return t && Number.isFinite(t.getTime()) ? t.toLocaleString(undefined, { hour: "2-digit", minute: "2-digit", day: "numeric", month: "short" }) : "earlier";
}

/** "Read at 14:05" for when the list was read, with the day once it is not today. */
export function listReadAt(ms: number | null, now = Date.now()): string {
  if (ms === null || !Number.isFinite(ms)) return "";
  const t = new Date(ms);
  const today = new Date(now).toDateString() === t.toDateString();
  const time = t.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  return today ? `Read at ${time}` : `Read ${t.toLocaleDateString(undefined, { day: "numeric", month: "short" })}, ${time}`;
}

/**
 * What tells a project apart from others of the same name: the fewest parent
 * folders that differ, such as "Work" for C:\Work\ue_mcp beside
 * C:\Games\ue_mcp. Empty when the name is the only one.
 */
export function nameHint(p: MachineProject, all: MachineProject[]): string {
  const same = all.filter((x) => x.key !== p.key && x.name.toLowerCase() === p.name.toLowerCase());
  if (!same.length) return "";
  const parents = (dir: string) => dir.split(/[\\/]+/).filter(Boolean).slice(0, -1).reverse();
  const mine = parents(p.dir);
  for (let n = 1; n <= mine.length; n++) {
    const tail = mine.slice(0, n).join("/").toLowerCase();
    if (same.every((x) => parents(x.dir).slice(0, n).join("/").toLowerCase() !== tail)) return mine.slice(0, n).reverse().join("\\");
  }
  return mine.slice().reverse().join("\\");
}

/** The Studio editor plugin's version in the project, or null. */
export function pluginOf(p: MachineProject): string | null {
  return p.plugins.find((x) => x.name === STUDIO_PLUGIN)?.version ?? null;
}

/** A project's versions: ue-mcp (the daemon's, else the one the app runs for it), the bridge plugin, Studio and its editor plugin. */
export function versionsOf(p: MachineProject, live: Record<string, Live> | null, ueMcp: string | null): Array<{ label: string; version: string }> {
  const d = running(p, live);
  const s = studioOf(p);
  const out: Array<{ label: string; version: string }> = [];
  const runs = d?.version ?? (p.ueMcp.setUp ? ueMcp : null);
  if (runs) out.push({ label: "ue-mcp", version: runs });
  if (p.ueMcp.bridge) out.push({ label: "Bridge", version: p.ueMcp.bridge.version });
  if (s.version) out.push({ label: "Studio", version: s.version });
  const plugin = pluginOf(p);
  if (plugin) out.push({ label: "Editor plugin", version: plugin });
  return out;
}

/** What an update changes in a project, as one string: Studio's version, its editor plugin's and the bridge's. */
export function installedKey(p: MachineProject): string {
  return [studioOf(p).version ?? "", pluginOf(p) ?? "", p.ueMcp.bridge?.version ?? ""].join("|");
}

/** One part of a project against the newest on the channel. */
export interface PartUpdate {
  part: "bridge" | "studio" | "plugin";
  name: string;
  installed: string | null;
  latest: string | null;
  available: boolean;
  /** What updating it installs, and where. */
  installs: string;
  /** Why the newest could not be read. */
  error?: string;
}

export interface ProjectUpdates {
  parts: PartUpdate[];
  /** The parts with a newer release. */
  waiting: PartUpdate[];
  /** How Update runs: in the project's Studio, by ue-mcp update --apply-only without it, or nothing to run. */
  via: "studio" | "ue-mcp" | null;
  /** Why a part could not be checked, or null when every part was. */
  unchecked: string | null;
  pill: string;
  tone: "ok" | "warn" | "dim";
  line: string;
}

const spaced = (s: string) => s.replace(/ {2,}/g, " ");

/**
 * A project's updates from what it has installed (ue-mcp projects --json)
 * against the newest on the channel (the host's newest), so no daemon has to
 * run. Null while the newest is still being read.
 */
export function updatesOf(p: MachineProject, newest: Newest | null): ProjectUpdates | null {
  if (!newest) return null;
  const s = studioOf(p);
  const parts: PartUpdate[] = [];
  const part = (o: Omit<PartUpdate, "available">): PartUpdate => ({ ...o, available: !!o.installed && !!o.latest && isNewer(o.latest, o.installed) });
  if (p.ueMcp.setUp) {
    const v = p.ueMcp.bridge?.version ?? null;
    parts.push(part({
      part: "bridge", name: "Bridge plugin", installed: v, latest: newest.ueMcp ?? null, error: newest.errors?.ueMcp,
      installs: spaced(`The bridge plugin from ue-mcp ${newest.ueMcp ?? ""}, into ${p.name}'s Plugins folder in place of ${v ?? "the one there"}.`),
    }));
  }
  if (s.installed) {
    parts.push(part({
      part: "studio", name: "Studio", installed: s.version, latest: newest.studio ?? null, error: newest.errors?.studio,
      installs: spaced(`Studio ${newest.studio ?? ""}, the panel and its agent. The project's ue-mcp restarts to load it.`),
    }));
    if (s.plugin) {
      parts.push(part({
        part: "plugin", name: "Editor plugin", installed: s.plugin === "?" ? null : s.plugin, latest: newest.plugin ?? null, error: newest.errors?.plugin,
        installs: spaced(`The UE_MCP_Studio editor plugin ${newest.plugin ?? ""} for UE ${p.engine.version ?? "?"}, swapped into the project's Plugins folder. Unreal restarts if it is open.`),
      }));
    }
  }
  const waiting = parts.filter((x) => x.available);
  const missing = parts.filter((x) => !x.latest);
  const unchecked = missing.length ? missing.map((x) => x.error).find(Boolean) ?? `the newest ${missing[0].name.toLowerCase()} is not known.` : null;
  const via = !waiting.length ? null : s.installed ? "studio" : "ue-mcp";
  const names = waiting.map((x) => `${x.part === "studio" ? "Studio" : `the ${x.name.toLowerCase()}`} ${x.latest}`);
  const joined = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0];
  if (!parts.length) return { parts, waiting, via, unchecked: null, pill: "", tone: "dim", line: "Not set up for ue-mcp, so there is nothing to update." };
  if (waiting.length) return { parts, waiting, via, unchecked, pill: "Update available", tone: "warn", line: `Ready to install: ${joined}.` };
  if (unchecked) return { parts, waiting, via, unchecked, pill: "Not checked", tone: "warn", line: `Could not check: ${unchecked}` };
  return { parts, waiting, via, unchecked, pill: "Up to date", tone: "ok", line: `Up to date on ${channelLabel(newest.channel ?? "stable")}.` };
}

/**
 * How Update runs for a project (#363):
 * - "window": in the project's Studio, which waits for running turns and asks
 *   the sessions using the editor.
 * - "direct": for a project with Studio whose daemon is not running and whose
 *   editor is closed, from this app with no window, by ue-mcp update
 *   --apply-only for the bridge plugin and ue-mcp install studio for Studio
 *   and the editor plugin. Nothing is using the files those replace.
 * - "ue-mcp": a project without Studio, by ue-mcp update --apply-only.
 * Until this session's read is in, or while the daemon's state is unknown, a
 * Studio project takes the window, which works either way.
 */
export type UpdateRoute = "window" | "direct" | "ue-mcp";

export function updateRoute(u: ProjectUpdates | null, p: MachineProject, live: Record<string, Live> | null, verified: boolean): UpdateRoute | null {
  if (!u?.via) return null;
  if (u.via === "ue-mcp") return "ue-mcp";
  return verified && !p.editor.running && !running(p, live) ? "direct" : "window";
}

/** What Update does for this project, said before it runs. */
export function updateHow(u: ProjectUpdates, p: MachineProject, route: UpdateRoute | null = null): string {
  if (route === "direct") {
    const steps = [
      u.waiting.some((x) => x.part === "bridge") ? "ue-mcp update --apply-only" : "",
      u.waiting.some((x) => x.part === "studio" || x.part === "plugin") ? "ue-mcp install studio" : "",
    ].filter(Boolean);
    return `Runs ${steps.join(", then ")} for ${p.name}. Its daemon is not running, so Studio does not open.`;
  }
  if (u.via === "studio") return `Opens ${p.name}'s Studio on its Updates card, which installs each part in turn.`;
  if (u.via === "ue-mcp") return p.editor.running ? `Close ${p.name} in Unreal first: the bridge plugin cannot be replaced while the editor has it loaded.` : `Runs ue-mcp update --apply-only for ${p.name}.`;
  return "";
}

/** An IDE's short name, for a button. */
export function ideShort(kind: IdeKind): string {
  return kind === "vs" ? "Visual Studio" : kind === "vscode" ? "VS Code" : "Rider";
}

/** What an IDE opens for the project, said in its button's tooltip and the Open with... list. */
export function ideOpens(ide: Ide, info: IdeInfo, p: MachineProject): string {
  if (ide.kind === "vs") return info.solution ? `Opens ${baseName(info.solution)}` : "No solution yet: offers to generate the project files";
  if (ide.kind === "vscode") return info.workspace ? `Opens ${baseName(info.workspace)}` : "Opens the project folder";
  return `Opens ${baseName(info.solution ?? p.uproject)}`;
}

/** Open in IDE's label, tooltip and whether it can be pressed, from what the host found. */
export function ideButton(info: IdeInfo | null, p: MachineProject): { label: string; title: string; ide: Ide | null } {
  if (!info) return { label: "Open in IDE", title: "Looking for IDEs on this computer", ide: null };
  const ide = info.ides?.find((x) => x.id === info.chosen) ?? null;
  if (!ide) return { label: "Open in IDE", title: info.error ?? "No IDE was found. UE-MCP looks for Visual Studio, VS Code and Rider.", ide: null };
  return { label: `Open in ${ideShort(ide.kind)}`, title: `${ide.name}. ${ideOpens(ide, info, p)}.`, ide };
}

/** "Stable" or "Beta", as Studio's Updates card names the channel. */
export function channelLabel(c: Channel): string {
  return c === "beta" ? "Beta" : "Stable";
}

/** The UE-MCP row's line: the version here, the channel and its newest release, or why it was not checked. */
export function appUpdateLine(version: string, u: AppUpdate | null, channel: Channel, installing: boolean): string {
  const on = channelLabel(u?.channel ?? channel);
  if (installing) return "Installing. UE-MCP Launcher restarts when it is done.";
  if (!u) return `UE-MCP Launcher ${version}, on ${on}.`;
  if (!u.ok) return `Could not check ${on}: ${u.error ?? "no answer"}`;
  if (u.newer) return `UE-MCP Launcher ${u.version} is ready to install from ${on}. You have ${version}.`;
  if (!u.version || u.version === version) return `UE-MCP Launcher ${version}, the newest on ${on}.`;
  return `UE-MCP Launcher ${version}. The newest on ${on} is ${u.version}.`;
}
