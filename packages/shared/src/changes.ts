/**
 * The Changes tab (#3): what changed in the project and which session changed
 * it. The files and their states come from the editor's source control
 * provider (ue-mcp's source_control category); who changed each one comes
 * from what each session recorded: the assets and actors its editor calls
 * changed and the files it wrote. A file no session touched was changed by
 * the user.
 */

/** A session, and the subagent within it, that changed a file. */
export interface ChangeAuthor {
  sessionId: string;
  title: string;
  /** The subagent that made the change, by its task; absent for the main agent. */
  agent?: string;
}

export interface ChangedFile {
  /** The file, relative to the project folder with forward slashes, or absolute when it lies outside it. */
  file: string;
  /** A package's long name (/Game/Maps/Arena), where the file is one. */
  packageName?: string;
  /** The provider's word for the state (Modified, Added, Checked out), or "Not saved" for an edit only in the editor. */
  state: string;
  /** Changed in the editor and not saved to disk yet. */
  unsaved: boolean;
  /** The provider can revert it. False for an edit only in the editor. */
  canRevert: boolean;
  /** The sessions that changed it, oldest first; empty when no session did, so the user did. */
  by: ChangeAuthor[];
}

export interface ChangesList {
  /** The provider's name, or null when none is set up or the editor is not connected. */
  provider: string | null;
  files: ChangedFile[];
  /** Why the provider's list is missing or partial; the files then are only what sessions recorded. */
  warning?: string;
  at: string;
}

/** What reverting a session's changes would lose, shown before the user confirms. */
export interface RevertPreview {
  sessionId: string;
  /** The files the provider will revert. */
  files: string[];
  /** Of those, the ones with edits in the editor that are not saved: lost too. */
  unsaved: string[];
  /** Files another session also changed, with those sessions' titles: their changes go too. */
  shared: Array<{ file: string; others: string[] }>;
  /** The session's changes the provider cannot revert, such as an edit only in the editor. */
  kept: string[];
}

/** GET /changes/diff: a text file's unified diff, or a package's diff opened in the editor. */
export type ChangeDiff = { kind: "text"; diff: string; identical: boolean; truncated: boolean } | { kind: "editor"; opened: boolean };

export interface RevertResult {
  reverted: string[];
  failed: Array<{ file: string; reason: string }>;
}

/** Whether a file's diff is text Studio can show; a package's opens in the editor instead. */
export const isTextChange = (file: string): boolean => !/\.(uasset|umap|ubulk|uexp)$/i.test(file);

/** "you", or the sessions (and subagents) that changed a file, for one line. */
export function authorLine(by: readonly ChangeAuthor[]): string {
  if (by.length === 0) return "you";
  return by.map((a) => (a.agent ? `${a.title} (subagent: ${a.agent})` : a.title)).join(", ");
}

/** The changed files grouped by session, in first-change order, with the user's own last. */
export function changesBySession(files: readonly ChangedFile[]): Array<{ sessionId: string | null; title: string; files: ChangedFile[] }> {
  const groups = new Map<string | null, { sessionId: string | null; title: string; files: ChangedFile[] }>();
  for (const f of files) {
    const keys = f.by.length ? [...new Map(f.by.map((a) => [a.sessionId, a.title])).entries()] : [[null, "You"] as const];
    for (const [id, title] of keys) {
      const g = groups.get(id) ?? { sessionId: id, title, files: [] };
      g.files.push(f);
      groups.set(id, g);
    }
  }
  const mine = groups.get(null);
  groups.delete(null);
  return [...groups.values(), ...(mine ? [mine] : [])];
}
