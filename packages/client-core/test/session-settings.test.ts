/**
 * The composer's picker shows the open session's own model (#553): the
 * Settings default while it has none, its own model with the route the
 * catalog gives it once it does, and no route before the catalog is read.
 */
import { describe, expect, it } from "vitest";
import type { ModelCatalog, StudioSettings } from "@ue-mcp-studio/shared";
import { sessionSettings } from "../src/index.js";

const settings = { provider: "anthropic", model: "claude-opus-5-5", route: "claude", effort: "high" } as unknown as StudioSettings;
const catalog: ModelCatalog = {
  signedIn: { claude: true, chatgpt: false, studio: false },
  providers: [
    { id: "anthropic", name: "Anthropic", connected: false, source: "default", models: [{ id: "claude-opus-5-5", name: "Opus 5.5", signIns: ["claude"] }] },
    { id: "openai", name: "OpenAI", connected: true, source: "live", models: [{ id: "gpt-6", name: "GPT-6", signIns: ["chatgpt"] }] },
    { id: "google", name: "Google", connected: false, source: "default", models: [{ id: "gemini-4-pro", name: "Gemini 4 Pro", signIns: [] }] },
  ],
};

describe("sessionSettings", () => {
  it("is the Settings default for a session with no model of its own, or the same one", () => {
    expect(sessionSettings(settings, null, catalog)).toBe(settings);
    expect(sessionSettings(settings, undefined, null)).toBe(settings);
    expect(sessionSettings(settings, { provider: "anthropic", model: "claude-opus-5-5" }, catalog)).toBe(settings);
  });

  it("names the session's model and the route the catalog says runs it", () => {
    expect(sessionSettings(settings, { provider: "openai", model: "gpt-6" }, catalog)).toMatchObject({ provider: "openai", model: "gpt-6", route: "key", effort: "high" });
    // Nothing connected runs it.
    expect(sessionSettings(settings, { provider: "google", model: "gemini-4-pro" }, catalog).route).toBeNull();
  });

  it("claims no route for its model before the catalog is read", () => {
    expect(sessionSettings(settings, { provider: "openai", model: "gpt-6" }, null)).toMatchObject({ model: "gpt-6", route: null });
  });
});
