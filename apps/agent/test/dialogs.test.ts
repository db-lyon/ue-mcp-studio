import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { ActionResult } from "ue-mcp/daemon";
import { isDestructiveAnswer, safeButton, type DialogPolicy } from "@ue-mcp-studio/shared";
import { DialogBroker, WAIT_POLICY_CALL_MS, type CallOptions, type DialogPromptRequest, type DialogPromptResult } from "../src/dialogs.js";
import { dialogAnswerOf } from "../src/dialog-routes.js";
import { SessionStore } from "../src/sessions.js";
import type { AgentHost } from "../src/tools.js";

const ok = (text = "{}"): ActionResult => ({ isError: false, content: [{ type: "text", text }] });
const BUTTONS = ["Save Selected", "Don't Save", "Cancel"];

type Listener = (e: { type: string; data: Record<string, unknown> }) => void;

/** A daemon: callAction records each call and its options; events are a list and a bus. */
function daemon() {
  const calls: Array<{ category: string; action: string; args?: Record<string, unknown>; opts?: CallOptions }> = [];
  const published: Array<{ type: string; data: Record<string, unknown> }> = [];
  const listeners = new Set<Listener>();
  let next: (category: string, action: string, opts?: CallOptions) => Promise<ActionResult> = async () => ok();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "studio-dialogs-"));
  const host: AgentHost & { callAction: (c: string, a: string, args?: Record<string, unknown>, opts?: CallOptions) => Promise<ActionResult> } = {
    projectDir: "C:/Game",
    dataDir,
    callAction: (category, action, args, opts) => {
      calls.push({ category, action, args, opts });
      return next(category, action, opts);
    },
    editors: () => [],
    editorOperation: async () => ({}),
    events: {
      publish: (type, data = {}) => {
        published.push({ type, data });
        return undefined;
      },
      subscribe: (l) => {
        listeners.add(l);
        return () => listeners.delete(l);
      },
    },
    setBusy: () => {},
    log: { info: () => {}, warn: () => {} },
  };
  const emit = (type: string, data: Record<string, unknown>) => {
    for (const l of listeners) l({ type, data });
  };
  return { host, calls, published, emit, dataDir, setNext: (f: typeof next) => (next = f) };
}

function request(over: Partial<DialogPromptRequest["dialog"]> = {}): DialogPromptRequest {
  return {
    message: "Unreal is blocked: Save Content",
    requestedSchema: { type: "object", properties: { button: { type: "string" } }, required: ["button"] },
    dialog: { editor: "Scratch", title: "Save Content", message: "Save these?", buttons: BUTTONS, subject: "editor.stop_editor", minHumanMs: 1000, ...over },
  };
}

let policy: DialogPolicy = { kind: "agent", minutes: 2 };

function setup() {
  const d = daemon();
  const store = new SessionStore(d.dataDir);
  const broker = new DialogBroker({ host: d.host, store, policy: () => policy, holdMs: 10_000 });
  const s = store.create();
  s.transcript.push({ kind: "tool", call: { id: "tu1", name: "ue_mcp", input: { action: "call", category: "editor", method: "stop_editor" }, outcome: "pending", startedAt: "now" } });
  store.save(s);
  return { ...d, store, broker, s };
}

beforeEach(() => {
  vi.useFakeTimers();
  policy = { kind: "agent", minutes: 2 };
});
afterEach(() => vi.useRealTimers());

describe("a Studio call's dialog", () => {
  it("passes the prompt with each call when the daemon offers it, and waits past the policy's deadline", async () => {
    const { host, calls, broker } = setup();
    await broker.wrap(host, "s").callAction("level", "spawn_actor", {});
    expect(typeof calls[0].opts?.dialogPrompt).toBe("function");
    expect(calls[0].opts?.dialogWaitMs).toBe(2 * 60_000 + 15_000);
    policy = { kind: "wait" };
    await broker.wrap(host, "s").callAction("level", "spawn_actor", {});
    expect(calls[1].opts?.dialogWaitMs).toBe(WAIT_POLICY_CALL_MS);
  });

  it("shows the dialog as a card naming the call that met it, and a line in the transcript", async () => {
    const { broker, store, s, published } = setup();
    void broker.prompt(s.id, "editor", "stop_editor", request());
    const [d] = broker.state().dialogs;
    expect(d).toMatchObject({ title: "Save Content", message: "Save these?", buttons: BUTTONS, sessionId: s.id, toolUseId: "tu1", call: "editor.stop_editor", mode: "interactive" });
    expect(d.asking).toMatchObject({ minHumanMs: 1000, policy: { kind: "agent", minutes: 2 }, safeButton: "Cancel" });
    expect(store.get(s.id)!.transcript.at(-1)).toMatchObject({ kind: "dialog", dialog: { id: d.id } });
    expect(published.map((p) => p.type)).toEqual(expect.arrayContaining(["transcript.added", "dialog.changed"]));
  });

  it("names the subagent whose call met it", async () => {
    const { broker, store, s } = setup();
    const st = store.get(s.id)!;
    st.transcript.unshift({ kind: "tool", call: { id: "a1", name: "agent", input: { description: "Tidy the level", prompt: "x" }, outcome: "pending", startedAt: "now" } });
    st.transcript.push({ kind: "tool", call: { id: "tu2", name: "ue_mcp", input: { action: "call", category: "level", method: "save" }, outcome: "pending", startedAt: "now" }, parent: "a1" });
    store.save(st);
    void broker.prompt(s.id, "level", "save", request());
    expect(broker.state().dialogs[0]).toMatchObject({ toolUseId: "tu2", parent: "a1", subagent: "Tidy the level" });
  });

  it("presses the button the user picked, with the rows they ticked, once they have had time to read it", async () => {
    const { broker, s } = setup();
    const items = [{ index: 0, label: "L_Test", cells: ["L_Test", "/Game/L_Test", "/Script/Engine.World"], checked: true }, { index: 1, label: "M_A", cells: ["M_A", "/Game/M_A", "/Script/Engine.Material"], checked: true }];
    const answer = broker.prompt(s.id, "editor", "stop_editor", request({ items }));
    const id = broker.state().dialogs[0].id;
    expect(await broker.answer(id, { answer: "press", button: "Save Selected" })).toBe("Read the dialog first.");
    vi.advanceTimersByTime(1000);
    expect(await broker.answer(id, { answer: "press", button: "Save Selected", items: [{ index: 1, checked: false }] })).toBeNull();
    await expect(answer).resolves.toEqual({ action: "accept", content: { button: "Save Selected", items: ["item_0"] } });
    expect(broker.state().dialogs).toEqual([]);
  });

  it("tells the agent the user's press on the card was their decision, so it does not retry (#187)", async () => {
    const { broker, s, host, setNext } = setup();
    setNext(async (_c, _a, opts) => {
      const answer = opts?.dialogPrompt?.(request());
      vi.advanceTimersByTime(1000);
      await broker.answer(broker.state().dialogs[0].id, { answer: "press", button: "Cancel" });
      await answer;
      return { isError: true, content: [{ type: "text", text: "The call was cancelled." }] };
    });
    const r = await broker.wrap(host, s.id).callAction("editor", "play_in_editor", {});
    expect(r.content.map((c) => c.text).join("\n")).toMatch(/user answered the editor's dialog "Save Content" with Cancel.*do not repeat the call/s);
    setNext(async () => ok());
    const next = await broker.wrap(host, s.id).callAction("level", "save", {});
    expect(next.content).toHaveLength(1);
  });

  it("refuses a button the dialog does not have", async () => {
    const { broker, s } = setup();
    void broker.prompt(s.id, "editor", "stop_editor", request());
    vi.advanceTimersByTime(1000);
    expect(await broker.answer(broker.state().dialogs[0].id, { answer: "press", button: "Delete Everything" })).toMatch(/no button/);
  });

  it("hands the dialog to the agent when the user says so", async () => {
    const { broker, s, store } = setup();
    const answer = broker.prompt(s.id, "editor", "stop_editor", request());
    vi.advanceTimersByTime(1000);
    const id = broker.state().dialogs[0].id;
    expect(await broker.answer(id, { answer: "delegate" })).toBeNull();
    await expect(answer).resolves.toEqual({ action: "delegate" });
    const line = store.get(s.id)!.transcript.at(-1);
    expect(line?.kind === "dialog" && line.dialog.outcome).toMatchObject({ kind: "delegated", by: "you" });
  });
});

describe("the policy timers", () => {
  it("lets the agent decide after N minutes", async () => {
    const { broker, s } = setup();
    let result: DialogPromptResult | null = null;
    void broker.prompt(s.id, "editor", "stop_editor", request()).then((r) => (result = r));
    await vi.advanceTimersByTimeAsync(2 * 60_000 - 1);
    expect(result).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(result).toEqual({ action: "delegate" });
  });

  it("presses the safe default after N minutes", async () => {
    policy = { kind: "safe", minutes: 1 };
    const { broker, s, store } = setup();
    const answer = broker.prompt(s.id, "editor", "stop_editor", request({ buttons: ["Keep", "Revert"] }));
    await vi.advanceTimersByTimeAsync(60_000);
    await expect(answer).resolves.toEqual({ action: "accept", content: { button: "Keep" } });
    const line = store.get(s.id)!.transcript.at(-1);
    expect(line?.kind === "dialog" && line.dialog.outcome).toMatchObject({ kind: "pressed", button: "Keep", by: "policy" });
  });

  it("waits for the user when the safe policy has no safe button to press", async () => {
    policy = { kind: "safe", minutes: 1 };
    const { broker, s } = setup();
    let settled = false;
    void broker.prompt(s.id, "editor", "stop_editor", request({ buttons: ["Yes", "No"] })).then(() => (settled = true));
    expect(broker.state().dialogs[0].asking?.deadline).toBeNull();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(settled).toBe(false);
  });

  it("waits indefinitely under the wait policy, and stops asking once the dialog closes", async () => {
    policy = { kind: "wait" };
    const { broker, s, emit } = setup();
    const answer = broker.prompt(s.id, "editor", "stop_editor", request());
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(broker.state().dialogs).toHaveLength(1);
    emit("dialog.closed", { editor: "Scratch", title: "Save Content", buttons: BUTTONS });
    await expect(answer).resolves.toEqual({ action: "cancel" });
    expect(broker.state().dialogs).toEqual([]);
  });

  it("cancels the timer when the user answers first", async () => {
    const { broker, s } = setup();
    const answer = broker.prompt(s.id, "editor", "stop_editor", request());
    vi.advanceTimersByTime(1000);
    await broker.answer(broker.state().dialogs[0].id, { answer: "press", button: "Cancel" });
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    await expect(answer).resolves.toEqual({ action: "accept", content: { button: "Cancel" } });
  });
});

describe("the agent's answer in auto mode", () => {
  function openAuto(emit: (type: string, data: Record<string, unknown>) => void) {
    emit("dialog.opened", { editor: "Scratch", title: "Save Content", message: "Save these?", buttons: BUTTONS, mode: "auto" });
  }

  it("presses an answer that keeps work at once, and shows who pressed it", async () => {
    const { host, broker, calls, emit, s, store } = setup();
    const call = broker.wrap(host, s.id).callAction("editor", "stop_editor", {});
    openAuto(emit);
    expect(broker.state().dialogs[0]).toMatchObject({ mode: "auto", sessionId: s.id, call: "editor.stop_editor" });
    await call;
    await broker.wrap(host, s.id).callAction("editor", "respond_to_dialog", { buttonLabel: "Save Selected" });
    expect(calls.at(-1)).toMatchObject({ action: "respond_to_dialog", args: { buttonLabel: "Save Selected" } });
    emit("dialog.answered", { editor: "Scratch", title: "Save Content", buttons: BUTTONS, button: "Save Selected", via: "action" });
    const line = store.get(s.id)!.transcript.find((t) => t.kind === "dialog");
    expect(line?.kind === "dialog" && line.dialog.outcome).toMatchObject({ kind: "pressed", button: "Save Selected", by: "agent" });
  });

  it("holds an answer that discards work for the countdown, then presses it", async () => {
    const { host, broker, calls, emit, s } = setup();
    openAuto(emit);
    let done = false;
    const press = broker.wrap(host, s.id).callAction("editor", "respond_to_dialog", { buttonLabel: "Don't Save" }).then((r) => ((done = true), r));
    expect(broker.state().dialogs[0].held).toMatchObject({ button: "Don't Save" });
    await vi.advanceTimersByTimeAsync(9_999);
    expect(done).toBe(false);
    expect(calls.some((c) => c.action === "respond_to_dialog")).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await press;
    expect(calls.at(-1)).toMatchObject({ action: "respond_to_dialog", args: { buttonLabel: "Don't Save" } });
  });

  it("presses the user's override instead, and tells the agent", async () => {
    const { host, broker, calls, emit, s } = setup();
    openAuto(emit);
    const press = broker.wrap(host, s.id).callAction("editor", "respond_to_dialog", { buttonIndex: 1 });
    expect(broker.state().dialogs[0].held).toMatchObject({ button: "Don't Save" });
    expect(await broker.answer(broker.state().dialogs[0].id, { answer: "press", button: "Cancel" })).toBeNull();
    const r = await press;
    expect(calls.at(-1)).toMatchObject({ action: "respond_to_dialog", args: { buttonLabel: "Cancel" } });
    expect(r.content[0].text).toMatch(/overrode your choice: "Cancel" was pressed instead of "Don't Save"/);
  });

  it("shows the countdown on a dialog the user handed to the agent", async () => {
    const { host, broker, calls, s } = setup();
    void broker.prompt(s.id, "editor", "stop_editor", request());
    vi.advanceTimersByTime(1000);
    await broker.answer(broker.state().dialogs[0].id, { answer: "delegate" });
    // Still on the card: the agent is deciding now.
    expect(broker.state().dialogs[0]).toMatchObject({ outcome: { kind: "delegated", by: "you" }, asking: null });
    const press = broker.wrap(host, s.id).callAction("editor", "respond_to_dialog", { buttonLabel: "Don't Save" });
    expect(broker.state().dialogs[0]).toMatchObject({ held: { button: "Don't Save" }, outcome: null });
    await vi.advanceTimersByTimeAsync(10_000);
    await press;
    expect(calls.at(-1)).toMatchObject({ args: { buttonLabel: "Don't Save" } });
  });

  it("presses the held answer at once on Press now", async () => {
    const { host, broker, calls, emit, s } = setup();
    openAuto(emit);
    const press = broker.wrap(host, s.id).callAction("editor", "respond_to_dialog", { buttonLabel: "Don't Save" });
    await broker.answer(broker.state().dialogs[0].id, { answer: "release" });
    await press;
    expect(calls.at(-1)).toMatchObject({ args: { buttonLabel: "Don't Save" } });
  });

  it("presses nothing when the dialog closes during the countdown", async () => {
    const { host, broker, calls, emit, s } = setup();
    openAuto(emit);
    const press = broker.wrap(host, s.id).callAction("editor", "respond_to_dialog", { buttonLabel: "Don't Save" });
    emit("dialog.closed", { editor: "Scratch", title: "Save Content", buttons: BUTTONS });
    const r = await press;
    expect(r.isError).toBe(true);
    expect(calls.some((c) => c.action === "respond_to_dialog")).toBe(false);
  });

  it("holds a destructive press before it reaches the editor", async () => {
    const { host, broker, calls, s } = setup();
    const press = broker.wrap(host, s.id).callAction("editor", "respond_to_dialog", { buttonLabel: "Delete" });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(calls).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(5_000);
    await press;
    expect(calls).toHaveLength(1);
  });
});

describe("dialogs Studio was not asked about", () => {
  it("shows one another client's call met, without a session", () => {
    const { broker, emit } = setup();
    emit("dialog.opened", { editor: "Scratch", title: "Message", message: "Hi", buttons: ["OK"], mode: "defer" });
    expect(broker.state().dialogs[0]).toMatchObject({ title: "Message", sessionId: null, mode: "defer", asking: null });
  });

  it("puts one an editor_restart met on that session's card, with a line in its transcript", async () => {
    const { broker, emit, host, store, s } = setup();
    s.transcript.push({ kind: "tool", call: { id: "tu2", name: "editor_restart", input: { operation: "rebuild", reason: "header change" }, outcome: "pending", startedAt: "now" } });
    store.save(s);
    let finish!: () => void;
    host.editorOperation = () => new Promise((resolve) => { finish = () => resolve({}); });
    const op = broker.wrap(host, s.id).editorOperation("rebuild");
    emit("dialog.opened", { editor: "Scratch", title: "Save Content", message: "Save these?", buttons: BUTTONS, mode: "auto" });
    expect(broker.state().dialogs[0]).toMatchObject({ title: "Save Content", sessionId: s.id, toolUseId: "tu2", call: "editor_restart.rebuild" });
    expect(store.get(s.id)!.transcript.at(-1)).toMatchObject({ kind: "dialog", dialog: { title: "Save Content" } });
    finish();
    await op;
  });

  it("will not answer one that nobody put to Studio, outside auto", async () => {
    const { broker, emit } = setup();
    emit("dialog.opened", { editor: "Scratch", title: "Message", message: "Hi", buttons: ["OK"], mode: "defer" });
    expect(await broker.answer(broker.state().dialogs[0].id, { answer: "press", button: "OK" })).toMatch(/in the editor/);
  });
});

describe("a dialog's body as structure (ue-mcp #1891)", () => {
  const BLOCKS = [
    { type: "paragraph" as const, text: "Select Content to Save" },
    { type: "table" as const, columns: ["Asset", "File", "Type"], rows: [["L_FightArena", "/Game/Maps/Test/L_FightArena", "/Script/Engine.World"]], checked: [true], items: [1] },
  ];

  it("keeps the blocks a prompt carries", () => {
    const { host, broker, s } = setup();
    let prompt: CallOptions["dialogPrompt"];
    broker.wrap({ ...host, callAction: (_c, _a, _args, opts) => ((prompt = opts?.dialogPrompt), new Promise(() => {})) }, s.id).callAction("editor", "stop_editor", {});
    void prompt!(request({ blocks: BLOCKS }));
    expect(broker.state().dialogs[0].blocks).toEqual(BLOCKS);
  });

  it("takes the blocks from dialog.updated, for a dialog first reported without them", () => {
    const { broker, emit, published } = setup();
    emit("dialog.opened", { editor: "Scratch", title: "Save Content", message: "flat", buttons: BUTTONS, mode: "auto" });
    expect(broker.state().dialogs[0].blocks).toBeUndefined();
    emit("dialog.updated", { editor: "Scratch", title: "Save Content", message: "flat", buttons: BUTTONS, blocks: BLOCKS });
    const [d] = broker.state().dialogs;
    expect(d.blocks).toEqual(BLOCKS);
    // Still the one dialog, with no new step, and the UI told.
    expect(broker.state().dialogs).toHaveLength(1);
    expect(d.steps).toHaveLength(1);
    expect(published.at(-1)?.type).toBe("dialog.changed");
  });

  it("ignores dialog.updated for a dialog it never saw open", () => {
    const { broker, emit } = setup();
    emit("dialog.updated", { editor: "Scratch", title: "Save Content", message: "flat", buttons: BUTTONS, blocks: BLOCKS });
    expect(broker.state().dialogs).toHaveLength(0);
  });
});

describe("answers and buttons", () => {
  it("knows which answers discard work", () => {
    for (const b of ["Don't Save", "Don\u2019t Save", "Dont Save", "Delete", "Force Delete", "Discard", "Revert", "Discard Changes"]) expect(isDestructiveAnswer(b)).toBe(true);
    for (const b of ["Save Selected", "Cancel", "Keep", "Save All", "OK"]) expect(isDestructiveAnswer(b)).toBe(false);
  });

  it("picks Cancel, else Keep, as the safe default, and never a guess", () => {
    expect(safeButton(BUTTONS)).toBe("Cancel");
    expect(safeButton(["Keep Current", "Revert"])).toBe("Keep Current");
    expect(safeButton(["OK"])).toBe("OK");
    expect(safeButton(["Yes", "No"])).toBeNull();
  });

  it("reads a route body as an answer", () => {
    expect(dialogAnswerOf({ answer: "press", button: "Cancel" })).toEqual({ answer: "press", button: "Cancel" });
    expect(dialogAnswerOf({ answer: "press", button: "Save", items: [{ index: 0, checked: false, x: 1 }] })).toEqual({ answer: "press", button: "Save", items: [{ index: 0, checked: false }] });
    expect(dialogAnswerOf({ answer: "delegate" })).toEqual({ answer: "delegate" });
    expect(dialogAnswerOf({ answer: "press" })).toBeNull();
    expect(dialogAnswerOf({ answer: "press", button: "x", items: [{ index: "0" }] })).toBeNull();
  });
});

describe("every transition is recorded, in order", () => {
  const texts = (broker: DialogBroker) => broker.state().dialogs[0]?.steps.map((x) => x.text);

  it("asked, then handed to the agent when nobody answered, then the agent's choice and the press", async () => {
    const { host, broker, s, emit, store } = setup();
    emit("dialog.opened", { editor: "Scratch", title: "Save Content", message: "Save these?", buttons: BUTTONS, mode: "interactive" });
    void broker.prompt(s.id, "editor", "stop_editor", request());
    expect(texts(broker)).toEqual(["Opened", "Asked you"]);
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    // The handoff is shown, not skipped: the dialog stays open with the agent deciding.
    expect(broker.state().dialogs[0].outcome).toMatchObject({ kind: "delegated", by: "policy" });
    expect(texts(broker)?.at(-1)).toBe("Handed to agent (timeout)");
    const press = broker.wrap(host, s.id).callAction("editor", "respond_to_dialog", { buttonLabel: "Don't Save" });
    expect(texts(broker)?.at(-1)).toBe("Decision: Don't Save (agent)");
    await vi.advanceTimersByTimeAsync(10_000);
    await press;
    emit("dialog.answered", { editor: "Scratch", title: "Save Content", buttons: BUTTONS, button: "Don't Save", via: "action" });
    const line = store.get(s.id)!.transcript.find((t) => t.kind === "dialog");
    expect(line?.kind === "dialog" && line.dialog.steps.map((x) => x.text)).toEqual([
      "Opened",
      "Asked you",
      "Handed to agent (timeout)",
      "Decision: Don't Save (agent)",
      "Pressed: Don't Save (agent)",
    ]);
    expect(broker.state().dialogs).toEqual([]);
  });

  it("says the safe default was pressed when the deadline passed", async () => {
    policy = { kind: "safe", minutes: 2 };
    const { broker, s, store } = setup();
    void broker.prompt(s.id, "editor", "stop_editor", request());
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    const line = store.get(s.id)!.transcript.find((t) => t.kind === "dialog");
    expect(line?.kind === "dialog" && line.dialog.steps.map((x) => x.text)).toEqual([
      "Asked you",
      "Pressed: Cancel (timeout)",
    ]);
  });

  it("records an auto dialog opening, then what the agent chose", async () => {
    const { host, broker, s, emit } = setup();
    const call = broker.wrap(host, s.id).callAction("editor", "stop_editor", {});
    emit("dialog.opened", { editor: "Scratch", title: "Save Content", message: "Save these?", buttons: BUTTONS, mode: "auto" });
    expect(texts(broker)).toEqual(["Opened"]);
    await call;
    await broker.wrap(host, s.id).callAction("editor", "respond_to_dialog", { buttonLabel: "Cancel" });
    expect(texts(broker)?.at(-1)).toBe("Decision: Cancel (agent)");
  });

  it("records the user's override of a held press", async () => {
    const { host, broker, s, emit } = setup();
    emit("dialog.opened", { editor: "Scratch", title: "Save Content", message: "Save these?", buttons: BUTTONS, mode: "auto" });
    const press = broker.wrap(host, s.id).callAction("editor", "respond_to_dialog", { buttonLabel: "Don't Save" });
    await broker.answer(broker.state().dialogs[0].id, { answer: "press", button: "Cancel" });
    await press;
    expect(texts(broker)?.slice(-2)).toEqual([
      "Decision: Don't Save (agent)",
      "Override: Cancel (you)",
    ]);
  });

  it("lets the user answer a dialog the agent is deciding", async () => {
    const { broker, s, calls } = setup();
    void broker.prompt(s.id, "editor", "stop_editor", request());
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    expect(await broker.answer(broker.state().dialogs[0].id, { answer: "press", button: "Cancel" })).toBeNull();
    expect(calls.at(-1)).toMatchObject({ action: "respond_to_dialog", args: { buttonLabel: "Cancel" } });
  });
});

describe("a native Windows dialog of the editor (ue-mcp dialogs.native)", () => {
  const NATIVE = {
    hwnd: "4242",
    pid: 77,
    kind: "gpu-crash",
    summary: "The editor's GPU device was lost (the GPU crashed or the D3D device was removed). Unreal cannot recover from this: the editor exits when OK is pressed, and it has to be started again.",
    details: ["LogD3D12RHI: Error: GPU crash detected: DXGI_ERROR_DEVICE_REMOVED"],
  };
  const GPU = { editor: "Scratch", title: "Error", message: "GPU Crashed or D3D Device Removed.", buttons: ["OK"] };

  function withNative() {
    const d = setup();
    const presses: Array<{ hwnd: string; button: string; pid?: number }> = [];
    let result: { pressed: boolean; closed: boolean; button?: string; error?: string } = { pressed: true, closed: true, button: "OK" };
    (d.host as unknown as { nativeDialogs: unknown }).nativeDialogs = {
      press: async (hwnd: string, button: string, opts?: { pid?: number }) => {
        presses.push({ hwnd, button, pid: opts?.pid });
        return result;
      },
    };
    return { ...d, presses, setResult: (r: typeof result) => (result = r) };
  }

  it("keeps what ue-mcp says it is, and records only that it opened", () => {
    const { broker, emit } = withNative();
    emit("dialog.opened", { ...GPU, mode: "defer", native: NATIVE });
    const view = broker.state().dialogs[0];
    expect(view.native).toEqual(NATIVE);
    expect(view.sessionId).toBeNull();
    // The summary is on the card already, and who answers is the status line's to say.
    expect(view.steps[0].text).toBe("Opened");
  });

  it("presses the user's button on that window by handle, in defer, where a Slate dialog is answered in the editor", async () => {
    const { broker, emit, presses, calls } = withNative();
    emit("dialog.opened", { ...GPU, mode: "defer", native: NATIVE });
    expect(await broker.answer(broker.state().dialogs[0].id, { answer: "press", button: "OK" })).toBeNull();
    expect(presses).toEqual([{ hwnd: "4242", button: "OK", pid: 77 }]);
    expect(calls).toHaveLength(0);
    // The daemon reports the press it made for the user, then the close.
    emit("dialog.answered", { ...GPU, button: "OK", via: "person", native: NATIVE });
    emit("dialog.closed", { ...GPU, native: NATIVE });
    expect(broker.state().dialogs).toHaveLength(0);
  });

  it("credits the user with a press the daemon reports as a person's", () => {
    const { host, broker, emit, store, s, setNext } = withNative();
    // A Studio call is waiting on the editor when the box goes up, so the dialog is that session's.
    setNext(() => new Promise(() => {}));
    void broker.wrap(host, s.id).callAction("level", "get_outliner", {});
    emit("dialog.opened", { ...GPU, mode: "auto", native: NATIVE });
    emit("dialog.answered", { ...GPU, button: "OK", via: "person", native: NATIVE });
    const line = store.get(s.id)!.transcript.find((t) => t.kind === "dialog");
    expect(line?.kind === "dialog" && line.dialog.outcome).toMatchObject({ kind: "pressed", button: "OK", by: "you" });
    expect(line?.kind === "dialog" && line.dialog.native?.kind).toBe("gpu-crash");
  });

  it("returns ue-mcp's reason when the press did not land", async () => {
    const { broker, emit, setResult } = withNative();
    emit("dialog.opened", { ...GPU, mode: "defer", native: NATIVE });
    setResult({ pressed: false, closed: false, error: "That dialog is no longer open." });
    expect(await broker.answer(broker.state().dialogs[0].id, { answer: "press", button: "OK" })).toBe("That dialog is no longer open.");
  });

  it("puts a prompt's answer through the prompt, which ue-mcp presses on the window", async () => {
    const { broker, s, presses } = withNative();
    const asked = broker.prompt(s.id, "level", "get_outliner", request({ title: "Error", message: "GPU Crashed", buttons: ["OK"], native: NATIVE as never, minHumanMs: 0 }));
    expect(broker.state().dialogs[0].native?.kind).toBe("gpu-crash");
    expect(await broker.answer(broker.state().dialogs[0].id, { answer: "press", button: "OK" })).toBeNull();
    await expect(asked).resolves.toEqual({ action: "accept", content: { button: "OK" } });
    expect(presses).toHaveLength(0);
  });

  it("says to update ue-mcp when the daemon cannot press native dialogs", async () => {
    const { broker, emit } = setup();
    emit("dialog.opened", { ...GPU, mode: "defer", native: NATIVE });
    expect(await broker.answer(broker.state().dialogs[0].id, { answer: "press", button: "OK" })).toMatch(/Update ue-mcp/);
  });
});

describe("a dialog's form (ue-mcp 1.4.16-beta.17)", () => {
  const FORM = {
    tables: [{
      columns: ["Asset", "File", "Type"],
      rows: [
        { id: "L_Test | /Game/L_Test | World", cells: ["L_Test", "/Game/L_Test", "World"], checked: true, enabled: true },
        { id: "M_A | /Game/M_A | Material", cells: ["M_A", "/Game/M_A", "Material"], checked: true, enabled: true },
      ],
    }],
    checkboxes: [],
    textFields: [],
    combos: [],
  };
  const SAVE = { editor: "Scratch", title: "Save Content", message: "Save these?", buttons: BUTTONS };

  it("keeps the form a prompt carries, and answers it with content.set beside the button", async () => {
    const { broker, s } = setup();
    const answer = broker.prompt(s.id, "editor", "stop_editor", request({ form: FORM, minHumanMs: 0 }));
    const d = broker.state().dialogs[0];
    expect(d.form?.tables[0].rows).toHaveLength(2);
    const set = [{ row: "M_A | /Game/M_A | Material", checked: false }];
    expect(await broker.answer(d.id, { answer: "press", button: "Save Selected", set })).toBeNull();
    await expect(answer).resolves.toEqual({ action: "accept", content: { button: "Save Selected", set } });
  });

  it("takes the form from the events, and presses with set for the user in auto mode", async () => {
    const { broker, calls, emit } = setup();
    emit("dialog.opened", { ...SAVE, mode: "auto" });
    expect(broker.state().dialogs[0].form).toBeUndefined();
    emit("dialog.updated", { ...SAVE, form: FORM });
    const d = broker.state().dialogs[0];
    expect(d.form?.tables[0].columns).toEqual(["Asset", "File", "Type"]);
    const set = [{ row: "L_Test | /Game/L_Test | World", checked: false }];
    expect(await broker.answer(d.id, { answer: "press", button: "Save Selected", set })).toBeNull();
    expect(calls.at(-1)).toMatchObject({ action: "respond_to_dialog", args: { buttonLabel: "Save Selected", set } });
  });

  it("passes the agent's set through to ue-mcp and shows it on the card", async () => {
    const { host, broker, calls, emit, s } = setup();
    emit("dialog.opened", { ...SAVE, mode: "auto", form: FORM });
    const set = [{ row: "M_A | /Game/M_A | Material", checked: false }];
    await broker.wrap(host, s.id).callAction("editor", "respond_to_dialog", { buttonLabel: "Save Selected", set });
    expect(calls.at(-1)).toMatchObject({ action: "respond_to_dialog", args: { buttonLabel: "Save Selected", set } });
    expect(broker.state().dialogs[0].agentSet).toEqual(set);
  });

  it("shows the agent's set while its held answer counts down, and the user's override carries their own set", async () => {
    const { host, broker, calls, emit, s } = setup();
    emit("dialog.opened", { ...SAVE, mode: "auto", form: FORM });
    const agentSet = [{ row: "L_Test | /Game/L_Test | World", checked: false }];
    const press = broker.wrap(host, s.id).callAction("editor", "respond_to_dialog", { buttonLabel: "Don't Save", set: agentSet });
    const d = broker.state().dialogs[0];
    expect(d).toMatchObject({ held: { button: "Don't Save" }, agentSet });
    const mine = [{ row: "M_A | /Game/M_A | Material", checked: false }];
    expect(await broker.answer(d.id, { answer: "press", button: "Save Selected", set: mine })).toBeNull();
    await press;
    expect(calls.at(-1)).toMatchObject({ action: "respond_to_dialog", args: { buttonLabel: "Save Selected", set: mine } });
  });

  it("ignores a set on a dialog that reports no form, so an older bridge presses as before", async () => {
    const { broker, calls, emit } = setup();
    emit("dialog.opened", { ...SAVE, mode: "auto" });
    await broker.answer(broker.state().dialogs[0].id, { answer: "press", button: "Cancel", set: [{ row: "x", checked: true }] });
    expect(calls.at(-1)?.args).toEqual({ buttonLabel: "Cancel" });
  });

  it("reads set from a card's answer, and refuses one that is not a form set", () => {
    expect(dialogAnswerOf({ answer: "press", button: "Save", set: [{ row: "a", checked: false }, { combo: 0, option: "Yes" }] }))
      .toEqual({ answer: "press", button: "Save", set: [{ row: "a", checked: false }, { combo: 0, option: "Yes" }] });
    expect(dialogAnswerOf({ answer: "press", button: "Save", set: [{ row: 3, checked: false }] })).toBeNull();
    expect(dialogAnswerOf({ answer: "press", button: "Save", set: "row" })).toBeNull();
  });
});
