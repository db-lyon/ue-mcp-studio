// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("../api", () => {
  class ApiError extends Error {
    constructor(readonly status: number, message: string) {
      super(message);
    }
  }
  return { ApiError, api: { exportSession: vi.fn(async () => ({ fileName: "ease-the-doors.md", mimeType: "text/markdown", text: "# Ease", redactions: 2 })) } };
});
import { ApiError, api } from "../api";
import { ExportDialog } from "./ExportDialog";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("Export in the session menu (#22)", () => {
  it("exports the chosen format with file contents left out on request, downloads it, and says how many secrets were redacted", async () => {
    const created = vi.fn(() => "blob:x");
    Object.assign(URL, { createObjectURL: created, revokeObjectURL: vi.fn() });
    const clicked = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    render(<ExportDialog sessionId="s1" title="Ease the doors" onClose={() => {}} />);
    fireEvent.click(screen.getByLabelText(/JSON/));
    fireEvent.click(screen.getByLabelText("Leave out file contents"));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Export" })));
    expect(api.exportSession).toHaveBeenCalledWith("s1", "json", true);
    expect(created).toHaveBeenCalledTimes(1);
    expect(clicked).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("status").textContent).toBe("Saved ease-the-doors.md, with 2 secrets redacted.");
  });

  it("shows why an export failed and keeps the dialog open", async () => {
    vi.mocked(api.exportSession).mockRejectedValueOnce(new ApiError(404, "no session s1"));
    const onClose = vi.fn();
    render(<ExportDialog sessionId="s1" title="Ease the doors" onClose={onClose} />);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Export" })));
    expect(screen.getByRole("alert").textContent).toBe("no session s1");
    expect(api.exportSession).toHaveBeenCalledWith("s1", "markdown", false);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("closes on Escape and on the backdrop, without the click reaching the session row", () => {
    const onClose = vi.fn();
    const row = vi.fn();
    render(<div onClick={row}><ExportDialog sessionId="s1" title="t" onClose={onClose} /></div>);
    fireEvent.keyDown(document, { key: "Escape" });
    fireEvent.click(document.querySelector(".overlay")!);
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(row).not.toHaveBeenCalled();
  });
});
