import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen } from "@testing-library/react";
import { ExportSheet } from "../src/chat/ExportSheet";
import { renderInProject } from "./helpers";

const g = globalThis as { __studioExports?: Array<{ fileName: string; text: string; via: string }> };

describe("Export on the phone (#22)", () => {
  it("saves the chosen format to a folder, with file contents left out on request", async () => {
    g.__studioExports = [];
    const exportSession = vi.fn(async () => ({ fileName: "ease.json", mimeType: "application/json", text: "{}", redactions: 1 }));
    renderInProject(<ExportSheet open sessionId="s1" title="Ease" api={{ exportSession }} onClose={() => {}} />);
    fireEvent.click(screen.getByRole("tab", { name: "JSON" }));
    fireEvent.click(screen.getByLabelText("Leave out file contents"));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save to a folder" })));
    expect(exportSession).toHaveBeenCalledWith("s1", "json", true);
    expect(g.__studioExports).toEqual([{ fileName: "ease.json", mimeType: "application/json", text: "{}", via: "folder" }]);
    expect(screen.getByText("Saved ease.json to Downloads, with 1 secret redacted.")).toBeTruthy();
  });

  it("hands the Markdown to another app with Share, and shows a failure", async () => {
    g.__studioExports = [];
    const exportSession = vi.fn(async () => ({ fileName: "ease.md", mimeType: "text/markdown", text: "# Ease", redactions: 0 }));
    renderInProject(<ExportSheet open sessionId="s1" title="Ease" api={{ exportSession }} onClose={() => {}} />);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Share" })));
    expect(g.__studioExports?.[0]).toMatchObject({ fileName: "ease.md", via: "share" });
    exportSession.mockRejectedValueOnce(new Error("Studio not reachable"));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Share" })));
    expect(screen.getByText("Studio not reachable")).toBeTruthy();
  });
});
