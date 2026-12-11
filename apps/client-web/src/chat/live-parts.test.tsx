// @vitest-environment jsdom
/**
 * While a turn runs, the conversation shows the model's thinking so far and
 * what the running call has printed, before either lands in the transcript.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import type { TranscriptEntry } from "@ue-mcp-studio/shared";
import { NO_LIVE } from "@ue-mcp-studio/client-core";
import { MainTranscript } from "./Transcript";
import { AssetTranscriptContext } from "./asset-links";

afterEach(cleanup);

const transcript: TranscriptEntry[] = [
  { kind: "user", text: "build it", at: "2026-11-16T10:00:00Z" },
  { kind: "tool", call: { id: "c1", name: "shell", input: { command: "build.bat" }, outcome: "pending", startedAt: "2026-11-16T10:00:01Z" } },
];
const props = { transcript, status: "running" as const, streaming: "", waitingCause: null, error: null, onOpen: vi.fn(), hidden: false };

describe("the live parts of a running turn", () => {
  it("renders the streaming reply as markdown, with no raw marker while a span is still open (#177)", () => {
    const { container } = render(<MainTranscript {...props} streaming={"Done. **BP_Hero** dashes on `IA_Dash`, **M_Shrine_Emi"} />);
    const reply = container.querySelector(".msg.assistant")!;
    expect(reply.textContent).not.toMatch(/[*`]/);
    expect([...reply.querySelectorAll("strong")].map((s) => s.textContent)).toEqual(["BP_Hero", "M_Shrine_Emi"]);
  });

  it("shows the running call's output so far and the thinking, under their labels", () => {
    render(<MainTranscript {...props} live={{ thinking: "The build log will say which module failed.", thinkingSince: Date.now(), output: { callId: "c1", text: "Compiling Module.Core\nLinking" } }} />);
    expect(screen.getByRole("log", { name: "Output so far" }).textContent).toContain("Compiling Module.Core");
    expect(screen.getByText("Thinking")).toBeTruthy();
    expect(screen.getByText("The build log will say which module failed.")).toBeTruthy();
  });

  it("shows how long a long think has run in its header, and counts on", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-11-16T10:05:00Z"));
      render(<MainTranscript {...props} live={{ thinking: "Still weighing it.", thinkingSince: Date.parse("2026-11-16T10:01:48Z"), output: null }} />);
      expect(screen.getByText("Thinking 3m 12s")).toBeTruthy();
      act(() => {
        vi.advanceTimersByTime(2000);
      });
      expect(screen.getByText("Thinking 3m 14s")).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows neither when there is nothing live", () => {
    render(<MainTranscript {...props} live={NO_LIVE} />);
    expect(screen.queryByRole("log", { name: "Output so far" })).toBeNull();
    expect(screen.queryByText("Thinking")).toBeNull();
  });
});

describe("the thinking card of a finished turn", () => {
  const TEXT = "The build log will say which module failed.";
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
  const isOpen = (label: string) => (screen.getByText(label).closest("details") as HTMLDetailsElement).open;

  it("starts collapsed, with only its header", () => {
    render(view(kept, NO_LIVE, "idle"));
    expect(isOpen("Thinking 2s")).toBe(false);
  });

  it("is still in the transcript after the turn ends", () => {
    const { rerender } = render(view(kept.slice(0, 1), running, "running"));
    expect(isOpen("Thinking")).toBe(false);
    rerender(view(kept, NO_LIVE, "idle"));
    expect(screen.getByText("Thinking 2s")).toBeTruthy();
    expect(screen.getByText(TEXT)).toBeTruthy();
  });

  it("stays open once the reader opened it, through the turn ending", () => {
    const { rerender } = render(view(kept.slice(0, 1), running, "running"));
    const live = screen.getByText("Thinking").closest("details") as HTMLDetailsElement;
    act(() => {
      live.open = true;
      live.dispatchEvent(new Event("toggle"));
    });
    rerender(view(kept, NO_LIVE, "idle"));
    expect(isOpen("Thinking 2s")).toBe(true);
    rerender(view([...kept, { kind: "user", text: "thanks", at: "2026-11-16T10:01:00Z" }], NO_LIVE, "idle"));
    expect(isOpen("Thinking 2s")).toBe(true);
  });
});
