import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { ChatExportFormat } from "@ue-mcp-studio/shared";
import { ApiError, api } from "../api";

/** Hand text to the browser as a file download. */
export function downloadText(fileName: string, mimeType: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: `${mimeType};charset=utf-8` }));
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Export a chat (#22): Markdown to read or JSON with everything, secrets
 * redacted by Studio, and file contents left out on request.
 */
export function ExportDialog({ sessionId, title, onClose }: { sessionId: string; title: string; onClose: () => void }) {
  const [format, setFormat] = useState<ChatExportFormat>("markdown");
  const [strip, setStrip] = useState(false);
  const [state, setState] = useState<{ busy?: boolean; done?: string; error?: string }>({});
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [onClose]);
  const run = async () => {
    setState({ busy: true });
    try {
      const e = await api.exportSession(sessionId, format, strip);
      downloadText(e.fileName, e.mimeType, e.text);
      setState({ done: `Saved ${e.fileName}${e.redactions ? `, with ${e.redactions} ${e.redactions === 1 ? "secret" : "secrets"} redacted` : ""}.` });
    } catch (err) {
      setState({ error: err instanceof ApiError ? err.message : "Studio not reachable" });
    }
  };
  return createPortal(
    // React carries a portal's clicks to the session row it is mounted in, which would open the session.
    <div className="overlay" onClick={(e) => { e.stopPropagation(); onClose(); }}>
      <div className="overlay-card export-dialog" role="dialog" aria-modal="true" aria-label="Export chat" onClick={(e) => e.stopPropagation()}>
        <div className="overlay-head">Export "{title}"</div>
        <fieldset className="export-formats">
          <legend className="dim small">Format</legend>
          <label><input type="radio" name="export-format" checked={format === "markdown"} onChange={() => setFormat("markdown")} /> Markdown, to read or paste into a bug report</label>
          <label><input type="radio" name="export-format" checked={format === "json"} onChange={() => setFormat("json")} /> JSON, with every tool call's input and output</label>
        </fieldset>
        <label className="export-strip"><input type="checkbox" checked={strip} onChange={(e) => setStrip(e.target.checked)} /> Leave out file contents</label>
        <div className="dim small">Both include subagent threads. API keys and tokens are replaced with [REDACTED].</div>
        {state.done && <div className="small" role="status">{state.done}</div>}
        {state.error && <div className="error small" role="alert">{state.error}</div>}
        <div className="export-buttons">
          <button className="ghost" onClick={onClose}>{state.done ? "Close" : "Cancel"}</button>
          <button className="primary" disabled={state.busy} onClick={() => void run()}>{state.busy ? "Exporting" : "Export"}</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
