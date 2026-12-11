/**
 * Session backup and restore (#345, the local part): every session of the
 * project in one portable file, read back on this machine or another, and
 * automatic backups into a folder the owner chooses (a synced drive works),
 * keeping the newest few. Under /v1/ext/studio:
 *
 *   GET  /sessions/backup   the bundle: every session as Studio stores it
 *   POST /sessions/import   { bundle } -> ImportResult
 *   GET  /backups           BackupState: the settings, the last run, where sessions are stored
 *   PUT  /backups           a BackupUpdate
 *   POST /backups/run       back up now -> BackupState
 *
 * A bundle is not redacted: it is for restoring, so it holds what the
 * sessions hold. The chat export (#22) is the one to share.
 */
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import type { BackupSettings, BackupState, BackupUpdate, ImportResult, SessionBundle } from "@ue-mcp-studio/shared";
import { BACKUP_DEFAULTS, BUNDLE_FORMAT, backupFileName, isBackupFile } from "@ue-mcp-studio/shared";
import type { DaemonExtensionApi } from "ue-mcp/daemon";
import type { SessionStore, StoredSession } from "./sessions.js";

export function bundleOf(store: Pick<SessionStore, "all">, project: string, now = new Date()): SessionBundle {
  return { format: BUNDLE_FORMAT, version: 1, project, exportedAt: now.toISOString(), sessions: store.all() as unknown as SessionBundle["sessions"] };
}

/** A session as it comes back: at rest, with nothing running or waiting, so the runner never resumes a turn from another machine. */
export function atRest(s: StoredSession): StoredSession {
  const { hostTurn: _h, agentRuns: _a, queue: _q, ...rest } = s as StoredSession & Record<string, unknown>;
  return { ...(rest as StoredSession), status: "idle", waitingCause: null, pending: null, crashed: false, mainFree: undefined, approvals: [] } as StoredSession;
}

/**
 * Read a bundle back. A session not here is added with its id; one here
 * already that is the same is skipped; one with the same id but different
 * content comes in under a new id, so nothing here is overwritten.
 */
export function importBundle(store: Pick<SessionStore, "get" | "save">, raw: unknown): ImportResult | string {
  const b = raw as Partial<SessionBundle> | null;
  if (!b || b.format !== BUNDLE_FORMAT || !Array.isArray(b.sessions)) return `not a Studio sessions file (format ${BUNDLE_FORMAT})`;
  const out: ImportResult = { imported: 0, renamed: 0, skipped: 0, invalid: 0, sessions: [] };
  for (const item of b.sessions as unknown[]) {
    const s = item as StoredSession | null;
    if (!s || typeof s.id !== "string" || typeof s.title !== "string" || !Array.isArray(s.transcript) || !Array.isArray(s.messages)) {
      out.invalid++;
      continue;
    }
    const here = store.get(s.id);
    if (here && here.updatedAt === s.updatedAt && here.transcript.length === s.transcript.length) {
      out.skipped++;
      continue;
    }
    const copy = atRest({ ...s, touched: s.touched ?? [], notes: s.notes ?? [], draft: s.draft ?? "" });
    if (here) {
      copy.id = crypto.randomUUID();
      out.renamed++;
    } else out.imported++;
    store.save(copy, { touch: false });
    out.sessions.push(copy.id);
  }
  return out;
}

const clampKeep = (n: unknown): number | null => (typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= 365 ? n : null);
const clampHours = (n: unknown): number | null => (typeof n === "number" && Number.isFinite(n) && n >= 1 && n <= 24 * 30 ? n : null);

/** A settings change checked: the folder must be an existing directory, given as an absolute path. */
export function applyBackupUpdate(prev: BackupSettings, u: BackupUpdate): BackupSettings | string {
  const next = { ...prev };
  if (u.folder !== undefined) {
    if (u.folder === null || u.folder === "") next.folder = null;
    else if (typeof u.folder !== "string" || !path.isAbsolute(u.folder)) return "folder must be an absolute path";
    else {
      try {
        if (!fs.statSync(u.folder).isDirectory()) return `${u.folder} is not a folder`;
      } catch {
        return `${u.folder} does not exist`;
      }
      next.folder = path.normalize(u.folder);
    }
  }
  if (u.keep !== undefined) {
    const k = clampKeep(u.keep);
    if (k === null) return "keep must be a whole number from 1 to 365";
    next.keep = k;
  }
  if (u.everyHours !== undefined) {
    const h = clampHours(u.everyHours);
    if (h === null) return "everyHours must be from 1 to 720";
    next.everyHours = h;
  }
  return next;
}

export interface BackupDeps {
  dataDir: string;
  project: string;
  store: Pick<SessionStore, "all">;
  now?: () => Date;
  log?: (line: string) => void;
}

export function registerBackupRoutes(api: Pick<DaemonExtensionApi, "route" | "dataDir" | "projectDir" | "log" | "events">, store: SessionStore): SessionBackups {
  const project = path.basename(api.projectDir) || "project";
  const backups = new SessionBackups({ dataDir: api.dataDir, project, store, log: (line) => api.log.info(line) });
  backups.schedule();
  api.route("GET", "/sessions/backup", () => ({ body: bundleOf(store, project) }));
  api.route("POST", "/sessions/import", (req) => {
    const r = importBundle(store, (req.body as { bundle?: unknown } | undefined)?.bundle);
    if (typeof r === "string") return { status: 400, body: { error: r } };
    for (const id of r.sessions) api.events.publish("session.changed", { sessionId: id, status: "idle", waitingCause: null });
    return { body: r };
  });
  api.route("GET", "/backups", () => ({ body: backups.view() }));
  api.route("PUT", "/backups", (req) => {
    const r = backups.update((req.body ?? {}) as BackupUpdate);
    return typeof r === "string" ? { status: 400, body: { error: r } } : { body: r };
  });
  api.route("POST", "/backups/run", () => ({ body: backups.run() }));
  return backups;
}

/** The settings and the last run, kept beside the sessions; the backups themselves go to the chosen folder. */
export class SessionBackups {
  private readonly file: string;
  private state: { settings: BackupSettings; lastAt: string | null; lastFile: string | null; lastError: string | null };

  constructor(private readonly d: BackupDeps) {
    this.file = path.join(d.dataDir, "session-backup.json");
    let saved: Partial<typeof this.state> = {};
    try {
      saved = JSON.parse(fs.readFileSync(this.file, "utf-8"));
    } catch {
      // None yet.
    }
    this.state = { settings: { ...BACKUP_DEFAULTS, ...(saved.settings ?? {}) }, lastAt: saved.lastAt ?? null, lastFile: saved.lastFile ?? null, lastError: saved.lastError ?? null };
  }

  private now(): Date {
    return this.d.now?.() ?? new Date();
  }

  private persist(): void {
    try {
      fs.writeFileSync(this.file, JSON.stringify(this.state, null, 2));
    } catch (e) {
      this.d.log?.(`session backup: could not save its settings: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  view(): BackupState {
    return { ...this.state, sessionsDir: path.join(this.d.dataDir, "sessions"), count: this.d.store.all().length };
  }

  update(u: BackupUpdate): BackupState | string {
    const next = applyBackupUpdate(this.state.settings, u);
    if (typeof next === "string") return next;
    this.state.settings = next;
    this.persist();
    return this.view();
  }

  /** Whether a scheduled backup is due: a folder chosen, and none written for everyHours. */
  due(): boolean {
    if (!this.state.settings.folder) return false;
    if (!this.state.lastAt) return true;
    return this.now().getTime() - Date.parse(this.state.lastAt) >= this.state.settings.everyHours * 3_600_000;
  }

  /** Write one backup into the folder, then remove this project's oldest beyond keep. Other files there are never touched. */
  run(): BackupState {
    const folder = this.state.settings.folder;
    const at = this.now();
    if (!folder) {
      this.state.lastError = "No backup folder is chosen.";
      this.persist();
      return this.view();
    }
    try {
      const name = backupFileName(this.d.project, at);
      fs.writeFileSync(path.join(folder, name), JSON.stringify(bundleOf(this.d.store, this.d.project, at)));
      const mine = fs.readdirSync(folder).filter((f) => isBackupFile(this.d.project, f)).sort();
      for (const old of mine.slice(0, Math.max(0, mine.length - this.state.settings.keep))) fs.rmSync(path.join(folder, old), { force: true });
      this.state = { ...this.state, lastAt: at.toISOString(), lastFile: name, lastError: null };
      this.d.log?.(`session backup: wrote ${name} to ${folder}`);
    } catch (e) {
      this.state.lastError = `The backup was not written: ${e instanceof Error ? e.message : String(e)}`;
      this.d.log?.(`session backup: ${this.state.lastError}`);
    }
    this.persist();
    return this.view();
  }

  /** Check every few minutes whether a backup is due. Returns the stop. */
  schedule(everyMs = 10 * 60_000): () => void {
    const tick = () => {
      if (this.due()) this.run();
    };
    const first = setTimeout(tick, 60_000);
    const timer = setInterval(tick, everyMs);
    first.unref?.();
    timer.unref?.();
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }
}
