/** The Claude models a sign-in is offered come from the Claude runtime, and a turn runs the one picked or none. */
import { describe, expect, it, vi } from "vitest";
import { claudeName, claudePickerModels, sameClaudeModel } from "../src/claude-ids.js";
import { ClaudeModels } from "../src/claude-models.js";
import { modelFor } from "../src/durable/pi.js";
import { DEFAULT_PLAN_MODELS, ModelCatalogSource, fullModelName, modelName } from "../src/models.js";

const row = (value: string, resolvedModel = value) => ({ value, resolvedModel, displayName: value });
/** What supportedModels() answers on Agent SDK 0.3.354. */
const RUNTIME = [
  row("default", "claude-opus-5-6"), row("opus", "claude-opus-5-6"), row("fable", "claude-fable-5-2"), row("sonnet", "claude-sonnet-5-6"), row("haiku", "claude-haiku-5-5"),
  row("claude-opus-5-5"), row("claude-sonnet-5-5"), row("claude-fable-5-1"), row("claude-haiku-4-5-20251001"), row("claude-sonnet-5"), row("claude-opus-5"), row("claude-opus-4-8"),
];
const PICKER = [
  { id: "claude-opus-5-6", name: "Opus 5.6" }, { id: "claude-opus-5-5", name: "Opus 5.5" },
  { id: "claude-fable-5-2", name: "Fable 5.2" }, { id: "claude-fable-5-1", name: "Fable 5.1" },
  { id: "claude-sonnet-5-6", name: "Sonnet 5.6" }, { id: "claude-sonnet-5-5", name: "Sonnet 5.5" },
  { id: "claude-haiku-5-5", name: "Haiku 5.5" }, { id: "claude-haiku-4-5-20251001", name: "Haiku 4.5" },
];

describe("the picker's models", () => {
  it("are each family's two newest, once each, by full id", () => {
    expect(claudePickerModels(RUNTIME)).toEqual(PICKER);
  });

  it("include a model Studio has never heard of, with its name", () => {
    const models = claudePickerModels([row("default", "claude-opus-6[1m]"), ...RUNTIME]);
    expect(models.slice(0, 2)).toEqual([{ id: "claude-opus-6", name: "Opus 6" }, { id: "claude-opus-5-6", name: "Opus 5.6" }]);
    expect(modelName("claude-opus-6")).toBe("Opus 6");
    expect(fullModelName("claude-opus-6")).toBe("Anthropic Opus 6");
    expect(claudeName("gpt-6-sol")).toBeNull();
  });

  it("replace the built-in list for a Claude sign-in, and add to a key's list", async () => {
    const signedIn = { claude: true, chatgpt: false, studio: false };
    const ids = async (key: string | null) => {
      const c = await new ModelCatalogSource((p) => (p === "anthropic" ? key : null)).catalog(signedIn, { planModels: DEFAULT_PLAN_MODELS, claudeModels: PICKER });
      const a = c.providers.find((p) => p.id === "anthropic")!;
      expect(a.source).toBe("live");
      return a.models.map((m) => m.id);
    };
    expect(await ids(null)).toEqual(PICKER.map((m) => m.id));
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ data: [{ id: "claude-opus-5-6", display_name: "Claude Opus 5.6" }] })));
    try {
      const keyed = await ids("sk-test");
      expect(keyed[0]).toBe("claude-opus-5-6");
      expect(new Set(keyed).size).toBe(PICKER.length);
      expect(keyed).toHaveLength(PICKER.length);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("reading the runtime", () => {
  it("asks once per account, and again for another", async () => {
    const ask = vi.fn(async () => RUNTIME);
    const m = new ClaudeModels(() => {}, ask, () => "claude.exe");
    await Promise.all([m.refresh("a"), m.refresh("a")]);
    await m.refresh("a");
    expect(ask).toHaveBeenCalledTimes(1);
    expect(m.list("a")).toEqual(PICKER);
    expect(m.list("b")).toBeNull();
    await m.refresh("b");
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it("leaves the built-in list standing when it fails, signed out, or before the runtime is here", async () => {
    const log = vi.fn();
    const failing = new ClaudeModels(log, async () => { throw new Error("no"); }, () => "claude.exe");
    await failing.refresh("a");
    expect(failing.list("a")).toBeNull();
    expect(log).toHaveBeenCalledOnce();
    const ask = vi.fn(async () => RUNTIME);
    await new ClaudeModels(log, ask, () => "claude.exe").refresh(null);
    await new ClaudeModels(log, ask, () => null).refresh("a");
    expect(ask).not.toHaveBeenCalled();
  });
});

describe("the model a turn runs", () => {
  it("is the one picked, whatever its context suffix or release date", () => {
    expect(sameClaudeModel("claude-opus-5-6", ["claude-opus-5", "claude-opus-5-6[1m]"])).toBe("claude-opus-5-6[1m]");
    expect(sameClaudeModel("claude-haiku-4-5", ["claude-haiku-4-5-20251001"])).toBe("claude-haiku-4-5-20251001");
  });

  it("is never another of its family (0.1.47 ran Opus 5 for Opus 5.6)", () => {
    expect(sameClaudeModel("claude-opus-5-6", ["claude-opus-5-5", "claude-opus-5"])).toBeNull();
    expect(sameClaudeModel("claude-opus-5", ["claude-opus-5-5"])).toBeNull();
  });

  it("takes its family's newest limits and request format when pi-ai does not list it", () => {
    const spec = (model: string) => ({ route: "key:anthropic", provider: "anthropic", api: "anthropic-messages", model, auth: "apiKey" }) as never;
    expect(modelFor(spec("claude-opus-6"))).toMatchObject({ id: "claude-opus-6", contextWindow: 1_000_000, compat: { forceAdaptiveThinking: true } });
    expect(modelFor(spec("claude-opus-3"))).toMatchObject({ contextWindow: 200_000 });
  });
});
