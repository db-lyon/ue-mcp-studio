/**
 * While a turn runs, the phone shows the model's thinking so far and what the
 * running call has printed, as the web client does.
 */
import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen } from "@testing-library/react";
import type { TranscriptEntry } from "@ue-mcp-studio/shared";
import { NO_LIVE } from "@ue-mcp-studio/client-core";
import { MainTranscript } from "../src/chat/Transcript";
import { ProjectContext } from "../src/nav";
import { AssetTranscriptContext } from "../src/chat/asset-links";
import { renderInProject } from "./helpers";

const transcript: TranscriptEntry[] = [
  { kind: "user", text: "build it", at: "2026-11-16T10:00:00Z" },
  { kind: "tool", call: { id: "c1", name: "shell", input: { command: "build.bat" }, outcome: "pending", startedAt: "2026-11-16T10:00:01Z" } },
];
const props = { transcript, status: "running" as const, streaming: "", waitingCause: null, error: null, onOpen: vi.fn(), hidden: false };

describe("the live parts of a running turn on a phone", () => {
  it("renders the streaming reply as markdown, with no raw marker while a span is still open (#177)", () => {
    renderInProject(<MainTranscript {...props} streaming={"Done. **BP_Hero** dashes on `IA_Dash`, **M_Shrine_Emi"} />);
    const piece = screen.getByTestId("stream-piece");
    expect(piece.textContent).toContain("BP_Hero");
    expect(piece.textContent).toContain("M_Shrine_Emi");
    expect(piece.textContent).not.toMatch(/[*`]/);
  });

  it("shows the running call's output so far and the thinking, which folds", () => {
    renderInProject(<MainTranscript {...props} live={{ thinking: "The build log will say which module failed.", thinkingSince: Date.now(), output: { callId: "c1", text: "Compiling Module.Core\nLinking" } }} />);
    expect(screen.getByText("OUTPUT SO FAR")).toBeTruthy();
    expect(screen.getByText(/Compiling Module.Core/)).toBeTruthy();
    expect(screen.queryByText("The build log will say which module failed.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /THINKING/ }));
    expect(screen.getByText("The build log will say which module failed.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /THINKING/ }));
    expect(screen.queryByText("The build log will say which module failed.")).toBeNull();
  });

  it("shows how long a long think has run in its header, and counts on", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-11-16T10:05:00Z"));
      renderInProject(<MainTranscript {...props} live={{ thinking: "Still weighing it.", thinkingSince: Date.parse("2026-11-16T10:01:48Z"), output: null }} />);
      expect(screen.getByText("▶ THINKING 3M 12S")).toBeTruthy();
      act(() => {
        vi.advanceTimersByTime(2000);
      });
      expect(screen.getByText("▶ THINKING 3M 14S")).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows neither when there is nothing live", () => {
    renderInProject(<MainTranscript {...props} live={NO_LIVE} />);
    expect(screen.queryByText("OUTPUT SO FAR")).toBeNull();
    expect(screen.queryByText("THINKING")).toBeNull();
  });
});
describe("the thinking card of a finished turn on a phone", () => {
  const TEXT = "Weighing the build.";
  const kept: TranscriptEntry[] = [
    transcript[0],
    { kind: "thinking", text: TEXT, at: "2026-11-16T10:00:03Z", seconds: 2 },
    { kind: "assistant", text: "Done.", at: "2026-11-16T10:00:05Z" },
  ];
  const running = { thinking: TEXT, thinkingSince: Date.now(), output: null };
  // As the chat view provides it: the transcript shown, so an entry knows its place.
  const view = (list: TranscriptEntry[], live: typeof NO_LIVE, status: "running" | "idle") => (
    <AssetTranscriptContext.Provider value={list}>
      <MainTranscript {...props} transcript={list} status={status} live={live} />
    </AssetTranscriptContext.Provider>
  );

  it("starts collapsed, with only its header", () => {
    renderInProject(view(kept, NO_LIVE, "idle"));
    expect(screen.getByText("▶ THINKING 2S")).toBeTruthy();
    expect(screen.queryByText(TEXT)).toBeNull();
  });

  it("is still there after the turn ends", () => {
    const { rerender, nav } = renderInProject(view(kept.slice(0, 1), running, "running"));
    expect(screen.queryByText(TEXT)).toBeNull();
    rerender(<ProjectContext.Provider value={nav}>{view(kept, NO_LIVE, "idle")}</ProjectContext.Provider>);
    expect(screen.getByText("▶ THINKING 2S")).toBeTruthy();
  });

  it("stays open once the reader opened it, through the turn ending", () => {
    const { rerender, nav } = renderInProject(view(kept.slice(0, 1), { ...running, thinkingSince: Date.now() + 1 }, "running"));
    fireEvent.click(screen.getByRole("button", { name: /THINKING/ }));
    expect(screen.getByText(TEXT)).toBeTruthy();
    rerender(<ProjectContext.Provider value={nav}>{view(kept, NO_LIVE, "idle")}</ProjectContext.Provider>);
    expect(screen.getByText("▼ THINKING 2S")).toBeTruthy();
    expect(screen.getByText(TEXT)).toBeTruthy();
  });
});
