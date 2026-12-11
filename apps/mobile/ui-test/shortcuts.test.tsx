import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { ShortcutsDialog } from "../src/views/Shortcuts";
import { renderInProject } from "./helpers";

describe("the shortcuts sheet on a phone (#541)", () => {
  it("lists the editor's Ask Studio keys and the chat's, and closes from Done", () => {
    const onClose = vi.fn();
    renderInProject(<ShortcutsDialog onClose={onClose} />);
    expect(screen.getByText("In the Unreal editor")).toBeTruthy();
    expect(screen.getByText("Ctrl+Alt+Space")).toBeTruthy();
    expect(screen.getByText("Ctrl+Alt+right-click")).toBeTruthy();
    expect(screen.getByText("In the chat")).toBeTruthy();
    expect(screen.getByText("Ctrl+Enter")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(onClose).toHaveBeenCalled();
  });
});
