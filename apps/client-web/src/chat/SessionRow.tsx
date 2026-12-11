import { useEffect, useRef, useState } from "react";
import type { SessionSummary, SessionUpdate } from "@ue-mcp-studio/shared";
import { listState, sessionLine } from "@ue-mcp-studio/client-core";
import { api } from "../api";
import { saveProjectNotify, useProjectNotify } from "../notify";
import { ExportDialog } from "./ExportDialog";

export { listState, sessionLine };

/** The dot's name for a screen reader, where it says the session needs the user. */
export const dotLabel = (s: Pick<SessionSummary, "status" | "awaiting">) =>
  listState(s) === "needs-you" ? { role: "img", "aria-label": "Needs your input", title: "Needs your input" } : { "aria-hidden": true as const };

/**
 * One session in the list: open it, or from its menu rename, mute its
 * notifications, archive (or restore) and delete it. Delete asks once more
 * before it removes anything.
 */
export function SessionRow({ s, selected, onOpen, onChanged }: {
  s: SessionSummary;
  selected: boolean;
  onOpen: () => void;
  onChanged: (deleted?: string) => void;
}) {
  const [menu, setMenu] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [editing, setEditing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [title, setTitle] = useState(s.title);
  const box = useRef<HTMLDivElement>(null);
  // Read when the menu first opens; the app has usually read it already for its notifications.
  const notify = useProjectNotify(menu);
  const muted = !!notify?.prefs.mutedSessions.includes(s.id);

  useEffect(() => setTitle(s.title), [s.title]);

  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) {
        setMenu(false);
        setConfirm(false);
      }
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [menu]);

  const update = (u: SessionUpdate) => api.updateSession(s.id, u).then(() => onChanged(), () => onChanged());
  const rename = () => {
    if (!editing) return;
    setEditing(false);
    if (title.trim() && title.trim() !== s.title) void update({ title: title.trim() });
    else setTitle(s.title);
  };
  const remove = () => api.deleteSession(s.id).then(() => onChanged(s.id), () => onChanged());

  return (
    <div ref={box} className={`item status-${listState(s)} ${selected ? "selected" : ""} ${s.archived ? "archived" : ""}`} onClick={() => !editing && onOpen()}>
      {editing ? (
        <input
          className="session-title-edit"
          aria-label="Session title"
          autoFocus
          value={title}
          onClick={(e) => e.stopPropagation()}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={rename}
          onKeyDown={(e) => {
            if (e.key === "Enter") rename();
            if (e.key === "Escape") {
              setTitle(s.title);
              setEditing(false);
            }
          }}
        />
      ) : (
        <strong><span className="session-dot" {...dotLabel(s)} />{s.title}{muted && (
          <svg className="session-muted" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" role="img" aria-label="Notifications muted">
            <title>Notifications muted</title>
            <path d="M4 11.5V7a4 4 0 0 1 8 0v4.5l1.5 1.5h-11zM6.5 13.5a1.5 1.5 0 0 0 3 0M2 2l12 12" />
          </svg>
        )}</strong>
      )}
      <div className="muted small">{sessionLine(s)}</div>
      <button
        className={`session-more ${menu ? "open" : ""}`}
        aria-label="Session actions"
        onClick={(e) => {
          e.stopPropagation();
          setMenu(!menu);
          setConfirm(false);
        }}
      >
        {"⋯"}
      </button>
      {menu && (
        <div className="session-menu" role="menu" onClick={(e) => e.stopPropagation()}>
          <button role="menuitem" onClick={() => { setMenu(false); setEditing(true); }}>Rename</button>
          {notify && (
            <button role="menuitem" onClick={() => { setMenu(false); void saveProjectNotify(muted ? { unmute: [s.id] } : { mute: [s.id] }).catch(() => undefined); }}>
              {muted ? "Unmute notifications" : "Mute notifications"}
            </button>
          )}
          <button role="menuitem" className="session-export" onClick={() => { setMenu(false); setExporting(true); }}>Export</button>
          <button role="menuitem" onClick={() => { setMenu(false); void update({ archived: !s.archived }); }}>{s.archived ? "Restore" : "Archive"}</button>
          <button role="menuitem" className={`danger ${confirm ? "confirm" : ""}`} onClick={() => (confirm ? void remove() : setConfirm(true))}>
            {confirm ? "Are you sure?" : "Delete"}
          </button>
        </div>
      )}
      {exporting && <ExportDialog sessionId={s.id} title={s.title} onClose={() => setExporting(false)} />}
    </div>
  );
}
