/**
 * Session backup and restore (#345): the portable file, and the automatic
 * backups' settings and last run. See apps/agent/src/session-backup.ts.
 */

export const BUNDLE_FORMAT = "ue-mcp-studio.sessions";

/** Every session of a project, as Studio stores each. Not redacted: it is for restoring. */
export interface SessionBundle {
  format: typeof BUNDLE_FORMAT;
  version: 1;
  project: string;
  exportedAt: string;
  sessions: Array<Record<string, unknown> & { id: string; title: string }>;
}

/** POST /sessions/import: added with their own id, added under a new id (the id was taken by a different session), the same as one here, unreadable. */
export interface ImportResult {
  imported: number;
  renamed: number;
  skipped: number;
  invalid: number;
  /** The ids of the sessions added. */
  sessions: string[];
}

export interface BackupSettings {
  /** An absolute folder on this computer, or null for no automatic backups. */
  folder: string | null;
  /** How many of this project's backups the folder keeps. */
  keep: number;
  everyHours: number;
}

export const BACKUP_DEFAULTS: BackupSettings = { folder: null, keep: 10, everyHours: 24 };

export interface BackupUpdate {
  folder?: string | null;
  keep?: number;
  everyHours?: number;
}

/** GET /backups. */
export interface BackupState {
  settings: BackupSettings;
  lastAt: string | null;
  lastFile: string | null;
  lastError: string | null;
  /** Where Studio keeps this project's sessions. */
  sessionsDir: string;
  /** How many sessions there are. */
  count: number;
}

/** "3 sessions added, 1 already here.": what an import did, as both clients say it. */
export function importLine(r: Pick<ImportResult, "imported" | "renamed" | "skipped" | "invalid">): string {
  const added = r.imported + r.renamed;
  const parts = [
    added ? `${added} ${added === 1 ? "session" : "sessions"} added` : "No sessions added",
    r.renamed ? `${r.renamed} under a new id, since a different session here had the same id` : "",
    r.skipped ? `${r.skipped} already here` : "",
    r.invalid ? `${r.invalid} unreadable` : "",
  ].filter(Boolean);
  return `${parts.join(", ")}.`;
}

/** The name an exported bundle is saved under. */
export const bundleFileName = (project: string): string => `studio-sessions-${slug(project)}.json`;

const slug = (project: string) => project.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "project";

/** The start every backup of a project shares, so pruning never touches another project's files or anything else in the folder. */
export const backupPrefix = (project: string): string => `studio-sessions-${slug(project)}-`;

/** studio-sessions-vale-2026-12-11T01-02-03Z.json: sorts by time. */
export const backupFileName = (project: string, at: Date): string => `${backupPrefix(project)}${at.toISOString().replace(/\.\d+Z$/, "Z").replace(/:/g, "-")}.json`;

export const isBackupFile = (project: string, name: string): boolean => name.startsWith(backupPrefix(project)) && /\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}Z\.json$/.test(name);
