/**
 * The shortcuts sheet (#541), from the bar's Shortcuts: the editor's Ask
 * Studio keys and the chat's, from client-core's SHORTCUTS. Esc, a click
 * outside or Done closes it.
 */
import { useEffect } from "react";
import { createPortal } from "react-dom";
import { SHORTCUTS } from "@ue-mcp-studio/client-core";

export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, []);
  return createPortal(
    <div className="overlay" onClick={onClose}>
      <div className="overlay-card shortcuts" role="dialog" aria-label="Shortcuts" onClick={(e) => e.stopPropagation()}>
        <div className="overlay-head">Shortcuts</div>
        {SHORTCUTS.map((g) => (
          <section key={g.title} className="shortcuts-group" aria-label={g.title}>
            <div className="shortcuts-title">{g.title}</div>
            <dl className="shortcuts-list">
              {g.items.map((s) => (
                <div key={s.keys} className="shortcuts-row">
                  <dt><kbd>{s.keys}</kbd></dt>
                  <dd>{s.does}</dd>
                </div>
              ))}
            </dl>
            {g.note && <p className="dim small">{g.note}</p>}
          </section>
        ))}
        <div className="row"><span className="spacer" /><button className="primary" onClick={onClose}>Done</button></div>
      </div>
    </div>,
    document.body,
  );
}
