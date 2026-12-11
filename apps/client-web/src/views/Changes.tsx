import { useCallback, useEffect, useState } from "react";
import { authorLine, changesBySession, isTextChange, type ChangeDiff, type ChangedFile, type ChangesList, type RevertPreview } from "@ue-mcp-studio/shared";
import { api } from "../api";
import { GitDiffLine } from "../chat/VcsChip";

/**
 * The Changes tab (#3): the project's changed files grouped by the session
 * that changed them, the user's own last. A file shows its state, whether it
 * has unsaved edits in the editor, and its diff: text inline, a package in
 * the editor's own diff. A session's changes can be reverted after a preview
 * of everything that would be lost.
 */
export function ChangesView({ events, onSession }: { events: unknown[]; onSession: (id: string) => void }) {
  const [list, setList] = useState<ChangesList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const load = useCallback(() => {
    setLoading(true);
    api.changes().then(
      (l) => {
        setList(l);
        setError(null);
        setLoading(false);
      },
      (e: Error) => {
        setError(e.message);
        setLoading(false);
      },
    );
  }, []);
  useEffect(load, [load]);
  // A finished call or a revert may have changed files: read again once they settle.
  useEffect(() => {
    if (!events.length) return;
    const t = setTimeout(load, 1500);
    return () => clearTimeout(t);
  }, [events.length, load]);

  const groups = list ? changesBySession(list.files) : [];
  return (
    <div className="ctab">
      <div className="row ctab-head">
        <h2>Changes</h2>
        {list && <span className="dim small">{list.provider ? `Source control: ${list.provider}` : "Source control not connected"}</span>}
        <span className="spacer" />
        <button className="ghost small-button" disabled={loading} onClick={load}>{loading ? "Refreshing" : "Refresh"}</button>
      </div>
      {error && <div className="banner bad small" role="alert">{error} <button className="ghost small-button" onClick={load}>Try again</button></div>}
      {list?.warning && <div className="banner warn small">{list.warning}</div>}
      {!list && !error && <div className="ctab-loading" role="status"><span className="spinner" aria-hidden="true" /> Reading the project's changes</div>}
      {list && list.files.length === 0 && <p className="muted">No changes in the project.</p>}
      {groups.map((g) => (
        <SessionGroup key={g.sessionId ?? "you"} sessionId={g.sessionId} title={g.title} files={g.files} canRevert={!!list?.provider} onSession={onSession} onReverted={load} />
      ))}
    </div>
  );
}

function SessionGroup({ sessionId, title, files, canRevert, onSession, onReverted }: {
  sessionId: string | null;
  title: string;
  files: ChangedFile[];
  canRevert: boolean;
  onSession: (id: string) => void;
  onReverted: () => void;
}) {
  const [preview, setPreview] = useState<RevertPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const ask = () => {
    if (!sessionId) return;
    setBusy(true);
    setError(null);
    setDone(null);
    api.revertPreview(sessionId).then((p) => { setPreview(p); setBusy(false); }, (e: Error) => { setError(e.message); setBusy(false); });
  };
  const revert = () => {
    if (!sessionId) return;
    setBusy(true);
    api.revertSession(sessionId).then(
      (r) => {
        setPreview(null);
        setBusy(false);
        setDone(r.failed.length ? `Reverted ${r.reverted.length}; ${r.failed.length} could not be reverted: ${r.failed.map((f) => `${f.file} (${f.reason})`).join(", ")}` : `Reverted ${r.reverted.length} file${r.reverted.length === 1 ? "" : "s"}.`);
        onReverted();
      },
      (e: Error) => { setError(e.message); setBusy(false); },
    );
  };
  const revertable = files.some((f) => f.canRevert);
  return (
    <section className="ctab-group card" aria-label={sessionId ? `Changes by ${title}` : "Your changes"}>
      <div className="row ctab-group-head">
        <strong>{title}</strong>
        <span className="dim small">{files.length} file{files.length === 1 ? "" : "s"}</span>
        <span className="spacer" />
        {sessionId && <button className="ghost small-button" onClick={() => onSession(sessionId)}>Open session</button>}
        {sessionId && canRevert && revertable && !preview && <button className="small-button" disabled={busy} onClick={ask}>Revert this session's changes</button>}
      </div>
      {error && <div className="banner bad small" role="alert">{error}</div>}
      {done && <div className="banner small" role="status">{done}</div>}
      {preview && (
        <div className="ctab-preview" role="group" aria-label="What reverting would lose">
          {preview.files.length === 0 ? <p className="small">Nothing of this session's can be reverted.</p> : (
            <>
              <p className="small">Reverting puts {preview.files.length} file{preview.files.length === 1 ? "" : "s"} back to the repository's version. This cannot be undone.</p>
              <ul className="ctab-preview-list mono small">
                {preview.files.map((f) => (
                  <li key={f}>
                    {f}
                    {preview.unsaved.includes(f) && <span className="ctab-flag warn"> unsaved editor edits are lost</span>}
                    {preview.shared.find((x) => x.file === f) && <span className="ctab-flag warn"> also changed by {preview.shared.find((x) => x.file === f)!.others.join(", ")}</span>}
                  </li>
                ))}
              </ul>
            </>
          )}
          {preview.kept.length > 0 && <p className="dim small">Kept, since source control cannot revert them: {preview.kept.join(", ")}</p>}
          <div className="row form-actions">
            <span className="spacer" />
            <button className="ghost" disabled={busy} onClick={() => setPreview(null)}>Cancel</button>
            {preview.files.length > 0 && <button className="danger-button" disabled={busy} onClick={revert}>Revert {preview.files.length} file{preview.files.length === 1 ? "" : "s"}</button>}
          </div>
        </div>
      )}
      <ul className="ctab-files">
        {files.map((f) => <FileRow key={f.file} file={f} groupSession={sessionId} />)}
      </ul>
    </section>
  );
}

function FileRow({ file, groupSession }: { file: ChangedFile; groupSession: string | null }) {
  const [diff, setDiff] = useState<ChangeDiff | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const text = isTextChange(file.file);
  // Other authors than the group's own, or the subagent that did it, say so on the row.
  const others = file.by.filter((a) => a.sessionId !== groupSession || a.agent);
  const showDiff = () => {
    if (open) return setOpen(false);
    setBusy(true);
    setNote(null);
    api.changeDiff(file.file).then(
      (d) => {
        setBusy(false);
        if (d.kind === "text") {
          setDiff(d);
          setOpen(true);
        } else setNote(d.opened ? "Opened in the editor's diff." : "The editor did not open a diff.");
      },
      (e: Error) => { setBusy(false); setNote(e.message); },
    );
  };
  const openAsset = () => {
    if (!file.packageName) return;
    setNote(null);
    api.openAsset(file.packageName).then(() => setNote("Opened in the editor."), (e: Error) => setNote(e.message));
  };
  return (
    <li className="ctab-file">
      <div className="row">
        <span className="mono small ctab-path" title={file.file}>{file.file}</span>
        <span className="ctab-state small">{file.state}</span>
        {file.unsaved && file.state !== "Not saved" && <span className="ctab-flag warn small">not saved</span>}
        <span className="spacer" />
        {file.packageName && <button className="ghost small-button" onClick={openAsset}>Open</button>}
        {file.state !== "Not saved" && <button className="ghost small-button" disabled={busy} onClick={showDiff}>{text ? (open ? "Hide diff" : "Diff") : "Diff in editor"}</button>}
      </div>
      {others.length > 0 && <div className="dim small">{others.some((a) => a.sessionId !== groupSession) && groupSession ? "Also changed by" : "Changed by"} {authorLine(others)}</div>}
      {note && <div className="dim small" role="status">{note}</div>}
      {open && diff?.kind === "text" && (diff.identical ? <p className="muted small">No text changes.</p> : <pre className="diff">{diff.diff.split("\n").map((l, i) => <GitDiffLine key={i} line={l} />)}</pre>)}
    </li>
  );
}
