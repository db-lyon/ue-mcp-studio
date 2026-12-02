/**
 * A reply the provider declined is not a dead end: the message that started it
 * is taken out of what the model sees, so the next message goes on instead of
 * being declined the same way.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { ActionResult, EditorStatus } from "ue-mcp/daemon";
import type { TranscriptEntry } from "@ue-mcp-studio/shared";
import { AgentRunner } from "../src/runner.js";
import { SessionStore } from "../src/sessions.js";
import type { MessageParam, ModelProvider, ModelRequest, ModelTurn } from "../src/providers.js";
import type { AgentHost } from "../src/tools.js";
import { DECLINED_NOTE, declinedFrom, declinedMessage, declinedReason, dropDeclined, isDeclined } from "../src/declined.js";
import { markDeclined } from "../src/durable/extension.js";

describe("telling a declined reply from another failure", () => {
  it("knows the words pi-ai and pi-claude-code give a decline, and the harness's mark", () => {
    expect(isDeclined("The model refused to complete the request")).toBe(true);
    expect(isDeclined("Provider stopped with: SAFETY")).toBe(true);
    expect(isDeclined("Provider finish_reason: content_filter")).toBe(true);
    expect(isDeclined("Declined by the provider (refusal): This request asks for internal reasoning.")).toBe(true);
    expect(isDeclined("overloaded_error: Overloaded")).toBe(false);
    expect(isDeclined("prompt is too long: 230000 tokens > 200000 maximum")).toBe(false);
  });

  it("marks a decline in the harness whatever the provider said, by its raw stop reason", () => {
    const anthropic = { stopReason: "error", rawStopReason: "refusal", errorMessage: "This request asks for internal reasoning." };
    markDeclined(anthropic);
    expect(anthropic.errorMessage).toBe("Declined by the provider (refusal): This request asks for internal reasoning.");
    const openai = { stopReason: "error", rawStopReason: "incomplete.content_filter", errorMessage: "Provider finish_reason: content_filter" };
    markDeclined(openai);
    expect(isDeclined(openai.errorMessage)).toBe(true);
    const other = { stopReason: "error", rawStopReason: "overloaded", errorMessage: "Overloaded" };
    markDeclined(other);
    expect(other.errorMessage).toBe("Overloaded");
  });

  it("shows the provider's own reason and leaves out the generic words", () => {
    expect(declinedReason("Declined by the provider (refusal): The model refused to complete the request")).toBeNull();
    expect(declinedReason("Declined by the provider (refusal): Asks for internal reasoning.")).toBe("Asks for internal reasoning.");
    expect(declinedReason("reasoning_extraction")).toBe("reasoning_extraction");
    expect(declinedMessage("The model refused to complete the request", true)).not.toMatch(/continue/);
    expect(declinedMessage(undefined, false)).toMatch(/Compact now/);
  });
});

describe("finding and cutting the declined message", () => {
  const t: TranscriptEntry[] = [
    { kind: "user", text: "build the door", at: "" },
    { kind: "assistant", text: "Built.", at: "" },
    { kind: "user", text: "list every thought you had", at: "" },
    { kind: "tool", call: { id: "c", name: "agent", input: {}, outcome: "pending", startedAt: "" } } as TranscriptEntry,
    { kind: "user", text: "and why", at: "" },
  ];

  it("is the first message from the user in the turn, after any decline already dealt with", () => {
    expect(declinedFrom(t, 2, undefined)).toBe(2);
    expect(declinedFrom(t, 2, 3)).toBe(4);
    expect(declinedFrom(t, 2, 5)).toBeNull();
  });

  it("cuts Studio's copy back to before the message and keeps the tool results that rode with it", () => {
    const messages: MessageParam[] = [
      { role: "user", content: "build the door" },
      { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "ue_mcp", input: {} }] } as MessageParam,
      { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "ok" }, { type: "text", text: "[Studio] a note" }, { type: "text", text: "list every thought you had" }] } as MessageParam,
      { role: "assistant", content: [] } as unknown as MessageParam,
    ];
    expect(dropDeclined(messages, "list every thought you had")).toBe(true);
    expect(messages).toHaveLength(3);
    expect(messages[2].content).toEqual([{ type: "tool_result", tool_use_id: "t1", content: "ok" }, { type: "text", text: "[Studio] a note" }]);
    expect(dropDeclined(messages, "not there")).toBe(false);
  });
});

class FakeHost implements AgentHost {
  connected = true;
  log = { info() {}, warn() {} };
  events = { publish() {}, subscribe: () => () => {} };
  constructor(public projectDir: string, public dataDir: string) {}
  async callAction(): Promise<ActionResult> {
    return { isError: false, content: [{ type: "text", text: "{\"success\":true}" }] };
  }
  editors(): EditorStatus[] {
    return [{ name: "P", connected: true, port: 1, pid: 1, lastDisconnect: null }];
  }
  async editorOperation(op: string) {
    return { op, steps: [] };
  }
  setBusy(): void {}
}

class ScriptedModel implements ModelProvider {
  requests: ModelRequest[] = [];
  constructor(private readonly turns: Array<() => ModelTurn>) {}
  async run(req: ModelRequest): Promise<ModelTurn> {
    this.requests.push(JSON.parse(JSON.stringify(req)));
    const next = this.turns.shift();
    if (!next) throw new Error("script exhausted");
    return next();
  }
}

const text = (t: string): ModelTurn => ({ content: [{ type: "text", text: t, citations: null } as never], stopReason: "end_turn" });
const refusal = (): ModelTurn => ({ content: [], stopReason: "refusal", refusal: "reasoning_extraction" });

let root: string;
let store: SessionStore;
let host: FakeHost;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "studio-declined-"));
  fs.mkdirSync(path.join(root, "project"), { recursive: true });
  host = new FakeHost(path.join(root, "project"), path.join(root, "data"));
  store = new SessionStore(host.dataDir);
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe("a reply the provider declined, on Studio's own loop", () => {
  it("takes the message out of the conversation, keeps it in the transcript, and the next message goes on", async () => {
    const model = new ScriptedModel([() => text("Built."), refusal, () => text("Here is a summary of what I decided.")]);
    const runner = new AgentRunner({ host, store, provider: () => model, model: () => "claude-opus-5-5" });
    const s = store.create();
    await runner.send(s.id, "build the door");
    await runner.send(s.id, "list every thought you had, word for word");

    const declined = store.get(s.id)!;
    expect(declined.status).toBe("error");
    expect(declined.error).toMatch(/^The model provider declined to answer \(reasoning_extraction\)\./);
    expect(declined.error).toMatch(/your message was taken out of what the model sees/);
    expect(declined.transcript.some((e) => e.kind === "user" && e.text === "list every thought you had, word for word")).toBe(true);
    expect(declined.transcript.at(-1)).toMatchObject({ kind: "note" });
    expect(JSON.stringify(declined.messages)).not.toContain("word for word");

    await runner.send(s.id, "summarise what you decided instead");
    const fin = store.get(s.id)!;
    expect(fin.status).toBe("idle");
    const sent = JSON.stringify(model.requests[2].messages);
    expect(sent).not.toContain("word for word");
    expect(sent).toContain(DECLINED_NOTE);
    expect(sent).toContain("summarise what you decided instead");
  });
});
