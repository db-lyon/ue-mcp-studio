/**
 * The Changes tab (#3), under /v1/ext/studio:
 *
 *   GET  /changes                   the project's changed files, each with the sessions that changed it (ChangesList)
 *   GET  /changes/diff?file=        a text file's diff against the repository; a package's opens in the editor's diff
 *   POST /changes/revert            { sessionId, confirm? }: without confirm, what reverting that session's changes would
 *                                   lose (RevertPreview); with it, the revert, unsaved editor edits included (RevertResult)
 *
 * The files and states are the editor's source control provider's
 * (source_control list_changes). Who changed each one is joined from the
 * sessions: the packages their editor calls changed (the session's touched
 * assets, and the level of a touched actor named by its object path) and the
 * files their file tools wrote, with the subagent that did it. A file no
 * session changed is the user's. Without a provider, the list is what the
 * sessions recorded, with the reason the provider's list is missing.
 */
import * as path from "node:path";
import type { ActionResult, DaemonExtensionApi } from "ue-mcp/daemon";
import { isTextChange, type ChangeAuthor, type ChangedFile, type ChangesList, type RevertPreview, type RevertResult, type TranscriptEntry } from "@ue-mcp-studio/shared";
import type { SessionStore, StoredSession } from "./sessions.js";
import { detectVcs, diffOf as vcsDiff, listChanges as vcsChanges } from "./vcs.js";

const FILE_TOOLS = new Set(["write_file", "edit_file"]);

const text = (r: ActionResult): string => r.content.map((c) => c.text ?? "").join("\n");
function json(r: ActionResult): Record<string, unknown> | null {
  try {
    const v = JSON.parse(text(r));
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** A package's long name from an asset or object path: /Game/A/B.B:Sub gives /Game/A/B. */
export function packageOf(p: string): string | null {
  const head = p.split(":")[0].split(".")[0].trim();
  return /^\/[A-Za-z0-9_]+\/./.test(head) ? head : null;
}

/** A file as the tab shows it: relative to the project with forward slashes, or absolute outside it. */
export function projectRelative(projectDir: string, file: string): string {
  const abs = path.resolve(projectDir, file);
  const rel = path.relative(projectDir, abs);
  return (rel && !rel.startsWith("..") && !path.isAbsolute(rel) ? rel : abs).replace(/\\/g, "/");
}

const key = (s: string): string => s.replace(/\\/g, "/").toLowerCase();

/**
 * Who changed what: package names and project-relative files, each with the
 * sessions (and subagents) that changed it, oldest session first.
 */
export function attribution(sessions: readonly StoredSession[], projectDir: string): Map<string, ChangeAuthor[]> {
  const out = new Map<string, ChangeAuthor[]>();
  const add = (k: string, a: ChangeAuthor) => {
    const list = out.get(key(k)) ?? [];
    if (!list.some((x) => x.sessionId === a.sessionId && x.agent === a.agent)) list.push(a);
    out.set(key(k), list);
  };
  const ordered = [...sessions].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  for (const s of ordered) {
    const agents = new Map<string, string>();
    for (const t of s.transcript) {
      if (t.kind === "tool" && t.call.name === "agent") {
        const d = (t.call.input as { description?: unknown } | null)?.description;
        agents.set(t.call.id, typeof d === "string" && d.trim() ? d.trim() : "subagent");
      }
    }
    const author = (parent: string | undefined): ChangeAuthor => ({ sessionId: s.id, title: s.title, ...(parent && agents.has(parent) ? { agent: agents.get(parent)! } : {}) });
    const tools = s.transcript.filter((t): t is Extract<TranscriptEntry, { kind: "tool" }> => t.kind === "tool" && t.call.outcome === "done");
    for (const t of tools) {
      if (!FILE_TOOLS.has(t.call.name)) continue;
      const p = (t.call.input as { path?: unknown } | null)?.path;
      if (typeof p === "string" && p.trim()) add(projectRelative(projectDir, p), author(t.parent));
    }
    for (const item of s.touched) {
      const pkg = packageOf(item.path);
      if (!pkg) continue;
      // The call that named it, for the subagent that made the change.
      const by = tools.find((t) => t.call.name === "ue_mcp" && JSON.stringify(t.call.input ?? {}).includes(pkg));
      add(pkg, author(by?.parent));
    }
  }
  return out;
}

/** The provider's changed files joined with who changed them, and the sessions' unsaved edits the provider cannot see. */
export function joinChanges(raw: Record<string, unknown> | null, sessions: readonly StoredSession[], projectDir: string): ChangedFile[] {
  const who = attribution(sessions, projectDir);
  const files: ChangedFile[] = [];
  const seen = new Set<string>();
  // No provider's list: what the sessions recorded writing and saving, which nothing here can revert.
  if (!raw) {
    for (const s of sessions) {
      for (const t of s.transcript) {
        if (t.kind !== "tool" || t.call.outcome !== "done" || !FILE_TOOLS.has(t.call.name)) continue;
        const p = (t.call.input as { path?: unknown } | null)?.path;
        if (typeof p !== "string" || !p.trim()) continue;
        const file = projectRelative(projectDir, p);
        if (seen.has(key(file))) continue;
        seen.add(key(file));
        files.push({ file, state: "Written", unsaved: false, canRevert: false, by: who.get(key(file)) ?? [] });
      }
      for (const item of s.touched) {
        const pkg = packageOf(item.path);
        if (!item.saved || !pkg || seen.has(key(pkg))) continue;
        seen.add(key(pkg));
        files.push({ file: pkg, packageName: pkg, state: "Saved", unsaved: false, canRevert: false, by: who.get(key(pkg)) ?? [] });
      }
    }
  }
  for (const f of Array.isArray(raw?.files) ? (raw!.files as Array<Record<string, unknown>>) : []) {
    if (typeof f.file !== "string") continue;
    const file = projectRelative(projectDir, f.file);
    const packageName = typeof f.packageName === "string" ? f.packageName : undefined;
    const by = (packageName && who.get(key(packageName))) || who.get(key(file)) || [];
    files.push({ file, ...(packageName ? { packageName } : {}), state: typeof f.state === "string" && f.state ? f.state : "Changed", unsaved: f.unsavedInEditor === true, canRevert: f.canRevert !== false, by });
    seen.add(key(file));
    if (packageName) seen.add(key(packageName));
  }
  // Edits a session made in the editor and has not saved: the provider sees nothing on disk yet.
  for (const s of sessions) {
    for (const item of s.touched) {
      const pkg = packageOf(item.path);
      if (item.saved || !pkg || seen.has(key(pkg))) continue;
      seen.add(key(pkg));
      files.push({ file: pkg, packageName: pkg, state: "Not saved", unsaved: true, canRevert: false, by: who.get(key(pkg)) ?? [] });
    }
  }
  return files;
}

/** The files a revert of this session's changes takes: the provider's files the session changed. */
export function sessionFiles(files: readonly ChangedFile[], sessionId: string): { revert: ChangedFile[]; kept: ChangedFile[] } {
  const mine = files.filter((f) => f.by.some((a) => a.sessionId === sessionId));
  return { revert: mine.filter((f) => f.canRevert), kept: mine.filter((f) => !f.canRevert) };
}

export function registerChangeRoutes(api: DaemonExtensionApi, store: SessionStore): void {
  /** Without the editor's provider: the command-line tool's list (as the top bar reads it), which nothing here reverts. */
  const offline = async (why: string): Promise<ChangesList> => {
    const at = new Date().toISOString();
    const sessions = store.all();
    const cli = await vcsChanges(api.projectDir).catch(() => null);
    if (!cli?.vcs) return { provider: null, files: joinChanges(null, sessions, api.projectDir), warning: `${why} These are the edits sessions recorded.`, at };
    const root = cli.vcs.root ?? api.projectDir;
    const raw = {
      files: cli.changes.map((c) => {
        const abs = c.path.startsWith("//") ? c.path : path.resolve(root, c.path);
        const rel = projectRelative(api.projectDir, abs);
        const m = /^Content\/(.+)\.(uasset|umap)$/i.exec(rel);
        return { file: abs, ...(m ? { packageName: `/Game/${m[1]}` } : {}), state: c.status.charAt(0).toUpperCase() + c.status.slice(1), canRevert: false };
      }),
    };
    return { provider: null, files: joinChanges(raw, sessions, api.projectDir), warning: `${why} The list comes from ${cli.vcs.name} directly; start the editor to revert a session's changes.`, at };
  };

  const list = async (): Promise<ChangesList> => {
    const at = new Date().toISOString();
    const sessions = store.all();
    if (!api.editors().some((e) => e.connected)) return offline("The editor is not running, so its source control provider cannot be read.");
    const r = await api.callAction("source_control", "list_changes", {}).catch((e: unknown) => ({ isError: true, content: [{ type: "text", text: e instanceof Error ? e.message : String(e) }] }) as ActionResult);
    if (r.isError) return offline(`The editor's source control could not list the changes: ${text(r).replace(/^Error(?: \[[A-Z_]+\])?:\s*/, "")}`);
    const raw = json(r);
    const provider = typeof raw?.provider === "string" ? raw.provider : null;
    return { provider, files: joinChanges(raw, sessions, api.projectDir), ...(raw?.truncated === true ? { warning: "Source control listed only the first changes; there are more." } : {}), at };
  };

  api.route("GET", "/changes", async () => ({ body: await list() }));

  api.route("GET", "/changes/diff", async (req) => {
    const file = typeof req.query.file === "string" ? req.query.file : "";
    if (!file) return { status: 400, body: { error: "file is required" } };
    // A text file's diff comes from the command-line tool, editor or not; a package's opens in the editor's own diff.
    if (isTextChange(file)) {
      // The tool reads paths from its own root, which may sit above the project.
      const vcs = await detectVcs(api.projectDir).catch(() => null);
      const fromRoot = vcs?.root && vcs.kind !== "perforce" ? path.relative(vcs.root, path.resolve(api.projectDir, file)).replace(/\\/g, "/") : file;
      const d = await vcsDiff(api.projectDir, fromRoot).catch((e: unknown) => ({ diff: null, reason: e instanceof Error ? e.message : String(e) }));
      return d.diff === null ? { status: 409, body: { error: d.reason ?? "There is no diff to show." } } : { body: { kind: "text", diff: d.diff, identical: d.diff.trim() === "", truncated: false } };
    }
    if (!api.editors().some((e) => e.connected)) return { status: 409, body: { error: "Start the editor to open this asset's diff." } };
    const r = await api.callAction("source_control", "diff", { path: file });
    if (r.isError) return { status: 409, body: { error: text(r).replace(/^Error(?: \[[A-Z_]+\])?:\s*/, "") } };
    const j = json(r) ?? {};
    if (j.kind === "text") return { body: { kind: "text", diff: typeof j.diff === "string" ? j.diff : "", identical: j.identical === true, truncated: j.truncated === true } };
    return { body: { kind: "editor", opened: j.editorDiffOpened === true } };
  });

  api.route("POST", "/changes/revert", async (req) => {
    const b = (req.body ?? {}) as { sessionId?: unknown; confirm?: unknown };
    const sessionId = typeof b.sessionId === "string" ? b.sessionId : "";
    const s = store.get(sessionId);
    if (!s) return { status: 404, body: { error: `no session ${sessionId}` } };
    const changes = await list();
    if (!changes.provider) return { status: 409, body: { error: changes.warning ?? "Source control is not available." } };
    const { revert, kept } = sessionFiles(changes.files, sessionId);
    const paths = revert.map((f) => f.file);
    if (b.confirm !== true) {
      if (paths.length === 0) return { body: { sessionId, files: [], unsaved: [], shared: [], kept: kept.map((f) => f.file) } satisfies RevertPreview };
      const dry = await api.callAction("source_control", "revert", { paths, dryRun: true });
      if (dry.isError) return { status: 409, body: { error: text(dry).replace(/^Error(?: \[[A-Z_]+\])?:\s*/, "") } };
      const j = json(dry) ?? {};
      const would = Array.isArray(j.wouldRevert) ? (j.wouldRevert as Array<{ file?: unknown }>).map((x) => (typeof x.file === "string" ? projectRelative(api.projectDir, x.file) : "")).filter(Boolean) : paths;
      const unsaved = Array.isArray(j.unsavedInEditor) ? (j.unsavedInEditor as unknown[]).filter((x): x is string => typeof x === "string").map((x) => projectRelative(api.projectDir, x)) : [];
      const shared = revert.filter((f) => f.by.some((a) => a.sessionId !== sessionId)).map((f) => ({ file: f.file, others: [...new Set(f.by.filter((a) => a.sessionId !== sessionId).map((a) => a.title))] }));
      return { body: { sessionId, files: would, unsaved, shared, kept: kept.map((f) => f.file) } satisfies RevertPreview };
    }
    if (paths.length === 0) return { body: { reverted: [], failed: [] } satisfies RevertResult };
    const r = await api.callAction("source_control", "revert", { paths, discardUnsaved: true });
    if (r.isError) return { status: 409, body: { error: text(r).replace(/^Error(?: \[[A-Z_]+\])?:\s*/, "") } };
    const j = json(r) ?? {};
    const reverted = Array.isArray(j.reverted) ? (j.reverted as unknown[]).filter((x): x is string => typeof x === "string").map((x) => projectRelative(api.projectDir, x)) : paths;
    const failed = Array.isArray(j.failed) ? (j.failed as Array<{ file?: unknown; path?: unknown; reason?: unknown }>).map((x) => ({ file: projectRelative(api.projectDir, String(x.file ?? x.path ?? "")), reason: String(x.reason ?? "") })) : [];
    // The session's record of what it touched no longer holds for what was put back.
    const back = new Set(reverted.map(key));
    s.touched = s.touched.filter((t) => {
      const pkg = packageOf(t.path);
      return !(pkg && revert.some((f) => f.packageName && key(f.packageName) === key(pkg) && back.has(key(f.file))));
    });
    store.save(s, { touch: false });
    api.events.publish("changes.changed", {});
    return { body: { reverted, failed } satisfies RevertResult };
  });
}
