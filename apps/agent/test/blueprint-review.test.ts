import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import type { ActionResult, ExtensionHandler, ExtensionRequest } from "ue-mcp/daemon";
import { nodeLinkHref, parseNodeLink } from "@ue-mcp-studio/shared";
import { MAX_DIFF_CHARS, parseReviewRequest, registerBlueprintReviewRoutes, reviewMessage } from "../src/blueprint-review.js";
import { NO_MODEL, windowLocationFile } from "../src/quick.js";

const ok = (text: string): ActionResult => ({ content: [{ type: "text", text }] }) as ActionResult;
const fail = (text: string): ActionResult => ({ isError: true, content: [{ type: "text", text }] }) as ActionResult;

function setup(opts: { connected?: boolean; answer?: (category: string, method: string, args: Record<string, unknown>) => ActionResult } = {}) {
  const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), "studio-review-"));
  const table = new Map<string, ExtensionHandler>();
  const calls: Array<{ category: string; method: string; args: Record<string, unknown> }> = [];
  const created: string[] = [];
  const sent: Array<{ id: string; text: string }> = [];
  const events: Array<{ type: string; data: unknown }> = [];
  registerBlueprintReviewRoutes(
    {
      projectDir,
      route: (method, p, handler) => void table.set(`${method} ${p}`, handler),
      events: { publish: (type: string, data: unknown) => void events.push({ type, data }) } as never,
      log: { info: () => {}, warn: () => {}, error: () => {} } as never,
      callAction: (async (category: string, method: string, args: Record<string, unknown>) => {
        calls.push({ category, method, args });
        return (opts.answer ?? (() => ok('{"changeCount":1}')))(category, method, args);
      }) as never,
    },
    {
      connected: () => opts.connected ?? true,
      create: (title) => (created.push(title), { id: `s${created.length}` }),
      send: async (id, text) => void sent.push({ id, text }),
    },
  );
  const post = async (route: string, body: unknown) => (await table.get(`POST ${route}`)!({ method: "POST", path: route, params: {}, query: {}, headers: {}, body } as ExtensionRequest))!;
  return { projectDir, calls, created, sent, events, post };
}

describe("node links (#24)", () => {
  it("round-trip an asset path and node GUID, and refuse anything else", () => {
    const href = nodeLinkHref("/Game/Doors/BP_Door.BP_Door", "8F2C1A0B4D");
    expect(href).toBe("ue-node:/Game/Doors/BP_Door.BP_Door#8F2C1A0B4D");
    expect(parseNodeLink(href)).toEqual({ path: "/Game/Doors/BP_Door.BP_Door", node: "8F2C1A0B4D" });
    expect(parseNodeLink("ue-node:/Game/Doors/BP_Door.BP_Door")).toBeNull();
    expect(parseNodeLink("ue-node:Doors/BP_Door#1")).toBeNull();
    expect(parseNodeLink("ue-node:/Game/A.A#<script>")).toBeNull();
    expect(parseNodeLink("https://example.com/#x")).toBeNull();
  });
});

describe("POST /review/blueprint", () => {
  it("diffs the two Blueprints the diff window shows and starts a session that asks for linked findings", async () => {
    const t = setup();
    const r = await t.post("/review/blueprint", { assetPath: "/Temp/Game/BP_Door-1.BP_Door", otherPath: "/Game/BP_Door.BP_Door", label: "BP_Door - Blueprint Diff" });
    expect(r).toEqual({ status: 201, body: { sessionId: "s1" } });
    expect(t.calls).toEqual([{ category: "blueprint", method: "diff", args: { assetPath: "/Temp/Game/BP_Door-1.BP_Door", otherPath: "/Game/BP_Door.BP_Door" } }]);
    expect(t.created).toEqual(["Review BP_Door"]);
    const text = t.sent[0].text;
    expect(text).toContain("BP_Door - Blueprint Diff");
    expect(text).toMatch(/Logic errors, Performance, Naming, Unused nodes/);
    expect(text).toContain("ue-node:/Game/BP_Door.BP_Door#<nodeGuid>");
    expect(text).toContain('{"changeCount":1}');
    expect(t.events).toEqual([{ type: "session.focus", data: { sessionId: "s1" } }]);
    expect(fs.readFileSync(windowLocationFile(t.projectDir), "utf8").trim()).toBe("#/chat/s1");
  });

  it("reviews one Blueprint against the source control head when no other version is named", async () => {
    const t = setup();
    await t.post("/review/blueprint", { assetPath: "/Game/BP_Door.BP_Door" });
    expect(t.calls[0].args).toEqual({ assetPath: "/Game/BP_Door.BP_Door", against: "head" });
    expect(t.sent[0].text).toContain("against the source control head");
  });

  it("starts nothing when the diff fails or no model can run, and says why", async () => {
    const failing = setup({ answer: () => fail("Error: Blueprint not found: /Game/Nope") });
    expect(await failing.post("/review/blueprint", { assetPath: "/Game/Nope" })).toEqual({ status: 409, body: { error: "The Blueprint diff did not run: Blueprint not found: /Game/Nope" } });
    expect(failing.created).toEqual([]);
    const offline = setup({ connected: false });
    expect(await offline.post("/review/blueprint", { assetPath: "/Game/BP_Door.BP_Door" })).toEqual({ status: 409, body: { error: NO_MODEL } });
    expect(offline.calls).toEqual([]);
  });

  it("refuses a body without an asset path, or with both an other version and against", () => {
    expect(parseReviewRequest({})).toMatch(/assetPath/);
    expect(parseReviewRequest({ assetPath: "/Game/A.A", otherPath: "/Game/B.B", against: "head" })).toMatch(/not both/);
  });

  it("cuts a very long diff and says how to read the rest", () => {
    const msg = reviewMessage({ assetPath: "/Game/A.A", against: "head" }, "x".repeat(MAX_DIFF_CHARS + 10));
    expect(msg).toContain("run blueprint diff again for the rest");
    expect(msg.length).toBeLessThan(MAX_DIFF_CHARS + 2000);
  });
});

describe("POST /blueprint/focus", () => {
  it("opens the Blueprint editor on the node, and passes the editor's refusal on", async () => {
    const t = setup();
    expect(await t.post("/blueprint/focus", { assetPath: "/Game/BP_Door.BP_Door", nodeId: "8F2C" })).toEqual({ body: { focused: true } });
    expect(t.calls).toEqual([{ category: "blueprint", method: "focus_node", args: { assetPath: "/Game/BP_Door.BP_Door", nodeId: "8F2C" } }]);
    const refused = setup({ answer: () => fail("Error: Node '8F2C' not found") });
    expect(await refused.post("/blueprint/focus", { assetPath: "/Game/BP_Door.BP_Door", nodeId: "8F2C" })).toEqual({ status: 409, body: { error: "Node '8F2C' not found" } });
    expect((await t.post("/blueprint/focus", { assetPath: "/Game/BP_Door.BP_Door" })).status).toBe(400);
  });
});
