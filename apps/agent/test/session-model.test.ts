/**
 * Each session keeps its own model (#553): the runner asks every model, route
 * and provider question for the session it runs, and a session takes the
 * Settings default as its own when its first turn starts.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { ActionResult, EditorStatus } from "ue-mcp/daemon";
import type { SessionModel } from "@ue-mcp-studio/shared";
import { AgentRunner } from "../src/runner.js";
import { SessionStore, type StoredSession } from "../src/sessions.js";
import type { ModelProvider, ModelRequest, ModelTurn } from "../src/providers.js";
import type { AgentHost } from "../src/tools.js";
import { parseSessionModel, pinSessionModel, sessionModelOf, workerModelOf } from "../src/session-model.js";

const host = (projectDir: string, dataDir: string): AgentHost =>
  ({
    projectDir,
    dataDir,
    log: { info() {}, warn() {} },
    events: { publish() {}, subscribe: () => () => {} },
    callAction: async (): Promise<ActionResult> => ({ isError: false, content: [{ type: "text", text: "{}" }] }),
    editors: (): EditorStatus[] => [{ name: "P", connected: true, port: 1, pid: 1, lastDisconnect: null }],
    editorOperation: async (op: string) => ({ op, steps: [] }),
    setBusy() {},
  }) as unknown as AgentHost;

/** One provider per vendor, each recording the models it was asked to run. */
class Recording implements ModelProvider {
  models: string[] = [];
  async run(req: ModelRequest): Promise<ModelTurn> {
    this.models.push(req.model);
    return { content: [{ type: "text", text: "ok", citations: null } as never], stopReason: "end_turn" };
  }
}

let root: string;
let store: SessionStore;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "studio-session-model-"));
  fs.mkdirSync(path.join(root, "project"), { recursive: true });
  store = new SessionStore(path.join(root, "data"));
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe("a session's own model", () => {
  it("runs each session on its own model and provider, whatever the default is", async () => {
    let fallback: SessionModel = { provider: "anthropic", model: "claude-opus-5-5" };
    const vendors = { anthropic: new Recording(), openai: new Recording(), google: new Recording() } as Record<string, Recording>;
    const choice = (s: StoredSession) => sessionModelOf(s, () => fallback);
    const runner = new AgentRunner({
      host: host(path.join(root, "project"), path.join(root, "data")),
      store,
      provider: (s) => vendors[choice(s).provider],
      model: (s) => choice(s).model,
      route: (s) => `${choice(s).provider} key`,
      pinModel: (s) => void pinSessionModel(s, () => fallback),
      native: () => null,
    });
    const a = store.create();
    const b = store.create();
    b.choice = { provider: "openai", model: "gpt-6" };
    store.save(b);

    await runner.send(a.id, "hi");
    await runner.send(b.id, "hi");
    expect(vendors.anthropic.models).toEqual(["claude-opus-5-5"]);
    expect(vendors.openai.models).toEqual(["gpt-6"]);
    // The first turn made the default session a's own.
    expect(store.get(a.id)!.choice).toEqual({ provider: "anthropic", model: "claude-opus-5-5" });
    expect(store.get(b.id)!.route).toBe("openai key");

    // A new default reaches only a session that has no model yet.
    fallback = { provider: "google", model: "gemini-4-pro" };
    const c = store.create();
    await runner.send(a.id, "again");
    await runner.send(c.id, "hi");
    expect(vendors.anthropic.models).toEqual(["claude-opus-5-5", "claude-opus-5-5"]);
    expect(vendors.google.models).toEqual(["gemini-4-pro"]);
    expect(SessionStore.detail(store.get(c.id)!).choice).toEqual({ provider: "google", model: "gemini-4-pro" });
  });

  it("reads PUT /sessions/:id/model's body: a model, or null for the default", () => {
    expect(parseSessionModel({ provider: "openai", model: " gpt-6 " })).toEqual({ ok: true, choice: { provider: "openai", model: "gpt-6" } });
    expect(parseSessionModel({ provider: "endpoint:local", model: "qwen" })).toEqual({ ok: true, choice: { provider: "endpoint:local", model: "qwen" } });
    expect(parseSessionModel(null)).toEqual({ ok: true, choice: null });
    expect(parseSessionModel({ provider: null })).toEqual({ ok: true, choice: null });
    expect(parseSessionModel({ provider: "nobody", model: "x" }).ok).toBe(false);
    expect(parseSessionModel({ provider: "openai", model: "" }).ok).toBe(false);
    expect(parseSessionModel(undefined).ok).toBe(false);
  });

  it("runs subagents on the worker model only when it is of the session's vendor", () => {
    expect(workerModelOf({ provider: "anthropic", model: "claude-opus-5-5" }, { provider: "anthropic", model: "claude-haiku-5-5" })).toBe("claude-haiku-5-5");
    expect(workerModelOf({ provider: "openai", model: "gpt-6" }, { provider: "anthropic", model: "claude-haiku-5-5" })).toBe("gpt-6");
    expect(workerModelOf({ provider: "openai", model: "gpt-6" }, null)).toBe("gpt-6");
  });
});
