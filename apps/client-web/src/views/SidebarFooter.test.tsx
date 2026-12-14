// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const m = vi.hoisted(() => ({
  vcs: vi.fn(),
  busy: vi.fn(),
}));
vi.mock("../api", () => ({ api: m, ApiError: Error }));
vi.mock("./Shortcuts", () => ({ ShortcutsDialog: ({ onClose }: { onClose: () => void }) => <div role="dialog" aria-label="Shortcuts"><button onClick={onClose}>Close</button></div> }));
import { SidebarFooter } from "./SidebarFooter";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const daemon = (connected: boolean) => ({
  events: [],
  health: { editors: [{ connected }] },
  streaming: true,
  error: null,
  refresh: () => {},
}) as never;

describe("the sidebar footer", () => {
  it("shows the Git status and the editor's state as pills, live from the daemon", async () => {
    m.vcs.mockResolvedValue({ vcs: { name: "Git", root: "C:/p", changes: 58, detail: "main" } });
    m.busy.mockResolvedValue({ calls: [], operation: null, failure: null, offset: 0 });
    render(<SidebarFooter daemon={daemon(false)} />);
    const git = await screen.findByTitle(/Git at C:\/p/);
    expect(git.textContent).toContain("Git");
    await waitFor(() => expect(document.querySelector(".sidebar-status .editor-chip")).not.toBeNull());
  });

  it("opens the shortcuts from its link and closes them again", async () => {
    m.vcs.mockResolvedValue({ vcs: null });
    m.busy.mockResolvedValue({ calls: [], operation: null, failure: null, offset: 0 });
    render(<SidebarFooter daemon={daemon(true)} />);
    fireEvent.click(screen.getByRole("button", { name: "Shortcuts" }));
    expect(screen.getByRole("dialog", { name: "Shortcuts" })).toBeTruthy();
    fireEvent.click(screen.getByText("Close"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
