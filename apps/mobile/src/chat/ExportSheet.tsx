/**
 * Export a chat on the phone (#22): Markdown to read or JSON with
 * everything, secrets redacted by Studio, and file contents left out on
 * request; saved to a folder or handed to another app.
 */
import { useState } from "react";
import { View } from "react-native";
import { HttpError, type StudioApi } from "@ue-mcp-studio/client-core";
import type { ChatExport, ChatExportFormat } from "@ue-mcp-studio/shared";
import { Banner, Button, Check, Seg, Sheet, T } from "../ui";
import { saveToFolder, shareText } from "../native/export-file";

const redacted = (e: ChatExport) => (e.redactions ? `, with ${e.redactions} ${e.redactions === 1 ? "secret" : "secrets"} redacted` : "");

export function ExportSheet({ open, sessionId, title, api, onClose }: { open: boolean; sessionId: string; title: string; api: Pick<StudioApi, "exportSession">; onClose: () => void }) {
  const [format, setFormat] = useState<ChatExportFormat>("markdown");
  const [strip, setStrip] = useState(false);
  const [state, setState] = useState<{ busy?: boolean; done?: string; error?: string }>({});
  const run = async (how: "folder" | "share") => {
    setState({ busy: true });
    try {
      const e = await api.exportSession(sessionId, format, strip);
      if (how === "share") {
        await shareText(e.fileName, e.text);
        setState({ done: `Shared ${e.fileName}${redacted(e)}.` });
      } else {
        const where = await saveToFolder(e.fileName, e.mimeType, e.text);
        setState(where ? { done: `Saved ${e.fileName} to ${where}${redacted(e)}.` } : {});
      }
    } catch (err) {
      setState({ error: err instanceof HttpError ? err.message : err instanceof Error ? err.message : "Studio not reachable" });
    }
  };
  return (
    <Sheet open={open} title={`Export "${title}"`} onClose={onClose}>
      <View style={{ gap: 12 }}>
        <Seg label="Format" value={format} onChange={setFormat} options={[{ key: "markdown", title: "Markdown" }, { key: "json", title: "JSON" }]} />
        <T size={12} tone="dim">{format === "markdown" ? "To read, or paste into a bug report." : "With every tool call's input and output."}</T>
        <Check checked={strip} onChange={setStrip} label="Leave out file contents">Leave out file contents</Check>
        <T size={12} tone="dim">Both include subagent threads. API keys and tokens are replaced with [REDACTED].</T>
        {state.done ? <Banner kind="ok" role="status"><T>{state.done}</T></Banner> : null}
        {state.error ? <Banner kind="bad" role="alert"><T>{state.error}</T></Banner> : null}
        <View style={{ flexDirection: "row", gap: 8, justifyContent: "flex-end", flexWrap: "wrap" }}>
          <Button title="Share" label="Share" disabled={state.busy} onPress={() => void run("share")} />
          <Button title="Save to a folder" label="Save to a folder" variant="primary" disabled={state.busy} onPress={() => void run("folder")} />
        </View>
      </View>
    </Sheet>
  );
}
