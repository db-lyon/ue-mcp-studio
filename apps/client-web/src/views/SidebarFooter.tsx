import { useState } from "react";
import type { DaemonState } from "../state";
import { VcsChip } from "../chat/VcsChip";
import { EditorBanner } from "./EditorBanner";
import { ShortcutsDialog } from "./Shortcuts";

/**
 * The foot of a left sidebar (the chat's session list, Settings' rail, the
 * narrow drawer): the project's source control and the editor's state as two
 * compact status pills, then the Shortcuts link. Feedback and Docs sit at the
 * end of Settings' Studio group. The pills read live from the daemon, so the
 * same foot says the same thing wherever it is mounted.
 */
export function SidebarFooter({ daemon }: { daemon: DaemonState }) {
  const [shortcuts, setShortcuts] = useState(false);
  return (
    <div className="sidebar-foot">
      <div className="sidebar-status">
        <VcsChip events={daemon.events.filter((e) => e.type === "studio.session.changed")} />
        <EditorBanner daemon={daemon} compact />
      </div>
      <button className="ghost sidebar-link" onClick={() => setShortcuts(true)} title="The editor's and the chat's keyboard shortcuts">Shortcuts</button>
      {shortcuts && <ShortcutsDialog onClose={() => setShortcuts(false)} />}
    </div>
  );
}
