/**
 * The shortcuts sheet (#541): the keys worth remembering, in the editor and in
 * the chat, as both clients list them. The editor's come from the Studio
 * editor plugin (StudioQuickAsk.cpp); the chat's from the composer.
 */
export interface ShortcutGroup {
  title: string;
  /** A line under the title, when the group needs one. */
  note?: string;
  items: Array<{ keys: string; does: string }>;
}

export const SHORTCUTS: ShortcutGroup[] = [
  {
    title: "In the Unreal editor",
    note: "Ask Studio's key can be changed in Editor Preferences > Keyboard Shortcuts.",
    items: [
      { keys: "Ctrl+Alt+Space", does: "Ask Studio: a one-line prompt at the cursor that starts a new session" },
      { keys: "Ctrl+Alt+right-click", does: "Ask about the actor under the cursor in the viewport" },
      { keys: "Right-click > Chat about this", does: "Ask about the selected actors or assets" },
    ],
  },
  {
    title: "In the chat",
    items: [
      { keys: "Enter", does: "Send, or queue the message while a turn runs" },
      { keys: "Shift+Enter", does: "New line" },
      { keys: "Ctrl+Enter", does: "While a turn runs: stop it and send now" },
      { keys: "/", does: "Commands, at the start of the message" },
      { keys: "@", does: "Mention an asset, actor or file" },
      { keys: "Esc", does: "Close a menu or dialog" },
    ],
  },
];
