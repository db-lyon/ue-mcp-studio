/**
 * On Android a thread's scroller draws nothing once its content runs to tens
 * of thousands of pixels (a real session's newest lines measured 540, 1873 and
 * 5974 dp at 4 px per dp). A thread opens on a page of its newest lines, and a
 * line taller than FOLD_MAX folds behind Show more.
 */
import { describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { View } from "react-native";
import { agentThreadPage, deriveSession, sessionAgents, type ToolCallRecord, type TranscriptEntry } from "@ue-mcp-studio/shared";
import { COPY_REPLY, THREAD_PAGE } from "@ue-mcp-studio/client-core";
import { FIRST_ROWS, FOLD_FADE, FOLD_MAX, MainTranscript, PAGE_ROWS, SubagentThread, UNFOLDED_MAX, streamPieces } from "../src/chat/Transcript";
import { Markdown, MarkdownPiece, PIECE_CHARS, THEMES, ThemeProvider, markdownPieces } from "../src/ui";
import { longReply } from "../visual-qa/long-reply";
import { fakeApi, renderInProject, settle } from "./helpers";
import { Chat, TAIL_ENTRIES } from "../src/views/Chat";
import { HUGE_ID, hugeSession } from "../visual-qa/huge-session";

const props = (transcript: TranscriptEntry[]) => ({ transcript, status: "idle" as const, streaming: "", waitingCause: null, error: null, onOpen: vi.fn(), hidden: false });

/** What the platform reports when it lays a line out at `height` dp. */
function layOut(el: Element, height: number) {
  const handler = (el as unknown as { __reactLayoutHandler?: (e: unknown) => void }).__reactLayoutHandler;
  if (!handler) throw new Error("no layout handler on the element");
  act(() => handler({ nativeEvent: { layout: { x: 0, y: 0, width: 336, height } } }));
}

const at = "2026-11-07T12:00:00Z";

/** A colour as the DOM reports an inline style's. */
function rgb(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
}

describe("a thread on a phone", () => {
  it("opens and folds an older reply between a table, a user message and steps by adding rows after its first piece, never swapping a row", () => {
    const para = (n: number) => `Paragraph ${n}. ${"The run ends at the omen and the bastion keeps what it brought back. ".repeat(12)}`;
    const reply = [para(1), para(2), para(3), para(4)].join("\n\n");
    const table = ["Agreed, structurally it is Hades. The match:", "", "| Hades | Ours |", "| --- | --- |", "| The House | the bastion |", "| Back home win or lose | the same |"].join("\n");
    const shell: ToolCallRecord = { id: "sh", name: "shell", input: { command: "set -e; f=.wiki/Core-Loop.md" }, outcome: "done", startedAt: at, endedAt: at, result: "done" };
    const t: TranscriptEntry[] = [
      { kind: "assistant", text: table, at },
      { kind: "user", text: "Honestly the loop mirrors Hades more than anything else.", at },
      { kind: "assistant", text: reply, at },
      { kind: "tool", call: shell },
      { kind: "assistant", text: "Logging it as a reference point under Decision 14.", at },
    ];
    const n = markdownPieces(reply, true, true);
    expect(n).toBeGreaterThan(2);
    renderInProject(<MainTranscript {...props(t)} />);
    const keyed = () => [...document.querySelectorAll("[data-testid=fold-body]")].map((b) => b.textContent);
    const before = screen.getAllByTestId("reply-piece");
    expect(before).toHaveLength(1);
    const rows = keyed();
    fireEvent.click(screen.getByRole("button", { name: "Show more" }));
    const open = screen.getAllByTestId("reply-piece");
    expect(open).toHaveLength(n);
    // The first piece is the same view, now the oldest of the reply's rows; the rows around it are untouched and in order.
    expect(open.at(-1)).toBe(before[0]);
    const after = keyed();
    expect(after.length).toBe(rows.length + n - 1);
    const idx = after.indexOf(before[0].parentElement!.closest("[data-testid=fold-body]")!.textContent);
    expect(after.slice(idx + 1)).toEqual(rows.slice(rows.indexOf(after[idx]) + 1));
    expect(after.slice(0, idx - (n - 1))).toEqual(rows.slice(0, rows.indexOf(after[idx])));
    fireEvent.click(screen.getByRole("button", { name: "Show less" }));
    expect(screen.getAllByTestId("reply-piece")).toEqual(before);
    expect(keyed()).toEqual(rows);
  });

  it("folds an older line taller than FOLD_MAX behind a centred Show more pill over a fade, and opens it on a press", () => {
    renderInProject(<MainTranscript {...props([{ kind: "user", text: "What's next?", at }, { kind: "assistant", text: "A tall answer.", at }, { kind: "user", text: "Thanks", at }])} />);
    const bodies = screen.getAllByTestId("fold-body");
    expect(bodies).toHaveLength(3);
    // The list is inverted: the newest line is its first row.
    layOut(bodies[0], 41);
    layOut(bodies[1], 5974);
    layOut(bodies[2], 41);
    const more = screen.getByRole("button", { name: "Show more" });
    expect(screen.getAllByRole("button", { name: /^Show (more|less)$/ })).toHaveLength(1);
    const fold = screen.getAllByTestId("fold")[1] as HTMLElement;
    expect(fold.style.maxHeight).toBe(`${FOLD_MAX}px`);
    const fade = within(fold).getByTestId("fold-fade");
    expect(fade.style.height).toBe(`${FOLD_FADE}px`);
    // No hard rule across the cut: the pill is centred under the fade, 44 dp tall, in the accent.
    const pill = screen.getByTestId("fold-pill");
    expect(pill.style.minHeight).toBe("44px");
    expect(pill.style.borderTopColor).toBe(rgb(THEMES["ue-mcp"].c.accent));
    expect((pill.parentElement as HTMLElement).style.alignItems).toBe("center");
    expect(within(pill).getByText("Show more").style.color).toBe(rgb(THEMES["ue-mcp"].c.accent));
    fireEvent.click(more);
    expect(screen.getByRole("button", { name: "Show less" })).toBeTruthy();
    expect((screen.getAllByTestId("fold")[1] as HTMLElement).style.maxHeight).toBe("");
    expect(screen.queryByTestId("fold-fade")).toBeNull();
  });

  it("draws the pill in the editor theme's accent", () => {
    renderInProject(
      <ThemeProvider name="editor">
        <MainTranscript {...props([{ kind: "assistant", text: "A tall answer.", at }, { kind: "user", text: "Thanks", at }])} />
      </ThemeProvider>,
    );
    layOut(screen.getAllByTestId("fold-body")[1], 900);
    const pill = screen.getByTestId("fold-pill");
    expect(pill.style.borderTopColor).toBe(rgb(THEMES.editor.c.accent));
    expect(within(pill).getByText("Show more").style.color).toBe(rgb(THEMES.editor.c.accent));
  });

  it("never folds the newest line: a reply about 6000 dp tall is drawn as pieces on rows of their own", () => {
    const text = longReply();
    renderInProject(<MainTranscript {...props([{ kind: "user", text: "Plan it", at }, { kind: "assistant", text, at }])} />);
    const n = markdownPieces(text, true, true);
    expect(n).toBeGreaterThan(FIRST_ROWS);
    // Every piece is a row of the list, so the list draws only the ones near the screen: the newest first.
    const pieces = screen.getAllByTestId("reply-piece");
    expect(pieces).toHaveLength(FIRST_ROWS);
    expect(within(pieces[0]).getByText("The last paragraph.")).toBeTruthy();
    for (const b of screen.getAllByTestId("fold-body")) layOut(b, 520);
    expect(screen.queryByRole("button", { name: /^Show (more|less)$/ })).toBeNull();
    for (const f of screen.getAllByTestId("fold")) expect(f.style.maxHeight).toBe("");
  });

  it("cuts a long reply into pieces that stack back into the whole, each within the budget", () => {
    const text = longReply();
    const n = markdownPieces(text, true, true);
    const whole = render(<Markdown text={text} links />).container.textContent;
    cleanup();
    const { container } = render(
      <View>
        {Array.from({ length: n }, (_, i) => (
          <View key={i} testID="piece">
            <MarkdownPiece text={text} piece={i} links />
          </View>
        ))}
      </View>,
    );
    // The same text in the same order (a run of code ends its own box instead of a line break), its code blocks' Copy aside.
    const words = (s: string | null) => (s ?? "").replace(/\s+/g, "").replace(new RegExp(COPY_REPLY.code, "g"), "");
    expect(words(container.textContent)).toBe(words(whole));
    for (const p of screen.getAllByTestId("piece")) expect((p.textContent ?? "").length).toBeLessThanOrEqual(PIECE_CHARS);
    // The numbered list keeps counting across pieces, and the code is cut between lines.
    for (const k of [1, 15, 30]) expect(screen.getByText(`${k}.`)).toBeTruthy();
    expect(screen.getAllByLabelText("cpp code").length).toBeGreaterThan(1);
  });

  it("folds the previous newest line again when a newer one arrives, and keeps a line the reader opened open", () => {
    const text = longReply();
    const first: TranscriptEntry[] = [{ kind: "user", text: "Plan it", at }, { kind: "assistant", text, at }];
    const { rerender } = renderInProject(<MainTranscript {...props(first)} />);
    expect(screen.getAllByTestId("reply-piece").length).toBeGreaterThan(3);
    const second: TranscriptEntry[] = [...first, { kind: "user", text: "And then?", at }];
    rerender(<MainTranscript {...props(second)} />);
    // Folded to its first piece, with Show more under it.
    const first0 = screen.getAllByTestId("reply-piece");
    expect(first0).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Show more" })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Show more" }));
    expect(screen.getAllByTestId("reply-piece").length).toBeGreaterThan(3);
    // Show less sits once, under the last piece: the inverted list holds the newest row first.
    const less = screen.getAllByRole("button", { name: "Show less" });
    expect(less).toHaveLength(1);
    const pieces = screen.getAllByTestId("reply-piece");
    expect(within(pieces[0]).getByText("The last paragraph.")).toBeTruthy();
    expect(pieces[0].compareDocumentPosition(less[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(less[0].compareDocumentPosition(pieces[1]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    rerender(<MainTranscript {...props([...second, { kind: "assistant", text: "Then the save system.", at }])} />);
    expect(screen.getAllByTestId("reply-piece").length).toBeGreaterThan(3);
    fireEvent.click(screen.getByRole("button", { name: "Show less" }));
    expect(screen.getAllByTestId("reply-piece")).toEqual(first0);
    expect(screen.getAllByRole("button", { name: "Show more" })).toHaveLength(1);
  });

  it("draws the newest reply of a subagent's own thread as pieces too, never folded", () => {
    const agent: ToolCallRecord = { id: "ag", name: "agent", input: { description: "Plan the save system", prompt: "plan it" }, outcome: "pending", startedAt: at };
    const t: TranscriptEntry[] = [{ kind: "tool", call: agent }, { kind: "assistant", text: longReply(), at, parent: "ag" }];
    renderInProject(<SubagentThread agent={sessionAgents(t, { status: "running", asked: new Set() })[0]} entries={t.filter((e) => e.parent === "ag")} onBack={vi.fn()} onStop={vi.fn()} />);
    const pieces = screen.getAllByTestId("reply-piece");
    expect(pieces.length).toBeGreaterThan(3);
    expect(within(pieces[0]).getByText("The last paragraph.")).toBeTruthy();
    for (const b of screen.getAllByTestId("fold-body")) layOut(b, 520);
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  });

  it("still folds a newest line that cannot be cut once it is taller than UNFOLDED_MAX", () => {
    renderInProject(<MainTranscript {...props([{ kind: "user", text: "Fix it", at }, { kind: "assistant", text: "Short.", at }])} />);
    const bodies = screen.getAllByTestId("fold-body");
    layOut(bodies[0], UNFOLDED_MAX - 10);
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
    layOut(bodies[0], UNFOLDED_MAX + 10);
    expect(screen.getByRole("button", { name: "Show more" })).toBeTruthy();
  });

  it("draws a long streaming reply as pieces, cut at blank lines, that stack back into the whole", () => {
    const text = Array.from({ length: 40 }, (_, i) => `Streamed paragraph ${i} ${"word ".repeat(40)}`).join("\n\n");
    const runs = streamPieces(text);
    expect(runs.length).toBeGreaterThan(3);
    expect(runs.join("\n")).toBe(text);
    for (const r of runs.slice(0, -1)) expect(r.length).toBeLessThanOrEqual(PIECE_CHARS);
    // Earlier cuts stay put as more text arrives.
    expect(streamPieces(`${text}\n\nMore.`).slice(0, runs.length - 1)).toEqual(runs.slice(0, -1));
    renderInProject(<MainTranscript {...props([{ kind: "user", text: "Go", at }])} streaming={text} status="running" />);
    expect(screen.getAllByTestId("stream-piece")).toHaveLength(runs.length);
  });

  it("leaves a short line as it is", () => {
    renderInProject(<MainTranscript {...props([{ kind: "user", text: "Fix it", at }, { kind: "assistant", text: "Fixed.", at }])} />);
    for (const b of screen.getAllByTestId("fold-body")) layOut(b, 60);
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  });

  it("opens on a page of the newest lines, not the whole session", () => {
    const transcript: TranscriptEntry[] = Array.from({ length: 40 }, (_, i) => ({ kind: i % 2 ? "assistant" : "user", text: `Line ${i}`, at }) as TranscriptEntry);
    renderInProject(<MainTranscript {...props(transcript)} />);
    expect(screen.getByText("Line 39")).toBeTruthy();
    expect(screen.getByText(`Line ${40 - PAGE_ROWS}`)).toBeTruthy();
    expect(screen.queryByText(`Line ${40 - PAGE_ROWS - 1}`)).toBeNull();
    expect(screen.queryByText("Line 0")).toBeNull();
  });
});

describe("a thread read a page at a time", () => {
  it("asks for the entries before the held ones once every held line is drawn and the reader reaches the top", async () => {
    const more = vi.fn();
    renderInProject(<MainTranscript {...props([{ kind: "user", text: "Fix it", at }, { kind: "assistant", text: "Fixed.", at }])} more={more} />);
    // The platform lays the list out: 400 dp of screen, the two short lines 120 dp of content.
    const list = document.getElementById("transcript")!;
    layOut(list, 400);
    layOut(list.firstElementChild!, 120);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(more).toHaveBeenCalled();
  });
});

describe("a session opened in the chat", () => {
  it("reads only its newest entries, and the entries before them as the reader reaches the top", async () => {
    const api = fakeApi();
    const whole = hugeSession(400_000);
    const n = whole.transcript.length;
    expect(n).toBeGreaterThan(TAIL_ENTRIES);
    api.sessions.mockResolvedValue({ sessions: [{ ...whole, transcript: undefined }] });
    api.settings.mockResolvedValue({ route: "key" });
    api.sessionSync.mockImplementation(async (_id: string, have?: string, page?: { tail?: number; before?: number }) => {
      // Asked again with the hashes held (the stream came up): nothing changed.
      if (have !== undefined) return { ...whole, transcript: undefined, hashes: "H", changed: { length: n, entries: [] } };
      const end = page?.before ?? n;
      const from = Math.max(0, end - (page?.tail ?? n));
      return { ...whole, hashes: "H", transcript: whole.transcript.slice(from, end), from, total: n };
    });
    renderInProject(<Chat initialSession={HUGE_ID} />, api);
    await settle();
    await settle();
    expect(api.sessionSync).toHaveBeenCalledWith(HUGE_ID, undefined, { tail: TAIL_ENTRIES });
    // The reader reaches the top of what is drawn, again and again: older pages are read in front.
    const paged = () => api.sessionSync.mock.calls.some((c: unknown[]) => (c[2] as { before?: number } | undefined)?.before !== undefined);
    for (let i = 0; i < 50 && !document.getElementById("transcript"); i++) await settle();
    for (let i = 0; i < 100 && !paged(); i++) {
      const list = document.getElementById("transcript");
      if (!list) {
        await settle();
        continue;
      }
      layOut(list, 400);
      layOut(list.firstElementChild!, 120 + 10 * i);
      await settle();
    }
    expect(api.sessionSync).toHaveBeenCalledWith(HUGE_ID, undefined, { tail: TAIL_ENTRIES, before: n - TAIL_ENTRIES });
  }, 60_000);

  it("counts, lists and opens the subagents started before the newest page, from the daemon's list and their threads by id", async () => {
    const api = fakeApi();
    const agent = (id: string, description: string): TranscriptEntry => ({ kind: "tool", call: { id, name: "agent", input: { description, prompt: description }, outcome: "pending", startedAt: at } });
    // The first subagent's thread is longer than a page of it.
    const rockSteps: TranscriptEntry[] = Array.from({ length: THREAD_PAGE + 5 }, (_, i) => ({ kind: "assistant", text: `Rock ${i}`, at, parent: "g1" }));
    const talk: TranscriptEntry[] = Array.from({ length: TAIL_ENTRIES + 20 }, (_, i) => ({ kind: "assistant", text: `Line ${i}`, at }));
    // Two subagents started first, then a long conversation: the newest page holds neither.
    const transcript = [{ kind: "user", text: "Dress the cave", at } as TranscriptEntry, agent("g1", "Place rocks"), agent("g2", "Check the light"), ...rockSteps, ...talk];
    const whole = { ...hugeSession(1), status: "running" as const, transcript, agents: { total: 2, running: 2 } };
    // What the agent sends with every answer: worked out from the whole transcript.
    const derived = deriveSession(transcript, { status: "running", asked: new Set() });
    const n = transcript.length;
    api.sessions.mockResolvedValue({ sessions: [{ ...whole, transcript: undefined }] });
    api.settings.mockResolvedValue({ route: "key" });
    api.sessionSync.mockImplementation(async (_id: string, have?: string, page?: { tail?: number }) => {
      if (have !== undefined) return { ...whole, ...derived, transcript: undefined, hashes: "H", changed: { length: n, entries: [] } };
      const from = Math.max(0, n - (page?.tail ?? n));
      return { ...whole, ...derived, hashes: "H", transcript: transcript.slice(from), from, total: n };
    });
    api.agentThread.mockImplementation(async (_id: string, callId: string, page?: { tail?: number; before?: number }) => agentThreadPage(transcript, callId, page));
    renderInProject(<Chat initialSession={HUGE_ID} />, api);
    for (let i = 0; i < 50 && !screen.queryByTestId("composer-utilities"); i++) await settle();
    await settle();
    // The page holds none of them, and still the bar offers both.
    expect(screen.queryByText("Place rocks")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Subagents (2)" }));
    await settle();
    // The sheet's title is the list's one header line; the list inside draws no second one.
    const sheet = screen.getByLabelText(/^Subagents: /);
    expect(within(sheet).getAllByText(/^Subagents: /)).toHaveLength(1);
    expect(within(sheet).getByLabelText("Place rocks")).toBeTruthy();
    expect(within(sheet).getByLabelText("Check the light")).toBeTruthy();
    // Opened, its thread is read by its id, its newest page first, whatever the phone holds of the session.
    fireEvent.click(within(sheet).getByLabelText("Place rocks"));
    for (let i = 0; i < 20 && !api.agentThread.mock.calls.length; i++) await settle();
    expect(api.agentThread).toHaveBeenCalledWith(HUGE_ID, "g1", { tail: THREAD_PAGE });
    for (let i = 0; i < 20 && !screen.queryByText(`Rock ${THREAD_PAGE + 4}`); i++) await settle();
    expect(screen.getByText(`Rock ${THREAD_PAGE + 4}`)).toBeTruthy();
  }, 60_000);
});
