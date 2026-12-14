import { useEffect, useState, type ReactNode } from "react";
import type { SessionSummary } from "@ue-mcp-studio/shared";
import { SWITCH_PROJECT, SWITCH_PROJECT_LABEL } from "@ue-mcp-studio/client-core";
import { api } from "../api";
import { listState } from "../chat/SessionRow";

export type NavTab = "Chat" | "Changes" | "Playtests" | "Settings";
const TABS: NavTab[] = ["Chat", "Changes", "Playtests", "Settings"];

/**
 * Navigation at narrow widths: a panel that slides over the page from the
 * left, opened from the top bar's menu button. It holds New session, the
 * tabs, the recent sessions and, at the foot, the bar's tools. A pick, the
 * scrim, or Escape closes it. The recent sessions are read each time it opens.
 */
export function NavDrawer({ open, onClose, tab, session, updates, playtestsWaiting = 0, showPlaytests = false, onTab, onSession, onNewSession, project, children }: {
  open: boolean;
  onClose: () => void;
  tab: NavTab;
  /** The open session, if the chat shows one. */
  session: string | null;
  updates: number;
  /** Playtests across the project that wait for the user. */
  playtestsWaiting?: number;
  /** The Playtest Hub experiment is on: Playtests is one of the tabs. */
  showPlaytests?: boolean;
  onTab: (t: NavTab) => void;
  onSession: (id: string) => void;
  onNewSession: () => void;
  /** On a paired device: the open project as the relay lists it, and the way to every other one. */
  project?: { name: string | null; onSwitch: () => void };
  children?: ReactNode;
}) {
  const [recent, setRecent] = useState<SessionSummary[] | null>(null);

  useEffect(() => {
    if (!open) return;
    let live = true;
    api.sessions().then((r) => live && setRecent(r.sessions.filter((s) => !s.archived)), () => live && setRecent([]));
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", esc);
    return () => {
      live = false;
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  const pick = (f: () => void) => () => {
    f();
    onClose();
  };

  return (
    <div className={`drawer-root ${open ? "open" : ""}`} aria-hidden={!open}>
      <div className="drawer-scrim" onClick={onClose} />
      <aside className="drawer" role="dialog" aria-modal="true" aria-label="Navigation">
        <div className="drawer-head">
          <span className="brand">
            <span className="mark" />
            <span className="name">ue-mcp</span>
            <span className="product">Studio</span>
          </span>
        </div>
        {project && (
          <div className="drawer-project">
            <span className="drawer-project-name">{project.name ?? ""}</span>
            <button className="drawer-switch" aria-label={SWITCH_PROJECT_LABEL} onClick={pick(project.onSwitch)}>
              {SWITCH_PROJECT}
            </button>
          </div>
        )}
        <button className="drawer-new" onClick={pick(onNewSession)}>
          <PlusGlyph />
          New session
        </button>
        <nav className="drawer-nav" aria-label="Sections">
          {TABS.filter((t) => showPlaytests || t !== "Playtests").map((t) => (
            <button key={t} className={`drawer-item ${t === tab ? "active" : ""}`} aria-current={t === tab ? "page" : undefined} onClick={pick(() => onTab(t))}>
              <TabGlyph tab={t} />
              <span>{t}</span>
              {t === "Settings" && updates > 0 && <span className="tab-dot" title={`${updates} ${updates === 1 ? "update" : "updates"} available`} />}
              {t === "Playtests" && playtestsWaiting > 0 && <span className="tab-count warn" aria-label={`${playtestsWaiting} need you`}>{playtestsWaiting}</span>}
            </button>
          ))}
        </nav>
        <div className="drawer-recents">
          <div className="drawer-label">Recents</div>
          {recent === null && <p className="dim small drawer-note">Loading</p>}
          {recent?.length === 0 && <p className="dim small drawer-note">No sessions yet.</p>}
          {recent?.map((s) => (
            <button
              key={s.id}
              className={`drawer-session status-${listState(s)} ${tab === "Chat" && s.id === session ? "active" : ""}`}
              onClick={pick(() => onSession(s.id))}
              title={s.awaiting ? `${s.title}, waiting on your approval` : s.title}
            >
              <span className="session-dot" aria-hidden />
              <span className="drawer-session-title">{s.title || "Untitled"}</span>
            </button>
          ))}
        </div>
        {/* A tool in the foot (the Git chip, Feedback, Docs) opens its own sheet or page: the drawer gets out of its way. */}
        {children && <div className="drawer-foot" onClick={(e) => { const hit = e.target as HTMLElement; if (hit.closest("button") && !hit.closest(".editor-chip-wrap")) onClose(); }}>{children}</div>}
      </aside>
    </div>
  );
}

function PlusGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
      <path d="M8 3v10M3 8h10" />
    </svg>
  );
}

function TabGlyph({ tab }: { tab: NavTab }) {
  const path = {
    Chat: "M3 4.5A1.5 1.5 0 0 1 4.5 3h7A1.5 1.5 0 0 1 13 4.5v5a1.5 1.5 0 0 1-1.5 1.5H7l-3 2.5V11h0.5A1.5 1.5 0 0 1 3 9.5z",
    Playtests: "M5 3.5h6M6 3.5v3.2L3.4 11.6A1.3 1.3 0 0 0 4.5 13.5h7a1.3 1.3 0 0 0 1.1-1.9L10 6.7V3.5M5 10h6",
    Changes: "M5 3v6.5M5 9.5a2 2 0 1 0 0 3.5M11 13V6.5M11 6.5a2 2 0 1 0 0-3.5M5 6h4",
    Settings: "M3 5h10M3 11h10M6 3.5v3M10 9.5v3",
  }[tab];
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={path} />
    </svg>
  );
}
