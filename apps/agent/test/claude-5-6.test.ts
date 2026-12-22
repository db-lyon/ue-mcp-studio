/**
 * Opus 5.6 and Sonnet 5.6: offered to every Claude sign-in and API key, run as
 * themselves, and sent requests in the format they accept, although the pinned
 * pi-ai's catalog does not list them.
 */
import { describe, expect, it } from "vitest";
import { contextWindowOf, requestCost } from "@ue-mcp-studio/shared";
import { modelFromDiscovery } from "studio-pi-claude-code/model-catalog";
import { claudeCodeProvider, modelFor } from "../src/durable/pi.js";
import { DEFAULT_MODELS, DEFAULT_PLAN_MODELS, ModelCatalogSource, modelName, pickRoute, type RouteContext } from "../src/models.js";
import { requestBody, type ModelRequest } from "../src/providers.js";
import { DEFAULT_MODEL } from "../src/settings.js";

const NEW = [
  { id: "claude-opus-5-6", name: "Opus 5.6", like: "claude-opus-5-5", cost: 4 + 20 + 0.2 },
  { id: "claude-sonnet-5-6", name: "Sonnet 5.6", like: "claude-sonnet-5-5", cost: 2 + 10 + 0.1 },
];
const signedIn = { claude: true, chatgpt: false, studio: false };
const coverage = { planModels: DEFAULT_PLAN_MODELS };

describe.each(NEW)("$name", ({ id, name, like, cost }) => {
  it("is in the picker for a Claude sign-in with no API key", async () => {
    const c = await new ModelCatalogSource(() => null).catalog(signedIn, coverage);
    const m = c.providers.find((p) => p.id === "anthropic")!.models.find((x) => x.id === id);
    expect(m).toMatchObject({ id, name });
    expect(m!.signIns).toEqual(["claude"]);
    expect(modelName(id)).toBe(name);
  });

  it("runs on the Claude sign-in, or on an API key", () => {
    const ctx: RouteContext = { signedIn, coverage, hasKey: () => false, hasEndpoint: () => false, order: "signins-first" };
    expect(pickRoute("anthropic", id, ctx)).toBe("claude");
    expect(pickRoute("anthropic", id, { ...ctx, signedIn: { ...signedIn, claude: false }, hasKey: () => true })).toBe("key");
  });

  it("is sized and priced as published", () => {
    expect(contextWindowOf(id)).toEqual({ tokens: 1_000_000, known: true });
    expect(requestCost(id, { input: 1_000_000, output: 1_000_000, cacheRead: 1_000_000 })).toBeCloseTo(cost, 6);
  });

  it("gets the refusal fallback on Studio's own loop", () => {
    const req = { sessionId: "s", model: id, system: [], tools: [], messages: [{ role: "user", content: "hi" }] } as unknown as ModelRequest;
    expect(requestBody(req)).toMatchObject({ model: id, fallbacks: "default" });
  });

  it("has its sibling's limits and request format on the durable runtime, under its own id", () => {
    const spec = (model: string) => ({ route: "key:anthropic", provider: "anthropic", api: "anthropic-messages", model, auth: "apiKey" }) as never;
    const own = modelFor(spec(id));
    expect(own).toMatchObject({ id, contextWindow: 1_000_000, compat: { forceAdaptiveThinking: true, supportsTemperature: false } });
    expect({ ...own, id: "", name: "" }).toEqual({ ...modelFor(spec(like)), id: "", name: "" });
  });

  it("has its 1M window on the Claude sign-in", async () => {
    const p = claudeCodeProvider() as ReturnType<typeof claudeCodeProvider> & { refreshModels(o: unknown): Promise<void> };
    const found = modelFromDiscovery({ value: id, resolvedModel: id, displayName: name, description: "For complex work", supportsEffort: true, supportsAdaptiveThinking: true });
    expect(found.contextWindow).toBe(200_000);
    // What a refresh does with the models Claude Code reports.
    await p.refreshModels({ allowNetwork: false, signal: new AbortController().signal, stored: { models: [found], checkedAt: 0 }, publish: async (o: { update: () => void }) => (o.update(), true) });
    expect(p.getModels().find((m) => m.id === id)).toMatchObject({ id, contextWindow: 1_000_000 });
    expect(p.getModels().find((m) => m.id === "claude-opus-5-5")).toMatchObject({ name: "Claude Opus 5.5", contextWindow: 1_000_000 });
  });
});

describe("what stays as it was", () => {
  it("keeps the earlier models, the default and the plan's models", () => {
    expect(DEFAULT_MODELS.anthropic.map((m) => m.id)).toEqual(expect.arrayContaining(["claude-opus-5-5", "claude-sonnet-5-5", "claude-fable-5-1", "claude-haiku-5-5"]));
    expect(DEFAULT_MODEL).toBe("claude-opus-5-5");
    expect(DEFAULT_PLAN_MODELS).toEqual(["claude-opus-5-5", "claude-sonnet-5-5", "claude-fable-5-1"]);
  });
});
