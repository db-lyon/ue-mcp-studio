// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { EditorDialog } from "@ue-mcp-studio/shared";

vi.mock("../api", () => ({ api: { answerDialog: vi.fn(async () => undefined) } }));
import { api } from "../api";
import { DialogBannerLine, DialogCards, DialogLine } from "./Dialogs";
import { chatDialogs, clock, decider, outcomeLine, readyIn, statusLine } from "@ue-mcp-studio/client-core";
import { Entry } from "./Transcript";
import { DialogPolicyField } from "../views/settings/ApprovalsSection";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  delete (window as { ue?: unknown }).ue;
});

const T0 = 1_000_000;
const base: EditorDialog = {
  id: "d1",
  editor: "Scratch",
  title: "Save Content",
  message: "Save these?",
  buttons: ["Save Selected", "Don't Save", "Cancel"],
  mode: "interactive",
  openedAt: T0,
  sessionId: "s1",
  toolUseId: "tu1",
  parent: "a1",
  subagent: "Tidy the level",
  call: "editor.stop_editor",
  asking: { since: T0, minHumanMs: 1000, policy: { kind: "agent", minutes: 2 }, deadline: T0 + 120_000, safeButton: "Cancel" },
  held: null,
  outcome: null,
  steps: [{ at: T0, text: "Asked you" }],
};

const button = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;

describe("a dialog card", () => {
  it("heads the card with its kind and title, keeps the call that met it to the tooltip, and says what happens if nobody answers", () => {
    render(<DialogCards dialogs={[base]} now={T0 + 18_000} />);
    const heading = document.querySelector(".dialog-heading") as HTMLElement;
    expect(heading.textContent).toBe("Editor dialog·Save Content");
    expect(heading.title).toBe("Met by editor(stop_editor) in subagent Tidy the level");
    expect(screen.queryByText(/met by/i)).toBeNull();
    expect(screen.getByText("Save these?")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("Waiting for you · agent decides in 1:42");
    expect(screen.getByText("Asked you")).toBeTruthy();
  });

  it("keeps its buttons off until there has been time to read it", () => {
    const { rerender } = render(<DialogCards dialogs={[base]} now={T0 + 500} />);
    expect(button("Cancel").disabled).toBe(true);
    expect(button("Let the agent decide").disabled).toBe(true);
    rerender(<DialogCards dialogs={[base]} now={T0 + 1000} />);
    expect(button("Cancel").disabled).toBe(false);
  });

  it("presses the chosen button, with the rows as ticked", async () => {
    const items = [
      { index: 0, label: "Asset", cells: ["Asset", "File", "Type"], checked: true },
      { index: 1, label: "L_Test", cells: ["L_Test", "/Game/L_Test", "/Script/Engine.World"], checked: true },
      { index: 2, label: "M_A", cells: ["M_A", "/Game/M_A", "/Script/Engine.Material"], checked: true },
    ];
    render(<DialogCards dialogs={[{ ...base, items }]} now={T0 + 2000} />);
    // The header row is not a question.
    expect(screen.queryByText("Asset")).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: /M_A/ }));
    await act(async () => fireEvent.click(button("Save Selected")));
    expect(api.answerDialog).toHaveBeenCalledWith("d1", { answer: "press", button: "Save Selected", items: [{ index: 1, checked: true }, { index: 2, checked: false }] });
    expect(button("Cancel").disabled).toBe(true);
  });

  it("hands it to the agent", async () => {
    render(<DialogCards dialogs={[base]} now={T0 + 2000} />);
    await act(async () => fireEvent.click(button("Let the agent decide")));
    expect(api.answerDialog).toHaveBeenCalledWith("d1", { answer: "delegate" });
  });

  it("lets the user answer again when the answer did not arrive", async () => {
    vi.mocked(api.answerDialog).mockRejectedValueOnce(new Error("That dialog is no longer waiting."));
    render(<DialogCards dialogs={[base]} now={T0 + 2000} />);
    await act(async () => fireEvent.click(button("Cancel")));
    expect(screen.getByText("That dialog is no longer waiting.")).toBeTruthy();
    expect(button("Cancel").disabled).toBe(false);
  });

  it("counts down a destructive answer the agent chose on its row, with Press now and an override for each other button", async () => {
    const steps = [{ at: T0 - 5_000, text: "Opened" }, { at: T0, text: "Decision: Don't Save (agent)" }];
    const held: EditorDialog = { ...base, mode: "auto", asking: null, held: { button: "Don't Save", until: T0 + 10_000 }, steps };
    const { rerender } = render(<DialogCards dialogs={[held]} now={T0 + 2_100} />);
    expect(screen.getByText("Decision: Don't Save (agent) · 8 s to override")).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();
    // Once pressed, the row collapses to what was recorded.
    rerender(<DialogCards dialogs={[{ ...held, held: null, outcome: { kind: "pressed", button: "Don't Save", by: "agent", at: T0 + 10_000 }, steps: [...steps, { at: T0 + 10_000, text: "Pressed: Don't Save (agent)" }] }]} now={T0 + 11_000} />);
    expect(screen.getByText("Decision: Don't Save (agent)")).toBeTruthy();
    expect(screen.queryByText(/to override/)).toBeNull();
    cleanup();
    render(<DialogCards dialogs={[held]} now={T0 + 2_100} />);
    await act(async () => fireEvent.click(button("Cancel instead")));
    expect(api.answerDialog).toHaveBeenCalledWith("d1", { answer: "press", button: "Cancel" });
    cleanup();
    render(<DialogCards dialogs={[held]} now={T0 + 2_100} />);
    await act(async () => fireEvent.click(button("Press Don't Save now")));
    expect(api.answerDialog).toHaveBeenCalledWith("d1", { answer: "release" });
  });

  it("says to answer in the editor when the project defers dialogs", () => {
    render(<DialogCards dialogs={[{ ...base, mode: "defer", asking: null }]} now={T0} />);
    expect(screen.getByRole("status").textContent).toBe("Waiting for an answer in the editor");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("says the agent is deciding in auto mode, and still lets the user answer", async () => {
    render(<DialogCards dialogs={[{ ...base, mode: "auto", asking: null }]} now={T0} />);
    expect(screen.getByRole("status").textContent).toBe("Agent deciding");
    await act(async () => fireEvent.click(button("Cancel")));
    expect(api.answerDialog).toHaveBeenCalledWith("d1", { answer: "press", button: "Cancel" });
  });

  it("says the agent is deciding once the deadline handed it over, never waiting for you", () => {
    const handed: EditorDialog = { ...base, asking: null, outcome: { kind: "delegated", by: "policy", at: T0 + 120_000 } };
    render(<DialogCards dialogs={[handed]} now={T0 + 121_000} />);
    expect(screen.getByRole("status").textContent).toBe("Agent deciding (timeout)");
    expect(screen.queryByText(/Waiting for you/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Let the agent decide" })).toBeNull();
  });

  it("leaves telling an away user to notifications: the card itself flashes and toasts nothing", () => {
    const drawattention = vi.fn(async () => true);
    const notify = vi.fn(async () => true);
    (window as { ue?: unknown }).ue = { studio: { drawattention, notify } };
    vi.spyOn(document, "hasFocus").mockReturnValue(false);
    render(<DialogCards dialogs={[base]} now={T0} />);
    expect(drawattention).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
    vi.mocked(document.hasFocus).mockRestore();
  });
});

/** The Save Content prompt as ue-mcp reads it: its flat text, its rows, and the same body as blocks. */
const SAVE_ITEMS = [
  { index: 0, label: "Asset", cells: ["Asset", "File", "Type"], checked: true },
  { index: 1, label: "L_FightArena", cells: ["L_FightArena", "/Game/Maps/Test/L_FightArena", "/Script/Engine.World"], checked: true },
];
const saveContent: EditorDialog = {
  ...base,
  message: ["Select Content to Save", "Asset", "File", "Type", "L_FightArena", "/Game/Maps/Test/L_FightArena", "/Script/Engine.World", "Save Selected", "Don't Save", "Cancel"].join("\n"),
  items: SAVE_ITEMS,
  blocks: [
    { type: "paragraph", text: "Select Content to Save" },
    { type: "table", columns: ["Asset", "File", "Type"], rows: [["L_FightArena", "/Game/Maps/Test/L_FightArena", "/Script/Engine.World"]], checked: [true], items: [1] },
  ],
};

describe("a dialog's body as ue-mcp read it (#1891)", () => {
  it("draws the caption as a paragraph and the package list as a table under its headings", () => {
    render(<DialogCards dialogs={[saveContent]} now={T0 + 2000} />);
    expect(screen.getByText("Select Content to Save").tagName).toBe("P");
    const table = screen.getByRole("table");
    expect([...table.querySelectorAll("th[scope=col]")].map((th) => th.textContent)).toEqual(["Asset", "File", "Type"]);
    const cells = [...table.querySelectorAll("tbody tr")].map((tr) => [...tr.querySelectorAll("td:not(.check)")].map((td) => td.textContent));
    expect(cells).toEqual([["L_FightArena", "/Game/Maps/Test/L_FightArena", "/Script/Engine.World"]]);
    // The buttons are buttons, not body text, and the flat message is not drawn too.
    expect(screen.getAllByText("Don't Save")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Don't Save" })).toBeTruthy();
    expect(document.querySelector(".dialog-message")).toBeNull();
    // One checkbox per asset: in the table, not again in a list below it.
    expect(screen.getAllByRole("checkbox")).toHaveLength(1);
  });

  it("ticks a row in the table and sends it with the press while Studio is asking", async () => {
    render(<DialogCards dialogs={[saveContent]} now={T0 + 2000} />);
    const box = screen.getByRole("checkbox", { name: "Select L_FightArena" }) as HTMLInputElement;
    expect(box.checked).toBe(true);
    expect(box.disabled).toBe(false);
    fireEvent.click(box);
    await act(async () => fireEvent.click(button("Save Selected")));
    expect(api.answerDialog).toHaveBeenCalledWith("d1", { answer: "press", button: "Save Selected", items: [{ index: 1, checked: false }] });
  });

  it("shows the ticks read-only when nobody is asking the user", () => {
    render(<DialogCards dialogs={[{ ...saveContent, mode: "auto", asking: null }]} now={T0} />);
    const box = screen.getByRole("checkbox", { name: "Select L_FightArena" }) as HTMLInputElement;
    expect(box.checked).toBe(true);
    expect(box.disabled).toBe(true);
    expect(screen.getByText("Answer it yourself:")).toBeTruthy();
  });

  it("falls back to the flat text, without the button labels, from a ue-mcp that sends no blocks", () => {
    render(<DialogCards dialogs={[{ ...saveContent, blocks: undefined }]} now={T0 + 2000} />);
    const message = document.querySelector(".dialog-message")!;
    expect(message.textContent).toContain("/Game/Maps/Test/L_FightArena");
    expect(message.textContent).not.toContain("Don't Save");
    expect(screen.queryByRole("table")).toBeNull();
    // The rows are still offered to tick, as before.
    expect(screen.getByRole("checkbox", { name: /L_FightArena/ })).toBeTruthy();
  });

  it("draws a table with no checkbox column and no headings", () => {
    render(<DialogCards dialogs={[{ ...base, blocks: [{ type: "table", columns: ["", ""], rows: [["a", "b"], ["c"]] }] }]} now={T0 + 2000} />);
    const table = screen.getByRole("table");
    expect(table.querySelector("thead")).toBeNull();
    expect([...table.querySelectorAll("tbody tr")].map((tr) => tr.children.length)).toEqual([2, 2]);
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
  });
});

describe("a dialog in the transcript and the banner", () => {
  it("says how it ended", () => {
    const at = T0;
    expect(outcomeLine({ ...base, outcome: { kind: "pressed", button: "Cancel", by: "you", at } })).toBe("Pressed: Cancel (you)");
    expect(outcomeLine({ ...base, outcome: { kind: "pressed", button: "Save Selected", by: "agent", at } })).toBe("Pressed: Save Selected (agent)");
    expect(outcomeLine({ ...base, outcome: { kind: "pressed", button: "Cancel", by: "policy", at } })).toBe("Pressed: Cancel (timeout)");
    expect(outcomeLine({ ...base, outcome: { kind: "closed", at } })).toBe("Closed in editor");
    expect(outcomeLine(base)).toBe("");
  });

  it("renders as a terse line in the transcript: a heading and one row per step, nothing repeated under them", () => {
    const steps = [
      { at: T0, text: "Opened" },
      { at: T0 + 27_000, text: "Decision: Don't Save (agent)" },
      { at: T0 + 38_000, text: "Pressed: Don't Save (agent)" },
    ];
    render(<Entry entry={{ kind: "dialog", dialog: { ...base, mode: "auto", asking: null, outcome: { kind: "pressed", button: "Don't Save", by: "agent", at: T0 + 38_000 }, steps } }} />);
    const line = document.querySelector(".dialog-line") as HTMLElement;
    expect(line.querySelector(".dialog-heading")?.textContent).toBe("Editor dialog·Save Content");
    expect(line.textContent).not.toMatch(/met by/i);
    const rows = [...line.querySelectorAll(".dialog-steps li")].map((li) => li.lastElementChild?.textContent);
    expect(rows).toEqual(["Opened", "Decision: Don't Save (agent)", "Pressed: Don't Save (agent)"]);
    expect(screen.getAllByText("Pressed: Don't Save (agent)")).toHaveLength(1);
  });

  it("gives every dialog the banner names a card in the open chat, including one no session owns", () => {
    const unowned: EditorDialog = { ...base, id: "d2", sessionId: null, toolUseId: null, call: null, mode: "auto", asking: null };
    const other: EditorDialog = { ...base, id: "d3", sessionId: "s2" };
    const native: EditorDialog = { ...base, id: "d4", native: { hwnd: "0x1", pid: 1, kind: "message", summary: "A box" } };
    expect(chatDialogs([base, unowned, other, native], "s1").map((d) => d.id)).toEqual(["d1", "d2"]);
    render(<DialogCards dialogs={chatDialogs([unowned], "s1")} now={T0} />);
    expect(screen.getByRole("status").textContent).toBe("Agent deciding");
    fireEvent.click(button("Save Selected"));
    expect(api.answerDialog).toHaveBeenCalled();
  });

  it("puts the dialog in the banner, so a stalled turn is never silent", () => {
    render(<DialogBannerLine dialog={base} now={T0 + 60_000} />);
    expect(screen.getByRole("status").textContent).toBe("Editor waiting on a dialog: Save Content Waiting for you · agent decides in 1:00");
  });

  it("tells the truth about who decides, in every state", () => {
    // Waiting for you only with nothing else to answer it, and with the deadline when there is one.
    expect(statusLine({ ...base, asking: { ...base.asking!, policy: { kind: "wait" }, deadline: null } }, T0)).toBe("Waiting for you");
    expect(statusLine(base, T0 + 15_000)).toBe("Waiting for you · agent decides in 1:45");
    expect(statusLine({ ...base, asking: { ...base.asking!, policy: { kind: "safe", minutes: 2 } } }, T0 + 90_000)).toBe("Waiting for you · Cancel in 0:30");
    expect(statusLine({ ...base, asking: { ...base.asking!, policy: { kind: "safe", minutes: 2 }, deadline: null, safeButton: null } }, T0)).toBe("Waiting for you · no Cancel or Keep to press for you");
    expect(statusLine({ ...base, asking: null, outcome: { kind: "delegated", by: "policy", at: T0 } }, T0)).toBe("Agent deciding (timeout)");
    expect(statusLine({ ...base, asking: null, outcome: { kind: "delegated", by: "you", at: T0 } }, T0)).toBe("Agent deciding");
    expect(statusLine({ ...base, asking: null, mode: "auto" }, T0)).toBe("Agent deciding");
    expect(statusLine({ ...base, asking: null, held: { button: "Don't Save", until: T0 + 8_000 } }, T0)).toBe("Decision: Don't Save (agent) · 8 s to override");
    expect(statusLine({ ...base, asking: null, outcome: { kind: "pressed", button: "Cancel", by: "policy", at: T0 } }, T0)).toBe("Pressed: Cancel (timeout)");
    expect(statusLine({ ...base, asking: null, mode: "interactive" }, T0)).toMatch(/^Not put to Studio yet/);
    expect(decider(base)).toBe("you");
    expect(decider({ ...base, asking: null, outcome: { kind: "delegated", by: "policy", at: T0 } })).toBe("agent");
    expect(readyIn(base, T0 + 400)).toBe(600);
    expect(clock(61_001)).toBe("1:02");
  });
});

describe("the dialog policy setting", () => {
  it("saves each choice, with the minutes", () => {
    const onSave = vi.fn();
    const { rerender } = render(<DialogPolicyField policy={{ kind: "agent", minutes: 2 }} onSave={onSave} />);
    expect((screen.getByRole("radio", { name: "Hand to agent" }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole("radio", { name: "Keep waiting" }));
    expect(onSave).toHaveBeenCalledWith({ kind: "wait" });
    fireEvent.click(screen.getByRole("radio", { name: /Press Cancel or Keep/ }));
    expect(onSave).toHaveBeenCalledWith({ kind: "safe", minutes: 2 });
    rerender(<DialogPolicyField policy={{ kind: "safe", minutes: 2 }} onSave={onSave} />);
    const minutes = screen.getByLabelText("Minutes");
    fireEvent.change(minutes, { target: { value: "5" } });
    fireEvent.blur(minutes);
    expect(onSave).toHaveBeenLastCalledWith({ kind: "safe", minutes: 5 });
  });

  it("hides the minutes for wait, and ignores a value out of range", () => {
    const onSave = vi.fn();
    const { rerender } = render(<DialogPolicyField policy={{ kind: "wait" }} onSave={onSave} />);
    expect(screen.queryByLabelText("Minutes")).toBeNull();
    rerender(<DialogPolicyField policy={{ kind: "agent", minutes: 2 }} onSave={onSave} />);
    fireEvent.change(screen.getByLabelText("Minutes"), { target: { value: "0" } });
    fireEvent.blur(screen.getByLabelText("Minutes"));
    expect(onSave).not.toHaveBeenCalled();
  });
});

describe("a native Windows dialog's card", () => {
  const gpu: EditorDialog = {
    ...base,
    id: "g1",
    title: "Error",
    message: "GPU Crashed or D3D Device Removed.\n\nCheck log for GPU state information.",
    buttons: ["OK"],
    mode: "defer",
    sessionId: null,
    toolUseId: null,
    parent: null,
    subagent: undefined,
    call: null,
    asking: null,
    steps: [],
    native: {
      hwnd: "4242",
      pid: 77,
      kind: "gpu-crash",
      summary: "The editor's GPU device was lost. Unreal cannot recover from this: the editor exits when OK is pressed.",
      details: ["LogD3D12RHI: Error: GPU crash detected: DXGI_ERROR_DEVICE_REMOVED", "LogRHI: Error: Active GPU breadcrumbs: BasePass"],
    },
  };

  it("says what it means, what happens next, and keeps the log lines folded", () => {
    render(<DialogCards dialogs={[gpu]} now={T0} />);
    expect(screen.getByText("GPU device lost")).toBeTruthy();
    expect(screen.getByText(/the editor exits when OK is pressed/)).toBeTruthy();
    expect(screen.getByText("Once the editor has exited, start it again from the editor banner.")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("Waiting for you, here or in the editor");
    const details = document.querySelector("details.dialog-details") as HTMLDetailsElement;
    expect(details.open).toBe(false);
    expect(details.querySelector("summary")?.textContent).toBe("From the editor log (2)");
    expect(details.textContent).toContain("DXGI_ERROR_DEVICE_REMOVED");
  });

  it("offers its own buttons in defer, where a Slate dialog has none, and sends the press", async () => {
    render(<DialogCards dialogs={[gpu]} now={T0} />);
    expect(screen.queryByRole("button", { name: "Let the agent decide" })).toBeNull();
    await act(async () => fireEvent.click(button("OK")));
    expect(api.answerDialog).toHaveBeenCalledWith("g1", { answer: "press", button: "OK" });
  });

  it("leads the banner and the transcript line with what kind of dialog it is", () => {
    render(<><DialogBannerLine dialog={gpu} now={T0} /><DialogLine dialog={{ ...gpu, outcome: { kind: "pressed", button: "OK", by: "you", at: T0 }, steps: [{ at: T0, text: "Pressed: OK (you)" }] }} /></>);
    expect(screen.getByText("The editor lost its GPU device:")).toBeTruthy();
    expect(screen.getAllByText("GPU device lost")).toHaveLength(1);
    expect(screen.getByText("Pressed: OK (you)")).toBeTruthy();
  });

  it("shows no buttons once it is answered, and the agent's line in auto", () => {
    expect(statusLine({ ...gpu, mode: "auto" }, T0)).toBe("Agent deciding · you can answer here too");
    render(<DialogCards dialogs={[{ ...gpu, outcome: { kind: "pressed", button: "OK", by: "you", at: T0 } }]} now={T0} />);
    expect(screen.queryByRole("button", { name: "OK" })).toBeNull();
  });
});

describe("a dialog with a form (ue-mcp 1.4.16-beta.17)", () => {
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
    combos: [{ index: 0, label: "Import As", value: "DataTable", enabled: true, options: ["DataTable", "CurveTable"] }],
  };
  const withForm: EditorDialog = {
    ...base,
    blocks: [
      { type: "paragraph", text: "Select Content to Save" },
      { type: "table", columns: ["Asset", "File", "Type"], rows: [["L_Test", "/Game/L_Test", "/Script/Engine.World"], ["M_A", "/Game/M_A", "/Script/Engine.Material"]], checked: [true, true] },
    ],
    form,
  };

  it("draws the table with its headings and a checkbox per row, and offers only the dialog's own buttons", () => {
    render(<DialogCards dialogs={[withForm]} now={T0 + 2000} />);
    expect(screen.getByText("Select Content to Save")).toBeTruthy();
    expect(screen.getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["", "Asset", "File", "Type"]);
    expect((screen.getByRole("checkbox", { name: "Select L_Test" }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole("checkbox", { name: "Select M_A" }) as HTMLInputElement).checked).toBe(true);
    expect(screen.queryByRole("button", { name: /Asset/ })).toBeNull();
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Save Selected", "Don't Save", "Cancel", "Let the agent decide"]);
  });

  it("sends what was changed as set, with the button pressed", async () => {
    render(<DialogCards dialogs={[withForm]} now={T0 + 2000} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Select M_A" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Remember" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "Gate" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Import As" }), { target: { value: "CurveTable" } });
    await act(async () => fireEvent.click(button("Save Selected")));
    expect(api.answerDialog).toHaveBeenCalledWith("d1", {
      answer: "press",
      button: "Save Selected",
      set: [{ row: ROW_B, checked: false }, { checkbox: "Remember", checked: true }, { textField: 0, text: "Gate" }, { combo: 0, option: "CurveTable" }],
    });
  });

  it("sends the button alone when nothing on the form changed", async () => {
    render(<DialogCards dialogs={[withForm]} now={T0 + 2000} />);
    await act(async () => fireEvent.click(button("Cancel")));
    expect(api.answerDialog).toHaveBeenCalledWith("d1", { answer: "press", button: "Cancel" });
  });

  it("shows what the agent ticked while its answer counts down, and an override sends the card's ticks", async () => {
    const held: EditorDialog = {
      ...withForm, mode: "auto", asking: null,
      held: { button: "Don't Save", until: T0 + 10_000 },
      agentSet: [{ row: ROW_A, checked: false }],
      steps: [{ at: T0, text: "Decision: Don't Save (agent)" }],
    };
    render(<DialogCards dialogs={[held]} now={T0 + 2000} />);
    expect(screen.getByText("Agent's changes: L_Test unticked")).toBeTruthy();
    expect(screen.getByText("Decision: Don't Save (agent) · 8 s to override")).toBeTruthy();
    expect((screen.getByRole("checkbox", { name: "Select L_Test" }) as HTMLInputElement).checked).toBe(false);
    fireEvent.click(screen.getByRole("checkbox", { name: "Select L_Test" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select M_A" }));
    await act(async () => fireEvent.click(button("Save Selected instead")));
    expect(api.answerDialog).toHaveBeenCalledWith("d1", { answer: "press", button: "Save Selected", set: [{ row: ROW_B, checked: false }] });
  });

  it("keeps the form read-only while the agent decides", () => {
    render(<DialogCards dialogs={[{ ...withForm, mode: "auto", asking: null }]} now={T0 + 2000} />);
    expect((screen.getByRole("checkbox", { name: "Select L_Test" }) as HTMLInputElement).disabled).toBe(true);
  });
});
