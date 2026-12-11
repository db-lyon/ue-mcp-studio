// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { askRefusal, type TranscriptEntry } from "@ue-mcp-studio/shared";

vi.mock("../api", () => ({
  api: { setSessionMode: vi.fn(async (_id: string, mode: string) => ({ mode })) },
}));
import { api } from "../api";
import { ModeToggle } from "./ModeToggle";
import { Entry, ToolCall } from "./Transcript";
import { SessionIdContext } from "./attachments";
import { BarTierContext } from "./barTier";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("the Ask and Agent switch (#20)", () => {
  it("shows the mode the session reports and sets the other through the daemon", async () => {
    render(<ModeToggle sessionId="s1" mode="agent" />);
    expect(screen.getByRole("radio", { name: "Agent" }).getAttribute("aria-checked")).toBe("true");
    await act(async () => fireEvent.click(screen.getByRole("radio", { name: "Ask" })));
    expect(api.setSessionMode).toHaveBeenCalledWith("s1", "ask");
    // The mode is what the session says until it reads back: still Agent here.
    expect(screen.getByRole("radio", { name: "Agent" }).getAttribute("aria-checked")).toBe("true");
  });

  it("keeps one button on a narrow bar that switches to the other mode", async () => {
    render(<BarTierContext.Provider value="merged"><ModeToggle sessionId="s1" mode="ask" /></BarTierContext.Provider>);
    const button = screen.getByRole("button", { name: /Session mode: Ask\. Switch to Agent/ });
    await act(async () => fireEvent.click(button));
    expect(api.setSessionMode).toHaveBeenCalledWith("s1", "agent");
  });

  it("badges a message sent in Ask mode, and no other", () => {
    const ask: TranscriptEntry = { kind: "user", text: "what lights are in the level?", at: "2026-12-10T00:00:00Z", mode: "ask" };
    const agent: TranscriptEntry = { kind: "user", text: "add a light", at: "2026-12-10T00:00:01Z" };
    const { container, rerender } = render(<Entry entry={ask} />);
    expect(container.querySelector(".msg-mode")?.textContent).toBe("Ask");
    rerender(<Entry entry={agent} />);
    expect(container.querySelector(".msg-mode")).toBeNull();
  });

  it("offers Switch to Agent under a call Ask mode refused", async () => {
    const call = { id: "t1", name: "write_file", input: { path: "a.txt", content: "x" }, outcome: "declined" as const, result: askRefusal("changes a file"), startedAt: "2026-12-10T00:00:00Z" };
    render(<SessionIdContext.Provider value="s1"><ToolCall call={call} /></SessionIdContext.Provider>);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Switch to Agent" })));
    expect(api.setSessionMode).toHaveBeenCalledWith("s1", "agent");
    expect(screen.getByText(/Agent mode is on/)).toBeTruthy();
  });
});
