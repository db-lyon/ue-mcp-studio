/**
 * Sessions (#345), the phone's form of the web card: where the computer
 * keeps them, every session in one file and read back, and the computer's
 * automatic backups into a folder on it.
 */
import { useEffect, useMemo, useState } from "react";
import { View } from "react-native";
import { HttpError, notThere, studioApi, type StudioApi } from "@ue-mcp-studio/client-core";
import { bundleFileName, importLine, type BackupState } from "@ue-mcp-studio/shared";
import { Banner, Button, Card, Input, T } from "../../ui";
import { CardLabel } from "./controls";
import { PathText } from "./NativePanel";
import { pickTextFile, saveToFolder, shareText } from "../../native/export-file";
import { useProjectNav } from "../../nav";

type BackupApi = Pick<StudioApi, "sessionsBackup" | "importSessions" | "backups" | "setBackups" | "runBackup">;

const errorOf = (e: unknown) => (e instanceof HttpError ? e.message : e instanceof Error ? e.message : "Studio not reachable");

export function SessionsBackupCard() {
  const { project } = useProjectNav();
  const api = useMemo(() => studioApi(project.transport), [project.transport]);
  return <SessionsBackup api={api} />;
}

export function SessionsBackup({ api }: { api: BackupApi }) {
  const [state, setState] = useState<BackupState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [folder, setFolder] = useState("");
  const [keep, setKeep] = useState("10");
  const [hours, setHours] = useState("24");
  const [busy, setBusy] = useState(false);
  /** An older agent without the backup routes: the card is left out, as other parts are. */
  const [absent, setAbsent] = useState(false);

  const take = (s: BackupState) => {
    setState(s);
    setFolder(s.settings.folder ?? "");
    setKeep(String(s.settings.keep));
    setHours(String(s.settings.everyHours));
  };
  useEffect(() => {
    api.backups().then(take, (e) => (notThere(e) ? setAbsent(true) : setError(errorOf(e))));
  }, [api]);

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
  const exportAll = (how: "folder" | "share") => act(async () => {
    const b = await api.sessionsBackup();
    const name = bundleFileName(b.project);
    const text = JSON.stringify(b);
    const n = `${b.sessions.length} ${b.sessions.length === 1 ? "session" : "sessions"}`;
    if (how === "share") {
      await shareText(name, text);
      setNote(`Shared ${n}. The file holds them as they are, so keep it private.`);
    } else {
      const where = await saveToFolder(name, "application/json", text);
      if (where) setNote(`Saved ${n} to ${where}. The file holds them as they are, so keep it private.`);
    }
  });
  const importFile = () => act(async () => {
    const f = await pickTextFile();
    if (!f) return;
    let bundle: unknown;
    try {
      bundle = JSON.parse(f.text);
    } catch {
      throw new Error(`${f.name} is not JSON.`);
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
      <Card>
        <CardLabel>Sessions</CardLabel>
        {error ? <Banner kind="bad" role="alert"><T>{error}</T></Banner> : <T tone="muted">Reading the backup settings</T>}
      </Card>
    );
  }
  const dirty = (folder.trim() || null) !== state.settings.folder || Number(keep) !== state.settings.keep || Number(hours) !== state.settings.everyHours;
  return (
    <Card>
      <CardLabel>Sessions</CardLabel>
      <View style={{ gap: 10 }}>
        <T size={12} tone="dim">The computer keeps this project's {state.count} {state.count === 1 ? "session" : "sessions"} in this folder:</T>
        <PathText p={state.sessionsDir} />
        <T size={12} tone="dim">Reinstalling Windows or moving to another computer leaves them behind, so keep a backup.</T>
        <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
          <Button title="Save all to a folder" disabled={busy} onPress={() => void exportAll("folder")} />
          <Button title="Share all" disabled={busy} onPress={() => void exportAll("share")} />
          <Button title="Import sessions" disabled={busy} onPress={() => void importFile()} />
        </View>
        <T weight={600}>Automatic backups</T>
        <T size={12} tone="dim">A folder on the computer, such as a synced drive.</T>
        <Input accessibilityLabel="Backup folder" value={folder} placeholder="D:\Backups\Studio" onChangeText={setFolder} autoCapitalize="none" autoCorrect={false} />
        <View style={{ flexDirection: "row", gap: 12, flexWrap: "wrap" }}>
          <View style={{ gap: 4 }}>
            <T size={12} tone="muted">Keep the newest</T>
            <Input accessibilityLabel="Keep the newest" value={keep} onChangeText={setKeep} keyboardType="number-pad" style={{ width: 120 }} />
          </View>
          <View style={{ gap: 4 }}>
            <T size={12} tone="muted">Every (hours)</T>
            <Input accessibilityLabel="Every (hours)" value={hours} onChangeText={setHours} keyboardType="number-pad" style={{ width: 120 }} />
          </View>
        </View>
        <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
          <Button title="Save" variant="primary" disabled={busy || !dirty} onPress={() => void save()} />
          <Button title="Back up now" disabled={busy || !state.settings.folder} onPress={() => void runNow()} />
        </View>
        <T size={12} tone="dim">
          {!state.settings.folder ? "Off: choose a folder to turn backups on." : state.lastAt ? `Last backup ${new Date(state.lastAt).toLocaleString()}: ${state.lastFile}.` : "No backup yet. The first runs within a few minutes."}
        </T>
        {state.lastError ? <Banner kind="bad" role="alert"><T>{state.lastError}</T></Banner> : null}
        {note ? <Banner kind="ok" role="status"><T>{note}</T></Banner> : null}
        {error ? <Banner kind="bad" role="alert"><T>{error}</T></Banner> : null}
      </View>
    </Card>
  );
}
