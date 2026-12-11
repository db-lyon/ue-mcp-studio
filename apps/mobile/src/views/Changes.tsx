/**
 * The Changes tab (#3), as on the web (client-web views/Changes.tsx): the
 * project's changed files grouped by the session that changed them, the
 * user's own last, each file's state and unsaved flag and its diff, and a
 * session's revert after a preview of what would be lost.
 */
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, ScrollView, Text, View } from "react-native";
import { authorLine, changesBySession, isTextChange, type ChangeDiff, type ChangedFile, type ChangesList, type RevertPreview } from "@ue-mcp-studio/shared";
import { baseFont, Card, ContentButton, font, useTheme, type Theme } from "../ui";
import { useProjectNav } from "../nav";
import { GitDiffLine } from "../screens/git/ChangesSheet";

const small = (t: Theme, color: string) => ({ ...baseFont(t), fontSize: 12, lineHeight: 17, color });
const mono = (t: Theme, color: string) => ({ ...font(t, "mono", 400, 12, 1.4), color });

export function ChangesScreen({ events, onSession }: { events: unknown[]; onSession: (id: string) => void }) {
  const t = useTheme();
  const { api } = useProjectNav();
  const [list, setList] = useState<ChangesList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const load = useCallback(() => {
    setLoading(true);
    api.changes().then((l) => { setList(l); setError(null); setLoading(false); }, (e: Error) => { setError(e.message); setLoading(false); });
  }, [api]);
  useEffect(load, [load]);
  useEffect(() => {
    if (!events.length) return;
    const timer = setTimeout(load, 1500);
    return () => clearTimeout(timer);
  }, [events.length, load]);
  const groups = list ? changesBySession(list.files) : [];
  return (
    <ScrollView contentContainerStyle={{ gap: 12, paddingBottom: 24 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <Text accessibilityRole="header" style={{ ...font(t, "sans", 700, 18, 1.3), color: t.c.text }}>Changes</Text>
        {list ? <Text style={small(t, t.c.dim)}>{list.provider ? `Source control: ${list.provider}` : "Source control not connected"}</Text> : null}
        <View style={{ flex: 1 }} />
        <ContentButton kind="ghost" small title={loading ? "Refreshing" : "Refresh"} disabled={loading} onPress={load} />
      </View>
      {error ? <Text accessibilityRole="alert" style={small(t, t.c.badText)}>{error}</Text> : null}
      {list?.warning ? <Text style={small(t, t.c.warnText)}>{list.warning}</Text> : null}
      {!list && !error ? (
        <View accessibilityLabel="Reading the project's changes" style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <ActivityIndicator color={t.c.accent} />
          <Text style={small(t, t.c.muted)}>Reading the project's changes</Text>
        </View>
      ) : null}
      {list && list.files.length === 0 ? <Text style={small(t, t.c.muted)}>No changes in the project.</Text> : null}
      {groups.map((g) => (
        <SessionGroup key={g.sessionId ?? "you"} sessionId={g.sessionId} title={g.title} files={g.files} canRevert={!!list?.provider} onSession={onSession} onReverted={load} />
      ))}
    </ScrollView>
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
  const t = useTheme();
  const { api } = useProjectNav();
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
    <Card style={{ gap: 8 }}>
      <View accessibilityLabel={sessionId ? `Changes by ${title}` : "Your changes"} style={{ flexDirection: "row", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
        <Text style={{ ...font(t, "sans", 700, t.base.size, 1.3), color: t.c.text }}>{title}</Text>
        <Text style={small(t, t.c.dim)}>{files.length} file{files.length === 1 ? "" : "s"}</Text>
      </View>
      {sessionId ? (
        <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
          <ContentButton kind="ghost" small title="Open session" onPress={() => onSession(sessionId)} />
          {canRevert && revertable && !preview ? <ContentButton small title="Revert this session's changes" disabled={busy} onPress={ask} /> : null}
        </View>
      ) : null}
      {error ? <Text accessibilityRole="alert" style={small(t, t.c.badText)}>{error}</Text> : null}
      {done ? <Text accessibilityLiveRegion="polite" style={small(t, t.c.text)}>{done}</Text> : null}
      {preview ? (
        <View accessibilityLabel="What reverting would lose" style={{ borderLeftWidth: 3, borderLeftColor: t.c.bad, paddingLeft: 10, gap: 6 }}>
          {preview.files.length === 0 ? <Text style={small(t, t.c.text)}>Nothing of this session's can be reverted.</Text> : (
            <>
              <Text style={small(t, t.c.text)}>Reverting puts {preview.files.length} file{preview.files.length === 1 ? "" : "s"} back to the repository's version. This cannot be undone.</Text>
              {preview.files.map((f) => {
                const shared = preview.shared.find((x) => x.file === f);
                return (
                  <Text key={f} style={mono(t, t.c.text)}>
                    {f}
                    {preview.unsaved.includes(f) ? <Text style={small(t, t.c.warnText)}> unsaved editor edits are lost</Text> : null}
                    {shared ? <Text style={small(t, t.c.warnText)}> also changed by {shared.others.join(", ")}</Text> : null}
                  </Text>
                );
              })}
            </>
          )}
          {preview.kept.length > 0 ? <Text style={small(t, t.c.dim)}>Kept, since source control cannot revert them: {preview.kept.join(", ")}</Text> : null}
          <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8, flexWrap: "wrap" }}>
            <ContentButton kind="ghost" title="Cancel" disabled={busy} onPress={() => setPreview(null)} />
            {preview.files.length > 0 ? <ContentButton kind="danger" title={`Revert ${preview.files.length} file${preview.files.length === 1 ? "" : "s"}`} disabled={busy} onPress={revert} /> : null}
          </View>
        </View>
      ) : null}
      {files.map((f) => <FileRow key={f.file} file={f} groupSession={sessionId} />)}
    </Card>
  );
}

function FileRow({ file, groupSession }: { file: ChangedFile; groupSession: string | null }) {
  const t = useTheme();
  const { api } = useProjectNav();
  const [diff, setDiff] = useState<ChangeDiff | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const text = isTextChange(file.file);
  const others = file.by.filter((a) => a.sessionId !== groupSession || a.agent);
  const showDiff = () => {
    if (open) return setOpen(false);
    setBusy(true);
    setNote(null);
    api.changeDiff(file.file).then(
      (d) => {
        setBusy(false);
        if (d.kind === "text") { setDiff(d); setOpen(true); } else setNote(d.opened ? "Opened in the editor's diff." : "The editor did not open a diff.");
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
    <View style={{ borderTopWidth: 1, borderTopColor: t.c.line, paddingTop: 6, gap: 4 }}>
      <Text style={mono(t, t.c.text)} selectable>{file.file}</Text>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <Text style={small(t, t.c.muted)}>{file.state}</Text>
        {file.unsaved && file.state !== "Not saved" ? <Text style={small(t, t.c.warnText)}>not saved</Text> : null}
        <View style={{ flex: 1 }} />
        {file.packageName ? <ContentButton kind="ghost" small title="Open" onPress={openAsset} /> : null}
        {file.state !== "Not saved" ? <ContentButton kind="ghost" small title={text ? (open ? "Hide diff" : "Diff") : "Diff in editor"} disabled={busy} onPress={showDiff} /> : null}
      </View>
      {others.length > 0 ? <Text style={small(t, t.c.dim)}>{others.some((a) => a.sessionId !== groupSession) && groupSession ? "Also changed by" : "Changed by"} {authorLine(others)}</Text> : null}
      {note ? <Text accessibilityLiveRegion="polite" style={small(t, t.c.dim)}>{note}</Text> : null}
      {open && diff?.kind === "text" ? (diff.identical ? <Text style={small(t, t.c.muted)}>No text changes.</Text> : <View>{diff.diff.split("\n").map((l, i) => <GitDiffLine key={i} line={l} />)}</View>) : null}
    </View>
  );
}
