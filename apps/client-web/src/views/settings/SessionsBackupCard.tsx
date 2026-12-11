import { useEffect, useRef, useState } from "react";
import { bundleFileName, importLine, type BackupState } from "@ue-mcp-studio/shared";
import { ApiError, api, notThere } from "../../api";
import { downloadText } from "../../chat/ExportDialog";
import { Card } from "./controls";
import { Path } from "./NativePanel";

const errorOf = (e: unknown) => (e instanceof ApiError ? e.message : "Studio not reachable");

/**
 * Sessions (#345): where Studio keeps them, every session in one file and
 * read back, and automatic backups into a folder on this computer.
 */
export function SessionsBackupCard() {
  const [state, setState] = useState<BackupState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [folder, setFolder] = useState("");
  const [keep, setKeep] = useState("10");
  const [hours, setHours] = useState("24");
  const [busy, setBusy] = useState(false);
  /** An older agent without the backup routes: the card is left out, as other parts are. */
  const [absent, setAbsent] = useState(false);
  const file = useRef<HTMLInputElement>(null);

  const take = (s: BackupState) => {
    setState(s);
    setFolder(s.settings.folder ?? "");
    setKeep(String(s.settings.keep));
    setHours(String(s.settings.everyHours));
  };
  useEffect(() => {
    api.backups().then(take, (e) => (notThere(e) ? setAbsent(true) : setError(errorOf(e))));
  }, []);

  const act = async (f: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      await f();
    } catch (e) {
      setError(errorOf(e));
    } finally {
      setBusy(false);
    }
  };
  const exportAll = () => act(async () => {
    const b = await api.sessionsBackup();
    downloadText(bundleFileName(b.project), "application/json", JSON.stringify(b));
    setNote(`Saved ${b.sessions.length} ${b.sessions.length === 1 ? "session" : "sessions"}. The file holds them as they are, so keep it private.`);
  });
  const importFile = (f: File) => act(async () => {
    let bundle: unknown;
    try {
      bundle = JSON.parse(await f.text());
    } catch {
      throw new ApiError(400, `${f.name} is not JSON.`);
    }
    setNote(importLine(await api.importSessions(bundle)));
    take(await api.backups());
  });
  const save = () => act(async () => {
    take(await api.setBackups({ folder: folder.trim() || null, keep: Number(keep), everyHours: Number(hours) }));
    setNote("Saved.");
  });
  const runNow = () => act(async () => take(await api.runBackup()));

  if (absent) return null;
  if (!state) {
    return (
      <Card label="Sessions">
        {error ? <p className="error small" role="alert">{error}</p> : <p className="cfg-note"><span className="spinner small" /> Reading the backup settings</p>}
      </Card>
    );
  }
  const dirty = (folder.trim() || null) !== state.settings.folder || Number(keep) !== state.settings.keep || Number(hours) !== state.settings.everyHours;
  return (
    <Card label="Sessions" className="sessions-backup">
      <p className="cfg-note">Studio keeps this project's {state.count} {state.count === 1 ? "session" : "sessions"} in this folder:</p>
      <Path p={state.sessionsDir} />
      <p className="cfg-note">Reinstalling Windows or moving to another computer leaves them behind, so keep a backup.</p>
      <div className="backup-actions">
        <button disabled={busy} onClick={() => void exportAll()}>Export all sessions</button>
        <button disabled={busy} onClick={() => file.current?.click()}>Import sessions</button>
        <input ref={file} type="file" accept=".json,application/json" hidden aria-label="Sessions file" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void importFile(f); }} />
      </div>
      <h3 className="cfg-sub">Automatic backups</h3>
      <label className="backup-field">Folder<input value={folder} placeholder="For example D:\Backups\Studio, or a synced drive" onChange={(e) => setFolder(e.target.value)} /></label>
      <div className="backup-row">
        <label className="backup-field">Keep the newest<input type="number" min={1} max={365} value={keep} onChange={(e) => setKeep(e.target.value)} /></label>
        <label className="backup-field">Every (hours)<input type="number" min={1} max={720} value={hours} onChange={(e) => setHours(e.target.value)} /></label>
      </div>
      <div className="backup-actions">
        <button className="primary" disabled={busy || !dirty} onClick={() => void save()}>Save</button>
        <button disabled={busy || !state.settings.folder} onClick={() => void runNow()}>Back up now</button>
      </div>
      <p className="cfg-note">
        {!state.settings.folder ? "Off: choose a folder to turn backups on." : state.lastAt ? `Last backup ${new Date(state.lastAt).toLocaleString()}: ${state.lastFile}.` : "No backup yet. The first runs within a few minutes."}
      </p>
      {state.lastError && <p className="error small" role="alert">{state.lastError}</p>}
      {note && <p className="small" role="status">{note}</p>}
      {error && <p className="error small" role="alert">{error}</p>}
    </Card>
  );
}
