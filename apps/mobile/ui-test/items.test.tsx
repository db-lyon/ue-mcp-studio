/**
 * The item cards in screens/chat/items, state by state: every approval kind
 * and what a PIN-locked answer does, an editor dialog in each of its phases,
 * forms, the compaction marker's kinds, the asset diff's tree as beta.42 draws
 * it (the web client's own review fixtures) and its row layout on a phone, and
 * the review card's conflict and undo paths.
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { PNG } from "pngjs";
import { isBlankPicture, isFlatPicture } from "@ue-mcp-studio/client-core";
import { diffValue, type ApprovalRequest, type CheckpointChange, type DiffTreeRow, type EditorDialog, type PendingForm, type TranscriptEntry, type TurnReview } from "@ue-mcp-studio/shared";
import { DiffTreeGrid, rowLayout } from "../src/screens/chat/items/AssetDiff";
import { REVIEW_SCENARIOS } from "../../client-web/src/visual-qa/review-fixtures";
import { Approvals, AssetDiffView, CompactContext, CompactionMarker, DialogCard, FieldsForm, FormCards, TurnReviewCard } from "../src/screens/chat/items";
import { decodePng } from "../src/screens/chat/items/png";
import { SessionIdContext } from "../src/chat/attachments";
import { fakeApi, renderInProject, settle } from "./helpers";

const at = "2026-11-04T12:00:00Z";

/** Text as it reads, without the zero-width spaces that mark where an engine name may wrap: the innermost element that holds it. */
const ZW = new RegExp(String.fromCharCode(0x200b), "g");
const reads = (want: string | RegExp) => (_: string, el: Element | null): boolean => {
  const text = (e: Element) => (e.textContent ?? "").replace(ZW, "");
  const hit = (e: Element) => (typeof want === "string" ? text(e) === want : want.test(text(e)));
  return !!el && hit(el) && ![...el.children].some(hit);
};
/** The property tree's nodes. A value cell also reports aria-expanded; it is not a node. */
const treeNodes = () => [...document.querySelectorAll("[aria-expanded]")].filter((e) => !(e.getAttribute("data-testid") ?? "").startsWith("value-"));
/** Opens every node by hand, level by level: the tree starts fully collapsed. */
const openAll = () => {
  for (let pass = 0; pass < 20; pass++) {
    const shut = treeNodes().filter((e) => e.getAttribute("aria-expanded") === "false");
    if (!shut.length) return;
    for (const e of shut) fireEvent.click(e);
  }
};
const now = Date.parse(at);

/** A change the web client's review fixtures answer for one path. */
function change(path: string): CheckpointChange {
  const get = REVIEW_SCENARIOS["review-card"].get!;
  const answer = get("/v1/ext/studio/sessions/qa-session/reviews/review-1/diff", new URL(`http://x/?path=${encodeURIComponent(path)}`)) as { change: CheckpointChange };
  return answer.change;
}

describe("Approvals: every kind", () => {
  it("a ue-mcp action shows its category, method and arguments; a restart says what it loses and why", () => {
    const approvals: ApprovalRequest[] = [
      { id: "a1", toolUseId: "t1", tool: "ue_mcp", parent: null, at, call: { category: "asset", method: "delete", args: { path: "/Game/Old" } } },
      { id: "a2", toolUseId: "t2", tool: "editor_restart", parent: null, at, operation: "restart", reason: "Live Coding cannot add a class", subagent: "builder" },
    ] as unknown as ApprovalRequest[];
    renderInProject(<Approvals sessionId="s1" approvals={approvals} />);
    expect(screen.getByText("asset.delete")).toBeTruthy();
    expect(screen.getByText(/"path": "\/Game\/Old"/)).toBeTruthy();
    expect(screen.getByText("ue-mcp marks this action as one that deletes or overwrites.")).toBeTruthy();
    expect(screen.getByText("Restart the editor. Unsaved work gets the editor's save prompt first.")).toBeTruthy();
    expect(screen.getByText("Why: Live Coding cannot add a class")).toBeTruthy();
    expect(screen.getByText("from subagent builder")).toBeTruthy();  });

  it("titles an editor stop and start by what they do, and a start loses nothing", () => {
    const approvals: ApprovalRequest[] = [
      { id: "a3", toolUseId: "t3", tool: "editor_restart", parent: null, at, operation: "stop" },
      { id: "a4", toolUseId: "t4", tool: "editor_restart", parent: null, at, operation: "start" },
    ] as unknown as ApprovalRequest[];
    renderInProject(<Approvals sessionId="s1" approvals={approvals} />);
    expect(screen.getByText("Stop the editor?")).toBeTruthy();
    expect(screen.getByText("Stop the editor. Unsaved work gets the editor's save prompt first.")).toBeTruthy();
    expect(screen.getByText("Start the editor?")).toBeTruthy();
    expect(screen.getByText("Start the editor.")).toBeTruthy();
  });

  it("with the PIN asked for, the buttons wait; a cancelled PIN puts them back with the refusal", async () => {
    let refuse: (e: Error) => void = () => undefined;
    const api = fakeApi();
    // The locked transport holds the request while the PIN sheet is up, and answers 423 when it is cancelled.
    api.approve.mockReturnValue(new Promise((_, reject) => (refuse = reject)));
    const approvals = [{ id: "a3", toolUseId: "t3", tool: "shell", parent: null, at, command: "git push" }] as unknown as ApprovalRequest[];
    renderInProject(<Approvals sessionId="s1" approvals={approvals} />, api);
    fireEvent.click(screen.getByText("Allow"));
    await settle();
    expect(api.approve).toHaveBeenCalledWith("s1", "a3", "allow");
    expect(screen.getByLabelText("Deny").getAttribute("aria-disabled")).toBe("true");
    refuse(new Error("Enter your PIN to do this."));
    await settle();
    expect(screen.getByText("Enter your PIN to do this.")).toBeTruthy();
    expect(screen.getByLabelText("Deny").getAttribute("aria-disabled")).not.toBe("true");
  });
});

describe("DialogCard: who decides", () => {
  const base = { id: "d1", sessionId: "s1", title: "Save content?", message: "", buttons: ["Save Selected", "Don't Save"], steps: [{ at, text: "Opened by asset.save" }], held: null, editor: "UnrealEditor", openedAt: at } as unknown as EditorDialog;

  it("waiting for you: its buttons, the assets to tick, and Let the agent decide", async () => {
    const api = fakeApi();
    api.answerDialog.mockResolvedValue({});
    const d = { ...base, asking: { since: now, minHumanMs: 0, deadline: null, policy: { kind: "wait" } }, items: [{ index: 0, label: "BP_Door", checked: true, cells: ["BP_Door", "/Game/BP_Door"] }] } as unknown as EditorDialog;
    renderInProject(<DialogCard dialog={d} now={now} />, api);
    expect(screen.getByText("/Game/BP_Door")).toBeTruthy();
    expect(screen.getByText("Opened by asset.save")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("BP_Door"));
    fireEvent.click(screen.getByText("Save Selected"));
    await settle();
    expect(api.answerDialog).toHaveBeenCalledWith("d1", { answer: "press", button: "Save Selected", items: [{ index: 0, checked: false }] });
  });

  it("hands the dialog to the agent", async () => {
    const api = fakeApi();
    api.answerDialog.mockResolvedValue({});
    renderInProject(<DialogCard dialog={{ ...base, asking: { since: now, minHumanMs: 0, deadline: null, policy: { kind: "wait" } } } as unknown as EditorDialog} now={now} />, api);
    fireEvent.click(screen.getByText("Let the agent decide"));
    await settle();
    expect(api.answerDialog).toHaveBeenCalledWith("d1", { answer: "delegate" });
  });

  it("held by the agent: its row counts down the override, with Press it now or another button instead", async () => {
    const api = fakeApi();
    api.answerDialog.mockResolvedValue({});
    const steps = [{ at, text: "Opened" }, { at, text: "Decision: Don't Save (agent)" }];
    const held = { ...base, steps, held: { button: "Don't Save", until: now + 5000 } } as unknown as EditorDialog;
    // Once pressed, the row reads as recorded.
    const pressed = renderInProject(<DialogCard dialog={{ ...held, held: null, outcome: { kind: "pressed", button: "Don't Save", by: "agent", at: now + 5000 }, steps: [...steps, { at, text: "Pressed: Don't Save (agent)" }] } as unknown as EditorDialog} now={now + 6000} />);
    expect(screen.getByText("Decision: Don't Save (agent)")).toBeTruthy();
    expect(screen.queryByText(/to override/)).toBeNull();
    pressed.unmount();
    renderInProject(<DialogCard dialog={held} now={now} />, api);
    expect(screen.getByText("Decision: Don't Save (agent) · 5 s to override")).toBeTruthy();
    fireEvent.click(screen.getByText("Save Selected instead"));
    await settle();
    expect(api.answerDialog).toHaveBeenCalledWith("d1", { answer: "press", button: "Save Selected" });
  });

  it("decided by the agent: Answer it yourself with any button", () => {
    renderInProject(<DialogCard dialog={{ ...base, mode: "auto" } as unknown as EditorDialog} now={now} />);
    expect(screen.getByText("Answer it yourself:")).toBeTruthy();
    expect(screen.getByText("Don't Save")).toBeTruthy();
  });
});

describe("DialogCard: a native Windows dialog", () => {
  const gpu = {
    id: "g1", sessionId: null, title: "Error", message: "GPU Crashed or D3D Device Removed.", buttons: ["OK"], steps: [], held: null, asking: null, outcome: null,
    mode: "defer", editor: "UnrealEditor", openedAt: at, call: null,
    native: { hwnd: "4242", pid: 77, kind: "gpu-crash", summary: "The editor's GPU device was lost. The editor exits when OK is pressed.", details: ["LogD3D12RHI: Error: DXGI_ERROR_DEVICE_REMOVED"] },
  } as unknown as EditorDialog;

  it("says what it means, offers OK in defer, and keeps the log lines folded until asked", async () => {
    const api = fakeApi();
    api.answerDialog.mockResolvedValue({});
    renderInProject(<DialogCard dialog={gpu} now={now} />, api);
    expect(screen.getByText("GPU device lost")).toBeTruthy();
    expect(screen.getByText("The editor's GPU device was lost. The editor exits when OK is pressed.")).toBeTruthy();
    expect(screen.getByText("Once the editor has exited, start it again from the editor banner.")).toBeTruthy();
    expect(screen.queryByText(/DXGI_ERROR_DEVICE_REMOVED/)).toBeNull();
    fireEvent.click(screen.getByLabelText("From the editor log"));
    expect(screen.getByText(/DXGI_ERROR_DEVICE_REMOVED/)).toBeTruthy();
    expect(screen.queryByText("Let the agent decide")).toBeNull();
    fireEvent.click(screen.getByText("OK"));
    await settle();
    expect(api.answerDialog).toHaveBeenCalledWith("g1", { answer: "press", button: "OK" });
  });
});

describe("DialogCard: the body as ue-mcp read it (#1891)", () => {
  const items = [
    { index: 0, label: "Asset", cells: ["Asset", "File", "Type"], checked: true },
    { index: 1, label: "L_FightArena", cells: ["L_FightArena", "/Game/Maps/Test/L_FightArena", "/Script/Engine.World"], checked: true },
  ];
  const save = {
    id: "d1", sessionId: "s1", title: "Save Content", editor: "UnrealEditor", openedAt: at, held: null, steps: [],
    message: ["Select Content to Save", "Asset", "File", "Type", "L_FightArena", "/Game/Maps/Test/L_FightArena", "/Script/Engine.World", "Save Selected", "Don't Save", "Cancel"].join("\n"),
    buttons: ["Save Selected", "Don't Save", "Cancel"],
    items,
    blocks: [
      { type: "paragraph", text: "Select Content to Save" },
      { type: "table", columns: ["Asset", "File", "Type"], rows: [["L_FightArena", "/Game/Maps/Test/L_FightArena", "/Script/Engine.World"]], checked: [true], items: [1] },
    ],
  } as unknown as EditorDialog;
  const asking = { since: now, minHumanMs: 0, deadline: null, policy: { kind: "wait" } };

  it("the caption, the headings and the row, each once, and no button label in the body", () => {
    renderInProject(<DialogCard dialog={{ ...save, mode: "auto" } as unknown as EditorDialog} now={now} />);
    for (const text of ["Select Content to Save", "Asset", "File", "Type", "L_FightArena", "/Game/Maps/Test/L_FightArena", "/Script/Engine.World", "Don't Save"]) {
      expect(screen.getAllByText(text)).toHaveLength(1);
    }
    // Read-only while the agent decides.
    const box = screen.getByLabelText("Select L_FightArena");
    expect(box.querySelector("polyline")).toBeTruthy();
    expect(box.getAttribute("aria-disabled")).toBe("true");
  });

  it("ticks a row in the table and sends it with the press while Studio is asking", async () => {
    const api = fakeApi();
    api.answerDialog.mockResolvedValue({});
    renderInProject(<DialogCard dialog={{ ...save, mode: "interactive", asking } as unknown as EditorDialog} now={now} />, api);
    fireEvent.click(screen.getByLabelText("Select L_FightArena"));
    fireEvent.click(screen.getByText("Save Selected"));
    await settle();
    expect(api.answerDialog).toHaveBeenCalledWith("d1", { answer: "press", button: "Save Selected", items: [{ index: 1, checked: false }] });
  });

  it("falls back to the flat text, without the button labels, when there are no blocks", () => {
    renderInProject(<DialogCard dialog={{ ...save, blocks: undefined, mode: "auto" } as unknown as EditorDialog} now={now} />);
    const flat = "Select Content to Save\nAsset\nFile\nType\nL_FightArena\n/Game/Maps/Test/L_FightArena\n/Script/Engine.World";
    expect(screen.getByText((_, el) => !!el && el.children.length === 0 && el.textContent === flat)).toBeTruthy();
    expect(screen.getAllByText("Don't Save")).toHaveLength(1);
  });
});

describe("DialogCard: a dialog with a form (ue-mcp 1.4.16-beta.17)", () => {
  const ROW_A = "L_Test | /Game/L_Test | /Script/Engine.World";
  const ROW_B = "M_A | /Game/M_A | /Script/Engine.Material";
  const form = {
    tables: [{
      columns: ["Asset", "File", "Type"],
      rows: [
        { id: ROW_A, cells: ["L_Test", "/Game/L_Test", "/Script/Engine.World"], checked: true, enabled: true },
        { id: ROW_B, cells: ["M_A", "/Game/M_A", "/Script/Engine.Material"], checked: true, enabled: true },
      ],
    }],
    checkboxes: [{ id: "Remember", label: "Remember", checked: false, enabled: true }],
    textFields: [{ index: 0, label: "Name", value: "Door", readOnly: false, enabled: true }],
    combos: [],
  };
  const save = {
    id: "d1", sessionId: "s1", title: "Save Content", editor: "UnrealEditor", openedAt: at, held: null, steps: [], outcome: null,
    message: "Select Content to Save", buttons: ["Save Selected", "Don't Save", "Cancel"], mode: "interactive",
    asking: { since: now, minHumanMs: 0, deadline: null, policy: { kind: "wait" } },
    blocks: [
      { type: "paragraph", text: "Select Content to Save" },
      { type: "table", columns: ["Asset", "File", "Type"], rows: [["L_Test", "/Game/L_Test", "/Script/Engine.World"], ["M_A", "/Game/M_A", "/Script/Engine.Material"]], checked: [true, true] },
    ],
    form,
  } as unknown as EditorDialog;

  it("draws the table with its headings and a checkbox per row, and only the dialog's own buttons", () => {
    renderInProject(<DialogCard dialog={save} now={now} />);
    for (const text of ["Select Content to Save", "Asset", "File", "Type", "L_Test", "/Game/L_Test", "M_A"]) expect(screen.getAllByText(text)).toHaveLength(1);
    expect(screen.getByLabelText("Select L_Test").querySelector("polyline")).toBeTruthy();
    expect(screen.getByLabelText("Select M_A")).toBeTruthy();
    expect(screen.queryByText(/instead/)).toBeNull();
    for (const b of ["Save Selected", "Don't Save", "Cancel", "Let the agent decide"]) expect(screen.getByText(b)).toBeTruthy();
  });

  it("sends what was changed as set, with the button pressed", async () => {
    const api = fakeApi();
    api.answerDialog.mockResolvedValue({});
    renderInProject(<DialogCard dialog={save} now={now} />, api);
    fireEvent.click(screen.getByLabelText("Select M_A"));
    fireEvent.click(screen.getByLabelText("Remember"));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Gate" } });
    fireEvent.click(screen.getByText("Save Selected"));
    await settle();
    expect(api.answerDialog).toHaveBeenCalledWith("d1", {
      answer: "press",
      button: "Save Selected",
      set: [{ row: ROW_B, checked: false }, { checkbox: "Remember", checked: true }, { textField: 0, text: "Gate" }],
    });
  });

  it("shows what the agent ticked while its answer counts down, and an override sends the card's ticks", async () => {
    const api = fakeApi();
    api.answerDialog.mockResolvedValue({});
    const held = { ...save, mode: "auto", asking: null, held: { button: "Don't Save", until: now + 5000 }, agentSet: [{ row: ROW_A, checked: false }], steps: [{ at, text: "Decision: Don't Save (agent)" }] } as unknown as EditorDialog;
    renderInProject(<DialogCard dialog={held} now={now} />, api);
    expect(screen.getByText("Agent's changes: L_Test unticked")).toBeTruthy();
    expect(screen.getByLabelText("Select L_Test").querySelector("polyline")).toBeNull();
    fireEvent.click(screen.getByLabelText("Select L_Test"));
    fireEvent.click(screen.getByLabelText("Select M_A"));
    fireEvent.click(screen.getByText("Save Selected instead"));
    await settle();
    expect(api.answerDialog).toHaveBeenCalledWith("d1", { answer: "press", button: "Save Selected", set: [{ row: ROW_B, checked: false }] });
  });
});

describe("Forms", () => {
  it("a yes or no, a choice and a number; Decline sends decline", async () => {
    const api = fakeApi();
    api.answerForm.mockResolvedValue({});
    const form = {
      id: "f2", sessionId: "s1", call: "feedback.submit", message: "Send it?", required: [], at,
      fields: { attach: { type: "boolean", title: "Attach the log" }, level: { type: "string", title: "Severity", enum: ["low", "high"], enumNames: ["Low", "High"] }, n: { type: "number", title: "Count", description: "How many times" } },
    } as unknown as PendingForm;
    renderInProject(<FormCards forms={[form]} />, api);
    expect(screen.getByText("Attach the log")).toBeTruthy();
    expect(screen.getByText("How many times")).toBeTruthy();
    expect(screen.getAllByText("OPTIONAL").length).toBeGreaterThan(0);
    // Nothing required, so nothing folds; the two-option choice is a strip of buttons.
    expect(screen.getByRole("radio", { name: "Low" })).toBeTruthy();
    fireEvent.click(screen.getByText("Decline"));
    await settle();
    expect(api.answerForm).toHaveBeenCalledWith("f2", { action: "decline" });
  });

  it("the agent's ask_user question answers with the option tapped, or the user's own words", async () => {
    const api = fakeApi();
    api.answerForm.mockResolvedValue({});
    const form = {
      id: "f3", sessionId: "s1", call: "ask_user", message: "Which door?", required: [], at, fields: {},
      ask: { questions: [{ id: "answer", question: "Which door?", options: [{ label: "Oak" }, { label: "Steel" }], multi: false, other: true }], later: false },
    } as unknown as PendingForm;
    const view = renderInProject(<FormCards forms={[form]} />, api);
    expect(screen.getByText("Which door?")).toBeTruthy();
    expect(screen.queryByText("Submit")).toBeNull();
    fireEvent.click(screen.getByText("Steel"));
    await settle();
    expect(api.answerForm).toHaveBeenCalledWith("f3", { action: "accept", content: { answer: "Steel" } });
    view.unmount();
    renderInProject(<FormCards forms={[form]} />, api);
    fireEvent.change(screen.getByLabelText("Your own answer"), { target: { value: "a curtain" } });
    fireEvent.click(screen.getByText("Send"));
    await settle();
    expect(api.answerForm).toHaveBeenLastCalledWith("f3", { action: "accept", content: { "answer.other": "a curtain" } });
  });

  it("the agent's card of several questions takes several choices, shows the recommendation, and sends some answers now", async () => {
    const api = fakeApi();
    api.answerForm.mockResolvedValue({});
    const form = {
      id: "f4", sessionId: "s1", call: "ask_user", message: "Level", required: [], at, fields: {},
      ask: {
        title: "Level",
        later: true,
        questions: [
          { id: "lighting", question: "Which lighting?", options: [{ label: "Baked", description: "Lightmass, static", recommended: true }, { label: "Lumen" }], multi: false, other: false },
          { id: "extras", question: "Which effects?", options: [{ label: "Fog" }, { label: "Bloom" }, { label: "Rain" }], multi: true, other: false },
        ],
      },
    } as unknown as PendingForm;
    renderInProject(<FormCards forms={[form]} />, api);
    expect(screen.getByText("Lightmass, static")).toBeTruthy();
    expect(screen.getByText(/Answer when you can/)).toBeTruthy();
    expect(screen.getByText("Dismiss")).toBeTruthy();
    fireEvent.click(screen.getByText("Fog"));
    fireEvent.click(screen.getByText("Rain"));
    fireEvent.click(screen.getByText("Send 1 of 2"));
    await settle();
    expect(api.answerForm).toHaveBeenCalledWith("f4", { action: "accept", content: { extras: ["Fog", "Rain"] } });
  });

  it("with requireFilled, Submit waits for every required field", () => {
    const onSubmit = vi.fn();
    renderInProject(<FieldsForm fields={{ name: { type: "string", title: "Name" } }} required={["name"]} sent={false} error={null} requireFilled onSubmit={onSubmit} onDecline={() => undefined} />);
    fireEvent.click(screen.getByText("Submit"));
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "door" } });
    fireEvent.click(screen.getByText("Submit"));
    expect(onSubmit).toHaveBeenCalledWith({ name: "door" });
  });
});

describe("CompactionMarker: its kinds", () => {
  type Compaction = Extract<TranscriptEntry, { kind: "compaction" }>;
  const entry = (over: Partial<Compaction> = {}) => ({ kind: "compaction", at, trigger: "auto", state: "done", before: 852_300, after: 21_400, summary: "kept", method: "summary", model: "Sonnet 5.5", ms: 23_000, ...over }) as Compaction;

  it("a subagent's failed compaction has no Try again", () => {
    renderInProject(
      <CompactContext.Provider value={() => undefined}>
        <CompactionMarker entry={entry({ state: "failed", after: undefined, summary: undefined, error: "Overloaded.", parent: "call-1" })} />
      </CompactContext.Provider>,
    );
    fireEvent.click(screen.getByText("Why"));
    expect(screen.queryByText("Try again")).toBeNull();
  });

  it("trimmed: the oldest part was cut, and why", () => {
    renderInProject(<CompactionMarker entry={entry({ method: "truncated", summary: undefined, error: "the summary was empty" })} />);
    expect(screen.getByText("Context trimmed")).toBeTruthy();
  });

  it("by Claude's runtime: opens to say the runtime kept its summary", () => {
    renderInProject(<CompactionMarker entry={entry({ method: "runtime", summary: undefined })} />);
    fireEvent.click(screen.getByText("Summary"));
    expect(screen.getByText(/Claude's runtime summarised the conversation/)).toBeTruthy();
    expect(screen.getByText("The runtime did not hand over its summary.")).toBeTruthy();
  });
});

describe("AssetDiffView: only what changed", () => {
  const view = (path: string, status: "added" | "modified" | "deleted" = "modified", open = true) => {
    renderInProject(<AssetDiffView diff={change(path).assetDiff!} name={path.split("/").pop()!} status={status} />);
    if (open) openAll();
  };

  it("starts the property tree fully collapsed, and a node the reader opens stays open", () => {
    view("Content/UI/HUD/WBP_GameHUD.uasset", "modified", false);
    expect(treeNodes().length).toBeGreaterThan(0);
    expect(treeNodes().every((e) => e.getAttribute("aria-expanded") === "false")).toBe(true);
    expect(screen.queryByText(reads("Widget WardMeter › Hide when Full"))).toBeNull();
    const first = treeNodes()[0];
    fireEvent.click(first);
    expect(treeNodes()[0].getAttribute("aria-expanded")).toBe("true");
    const open = treeNodes().filter((e) => e.getAttribute("aria-expanded") === "true").length;
    // Opening a node below it leaves the first open.
    const inner = treeNodes().find((e) => e.getAttribute("aria-expanded") === "false");
    if (inner) fireEvent.click(inner);
    expect(treeNodes()[0].getAttribute("aria-expanded")).toBe("true");
    expect(treeNodes().filter((e) => e.getAttribute("aria-expanded") === "true").length).toBeGreaterThanOrEqual(open);
  });

  it("a widget property: one tree row named by its widget and details-panel label, the values under it; no badge, no Before and After blocks", () => {
    view("Content/UI/HUD/WBP_GameHUD.uasset");
    expect(screen.getByLabelText("Differences in WBP_GameHUD.uasset")).toBeTruthy();
    expect(screen.getByText(reads("Widget WardMeter › Hide when Full"))).toBeTruthy();
    expect(screen.getByLabelText("Changed").textContent).toBe("~");
    expect(screen.getByText(reads("False"))).toBeTruthy();
    expect(screen.getByText(reads(/^→\sTrue$/))).toBeTruthy();
    expect(screen.queryByText(/^CHANGED$/i)).toBeNull();
    expect(screen.queryByText(reads("Parent class"))).toBeNull();
  });

  it("a graph: an added node is a + row, the verb its glyph says dropped from its name", () => {
    view("Content/Characters/Player/BP_PlayerCharacterMovementComponent.uasset");
    const branch = screen.getByLabelText("Branch");
    expect(branch.textContent?.replace(ZW, "")).toMatch(/^▾\+Branch1$/);
    expect(screen.queryByText(reads(/^Added Node Branch/))).toBeNull();
    expect(screen.queryByText(/Structure \(blueprint diff\)/)).toBeNull();
  });

  it("a sound with no records and no picture: its changed facts are rows of the tree, not a tile", () => {
    view("Content/Audio/SW_WardChime.uasset");
    expect(screen.queryByLabelText(/SoundWave SW_WardChime/)).toBeNull();
    expect(screen.getByText(reads("Facts"))).toBeTruthy();
    expect(screen.getByText(reads("Duration"))).toBeTruthy();
  });

  it("an added asset with no picture: its facts are rows of the tree, with After only", () => {
    view("Content/Input/Actions/IA_WallRunWhileCrouched.uasset", "added");
    expect(screen.getByText(reads("Details of this version"))).toBeTruthy();
    expect(screen.queryByTestId("value-before")).toBeNull();
    expect(screen.getAllByTestId("value-after").length).toBeGreaterThan(0);
  });

  it("a Blueprint that gained a component: no thumbnails though both versions have one, the tree carries the change", () => {
    view("Content/Enemies/BP_ValeEnemy_Humanoid.uasset");
    expect(screen.queryByText(/^(Before|After|New)$/)).toBeNull();
    expect(screen.queryByLabelText(/BP_ValeEnemy_Humanoid\.uasset (before|after)/)).toBeNull();
    expect(screen.getByText(reads("CombatFeedback"))).toBeTruthy();
  });

  it("a changed texture: Before and After side by side above its records", () => {
    view("Content/Environment/Textures/T_RockMoss_D.uasset");
    expect(screen.getByText(/^Before$/)).toBeTruthy();
    expect(screen.getByText(/^After$/)).toBeTruthy();
    expect(screen.getByText(reads("Adjust Brightness"))).toBeTruthy();
  });

  it("a changed material instance with one side's thumbnail failed: no pictures at all, not a lone side", () => {
    view("Content/Environment/Materials/MI_RockMossyCliffFace_Variant02.uasset");
    expect(screen.queryByText(/^(Before|After)$/)).toBeNull();
    expect(screen.queryByText(/No picture/)).toBeNull();
  });

  it("a new static mesh: its one picture, labelled New", () => {
    view("Content/Props/SM_LanternHanging.uasset", "added");
    expect(screen.getByText(/^New$/)).toBeTruthy();
    expect(screen.queryByText(/^Before$/)).toBeNull();
  });

  it("an asset Unreal could not load: why, and what Keep and Revert do without it", () => {
    view("Content/Props/SM_CrateWoodenLarge.uasset");
    expect(screen.getByText(/Unreal could not load this asset to diff it/)).toBeTruthy();
    expect(screen.getByText(/byte for byte/)).toBeTruthy();
  });
});

describe("DiffTreeGrid: a row on a phone", () => {
  const leaf = (id: string, label: string, sides: Partial<DiffTreeRow>, tone: DiffTreeRow["tone"] = "mod"): DiffTreeRow => ({ id, label: [label], tone, children: [], count: 1, ...sides });
  const group = (children: DiffTreeRow[]): DiffTreeRow => ({ id: "s:Details", label: ["Details"], tone: null, section: true, children, count: children.length });
  const grid = (rows: DiffTreeRow[], width = 340) => {
    renderInProject(<DiffTreeGrid roots={[group(rows)]} name="DA_Waves" width={width} />);
    openAll();
  };
  const style = (el: Element) => getComputedStyle(el);

  it("a short change sits on its name's line; a longer one goes under the name; two long values take a line each", () => {
    const short = leaf("a", "Mobility", { before: diffValue("Static"), after: diffValue("Movable") });
    const under = leaf("b", "Wave Spawn Interval Seconds Multiplier", { before: diffValue("1.5"), after: diffValue("2.25") });
    const long = leaf("c", "Tag", { before: diffValue("Spawn.Gate.North.Inner.Primary"), after: diffValue("Spawn.Gate.South.Outer.Secondary") });
    expect(rowLayout(short, 1, 340)).toBe("inline");
    expect(rowLayout(under, 1, 340)).toBe("under");
    expect(rowLayout(long, 1, 340)).toBe("split");
    grid([short, under, long]);
    // Inline and under: Before, then After behind an arrow. Split: each value says which side it is.
    expect(screen.getByText(reads("Static"))).toBeTruthy();
    expect(screen.getByText(reads(/^→\sMovable$/))).toBeTruthy();
    expect(screen.getByText(reads(/^→\s2\.25$/))).toBeTruthy();
    expect(screen.getByText(reads(/^Before\sSpawn\.Gate\.North/))).toBeTruthy();
    expect(screen.getByText(reads(/^After\sSpawn\.Gate\.South/))).toBeTruthy();
    // The name of an inline row does not take the whole line; the others' do.
    const nameBox = (id: string) => screen.getByTestId(`row-${id}`).firstElementChild!;
    expect(style(nameBox("a")).width).not.toBe("100%");
    expect(style(nameBox("b")).width).toBe("100%");
  });

  it("a removed value is struck through; a changed row's Before is not", () => {
    grid([
      leaf("gone", "Allowed Tag", { before: diffValue("Spawn.Gate") }, "del"),
      leaf("both", "Count", { before: diffValue("3"), after: diffValue("4") }),
    ]);
    const decoration = (el: Element) => `${style(el).textDecorationLine || ""} ${style(el).textDecoration || ""}`;
    expect(decoration(screen.getByText(reads("Spawn.Gate")))).toContain("line-through");
    expect(decoration(screen.getByText(reads("3")))).not.toContain("line-through");
  });

  it("a colour value gets a swatch in its colour", () => {
    grid([leaf("col", "Tint", { before: diffValue("(R=1.000000,G=0.000000,B=0.000000,A=1.000000)"), after: diffValue("(R=0.000000,G=0.000000,B=1.000000,A=1.000000)") })]);
    const swatches = screen.getAllByTestId("swatch");
    expect(swatches).toHaveLength(2);
    expect(style(swatches[0]).backgroundColor).toBe("rgb(255, 0, 0)");
    expect(style(swatches[1]).backgroundColor).toBe("rgb(0, 0, 255)");
  });

  it("a many-line value opens in place on a tap, the lines it gained marked, and folds back", () => {
    grid([leaf("list", "Allowed Biomes", { before: diffValue('("Forest","Swamp")'), after: diffValue('("Forest","Swamp","Tundra")') })]);
    const after = screen.getByLabelText(/^Allowed Biomes, After:/);
    expect(after.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText(reads("Tundra"))).toBeNull();
    fireEvent.click(after);
    expect(screen.getByLabelText(/^Allowed Biomes, After:/).getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByTestId("line-add").textContent).toBe("Tundra");
    expect(screen.getAllByText(/^After$/).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByLabelText(/^Allowed Biomes, After:/));
    expect(screen.queryByTestId("line-add")).toBeNull();
  });

  it("a group closes to its count with its triangle, and opens again", () => {
    const kids = [leaf("w/a", "Count", { before: diffValue("3"), after: diffValue("4") }), leaf("w/b", "Delay", { before: diffValue("1"), after: diffValue("2") })];
    const waves: DiffTreeRow = { id: "s:Details/p:Waves[0]", label: ["Waves[0]"], tone: null, children: kids, count: 2 };
    grid([waves]);
    const toggle = screen.getByLabelText("Waves[0]");
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(toggle.textContent).toContain("▾");
    expect(toggle.textContent).toContain("2");
    expect(screen.getByText(reads("Delay"))).toBeTruthy();
    fireEvent.click(toggle);
    expect(screen.getByLabelText("Waves[0]").textContent).toContain("▸");
    expect(screen.queryByText(reads("Delay"))).toBeNull();
    fireEvent.click(screen.getByLabelText("Waves[0]"));
    expect(screen.getByText(reads("Delay"))).toBeTruthy();
  });
});

describe("blank pictures", () => {
  const png = (fill: (x: number, y: number) => [number, number, number]) => {
    const p = new PNG({ width: 16, height: 16 });
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) p.data.set([...fill(x, y), 255], (y * 16 + x) * 4);
    return new Uint8Array(PNG.sync.write(p));
  };

  it("decodes a thumbnail on the phone and tells a flat one from a picture", () => {
    const black = decodePng(png(() => [0, 0, 0]));
    const sphere = decodePng(png((x, y) => [x * 16, y * 16, 90]));
    expect(black && isFlatPicture(black)).toBe(true);
    expect(sphere && isFlatPicture(sphere)).toBe(false);
    expect(decodePng(new Uint8Array([1, 2, 3]))).toBeNull();
  });

  it("tells Unreal's grey checkerboard placeholder from a picture", () => {
    const checker = decodePng(png((x, y) => ((Math.floor(x / 4) + Math.floor(y / 4)) % 2 ? [96, 96, 96] : [160, 160, 160])));
    const sphere = decodePng(png((x, y) => [x * 16, y * 16, 90]));
    expect(checker && isBlankPicture(checker)).toBe(true);
    expect(sphere && isBlankPicture(sphere)).toBe(false);
  });
});

describe("TurnReviewCard: a conflict and an undo", () => {
  const review = {
    id: "r2", turn: 1, before: "a", after: "b", at,
    items: [
      { path: "Content/Maps/L_Playtest.umap", group: "level", status: "modified", state: "pending", conflict: true, untracked: true, summary: "2 differences", native: { available: true } },
      { path: "Config/DefaultEngine.ini", group: "config", status: "modified", state: "reverted", undo: "c", summary: "2 lines added, 1 removed", native: { available: false, reason: "Not an asset." } },
    ],
  } as unknown as TurnReview;

  it("Revert anyway asks once more before it loses the user's edits; Undo revert puts the agent's version back", async () => {
    const api = fakeApi();
    api.reviewRevert.mockResolvedValue({ review, outcome: { restored: [], conflicts: [], missing: [] } });
    api.reviewUndo.mockResolvedValue({ review, outcome: { restored: [], conflicts: [], missing: [] } });
    renderInProject(
      <SessionIdContext.Provider value="s1">
        <TurnReviewCard review={review} />
      </SessionIdContext.Provider>,
      api,
    );
    expect(screen.getByText("Outside the agent")).toBeTruthy();
    expect(screen.getByText("This file was changed outside the agent, so Revert left it alone.")).toBeTruthy();
    fireEvent.click(screen.getByText("Revert anyway"));
    expect(screen.getByText("Keep those changes")).toBeTruthy();
    fireEvent.click(screen.getByText("Revert and lose those changes"));
    await settle();
    expect(api.reviewRevert).toHaveBeenCalledWith("s1", "r2", ["Content/Maps/L_Playtest.umap"], true);
    fireEvent.click(screen.getByText("Undo revert"));
    await settle();
    expect(api.reviewUndo).toHaveBeenCalledWith("s1", "r2", "Config/DefaultEngine.ini");
  });
});
