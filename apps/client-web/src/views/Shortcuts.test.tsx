// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { ShortcutsDialog } from "./Shortcuts";

afterEach(cleanup);

describe("the shortcuts sheet (#541)", () => {
  it("lists the editor's Ask Studio keys and the chat's", () => {
    render(<ShortcutsDialog onClose={() => {}} />);
    const editor = screen.getByRole("region", { name: "In the Unreal editor" });
    expect(within(editor).getByText("Ctrl+Alt+Space")).toBeTruthy();
    expect(within(editor).getByText("Ctrl+Alt+right-click")).toBeTruthy();
    expect(within(editor).getByText(/Editor Preferences > Keyboard Shortcuts/)).toBeTruthy();
    const chat = screen.getByRole("region", { name: "In the chat" });
    expect(within(chat).getByText("Ctrl+Enter")).toBeTruthy();
  });

  it("closes from Done, Esc and a click outside", () => {
    const onClose = vi.fn();
    const { container } = render(<ShortcutsDialog onClose={onClose} />);
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.click(document.querySelector(".overlay")!);
    expect(onClose).toHaveBeenCalledTimes(3);
    expect(container).toBeTruthy();
  });
});
