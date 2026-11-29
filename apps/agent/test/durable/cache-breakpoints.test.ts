/**
 * The Messages API refuses a request with more than four cache_control
 * breakpoints. On the Claude sign-in, Claude Code marks its system blocks and
 * reminders, and pi-claude-code's relay rewrites the request and marks the
 * tools, the replayed environment and the newest message; on some
 * conversation shapes the two come to five. Studio caps the final body on
 * every Messages route.
 */
import { describe, expect, it } from "vitest";
import { rewriteInitialRequest } from "studio-pi-claude-code/claude-cli";
import { capCacheBreakpoints, capCacheBreakpointsInJson, countCacheBreakpoints } from "../../src/durable/cache-breakpoints.js";
import { capClaudeCodeRequests, withCacheCap } from "../../src/durable/pi.js";
import { requestBody, type ModelRequest } from "../../src/providers.js";

type Block = Record<string, unknown>;
type Wire = { role: string; content: unknown };
const marker = { type: "ephemeral", ttl: "1h" };
const text = (t: string, cc = false): Block => ({ type: "text", text: t, ...(cc ? { cache_control: marker } : {}) });

const framesFor = (messages: Wire[]) =>
  messages
    .filter((m) => m.role !== "system")
    .map((m) => ({ type: m.role as "user" | "assistant", message: { role: m.role as "user" | "assistant", content: structuredClone(m.content) as unknown[] } }));

/**
 * What Claude Code sends on a tool round: its billing, identity and prompt
 * blocks (the last two marked), the tools from Studio's extra body (the last
 * marked), the environment reminder after the first message, and a trailing
 * reminder whose first block it marked.
 */
function claudeCodeBody() {
  return {
    system: [text("billing"), text("identity", true), text("prompt", true)],
    tools: [{ name: "mcp__pi__bash", input_schema: { type: "object" }, cache_control: marker }],
    messages: [
      { role: "user", content: [text("run it")] },
      { role: "system", content: "environment" },
      { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "mcp__pi__bash", input: {} }] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "hi" }] },
      { role: "system", content: [text("date reminder", true), text("parallel tool nudge")] },
    ] as Wire[],
  };
}

/** The environment as the previous turn snapshotted it, still carrying the breakpoint Claude Code gave it then. */
const snapshot = [{ role: "system", content: [text("environment", true)] }];
/** A tool Studio added after the last answer, replayed as a trailing system message. */
const toolAdded = [{ beforeAssistant: null, content: [{ type: "tool_addition", tool: { type: "tool_reference", name: "mcp__pi__read" } }] }];

const rewrite = (body: ReturnType<typeof claudeCodeBody>, injections?: Parameters<typeof rewriteInitialRequest>[3]) =>
  rewriteInitialRequest(Buffer.from(JSON.stringify(body)), framesFor(body.messages), snapshot, injections);

describe("the Claude sign-in's request", () => {
  it("reaches five breakpoints when a tool is added after the last answer (the bug, in pi-claude-code's rewrite)", () => {
    const sent = JSON.parse(rewrite(claudeCodeBody(), toolAdded).toString("utf8"));
    // The prompt, the last tool, the snapshotted environment, Claude Code's trailing reminder and the tool change.
    expect(countCacheBreakpoints(sent)).toBe(5);
  });

  it("reaches five on a warm continuation, where Claude Code marks the newest user message (why Retry, on a fresh process, works)", () => {
    const body = {
      system: [text("billing"), text("identity", true), text("prompt", true)],
      tools: [{ name: "mcp__pi__bash", input_schema: { type: "object" }, cache_control: marker }],
      messages: [
        { role: "user", content: [text("one")] },
        { role: "system", content: "environment" },
        { role: "assistant", content: [text("a1")] },
        { role: "user", content: [text("two")] },
        { role: "assistant", content: [text("a2")] },
        { role: "user", content: [text("three", true)] },
      ] as Wire[],
    };
    const sent = rewrite(body, toolAdded);
    expect(countCacheBreakpoints(JSON.parse(sent.toString("utf8")))).toBe(5);
    expect(countCacheBreakpoints(JSON.parse(capCacheBreakpointsInJson(sent).toString("utf8")))).toBe(4);
  });

  it("goes out with four once Studio's cap follows the rewrite", () => {
    const body = claudeCodeBody();
    const sent = JSON.parse(capCacheBreakpointsInJson(rewrite(body, toolAdded)).toString("utf8"));
    expect(countCacheBreakpoints(sent)).toBe(4);
    // The newest message and the end of the prefix (tools, then system) keep theirs; the earliest one goes.
    expect((sent.messages.at(-1).content as Block[]).at(-1)?.cache_control).toEqual(marker);
    expect((sent.system as Block[]).at(-1)?.cache_control).toEqual(marker);
    expect(sent.tools[0].cache_control).toBeUndefined();
  });

  it("runs the cap after every turn's rewrite in pi-claude-code's relay", () => {
    class Relay {
      transform?: (body: Buffer) => Buffer;
      beginTurn(_onEvent?: unknown, transform?: (body: Buffer) => Buffer) {
        this.transform = transform;
      }
    }
    capClaudeCodeRequests(Relay as never);
    capClaudeCodeRequests(Relay as never);
    const relay = new Relay();
    relay.beginTurn(undefined, (b) => rewrite(JSON.parse(b.toString("utf8")), toolAdded));
    const sent = JSON.parse(relay.transform!(Buffer.from(JSON.stringify(claudeCodeBody()))).toString("utf8"));
    expect(countCacheBreakpoints(sent)).toBe(4);
  });
});

describe("capCacheBreakpoints", () => {
  it("leaves a body within the limit as it is", () => {
    const body = { system: [text("a", true)], messages: [{ role: "user", content: [text("hi", true)] }] };
    expect(capCacheBreakpoints(body)).toBe(body);
  });

  it("keeps the newest message's and the prefix's, then messages newest first, without changing the caller's body", () => {
    const body = {
      tools: [{ name: "a", cache_control: marker }],
      system: [text("s1", true), text("s2", true)],
      messages: [
        { role: "user", content: [text("m1", true)] },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "t", content: [text("m2", true)] }] },
        { role: "user", content: [text("m3", true)] },
      ],
    };
    const before = JSON.stringify(body);
    const out = capCacheBreakpoints(body);
    expect(JSON.stringify(body)).toBe(before);
    expect(countCacheBreakpoints(out)).toBe(4);
    expect(out.system[1]).toHaveProperty("cache_control");
    expect(out.messages[2]!.content[0]).toHaveProperty("cache_control");
    expect(out.messages[1]!.content[0]).toHaveProperty("content.0.cache_control");
    expect(out.messages[0]!.content[0]).toHaveProperty("cache_control");
    expect(out.tools[0]).not.toHaveProperty("cache_control");
    expect(out.system[0]).not.toHaveProperty("cache_control");
  });

  it("counts and keeps a request-level cache_control", () => {
    const body = { cache_control: { type: "ephemeral" }, system: [text("s", true)], messages: [1, 2, 3, 4].map((i) => ({ role: "user", content: [text(`m${i}`, true)] })) };
    const out = capCacheBreakpoints(body);
    expect(out.cache_control).toEqual({ type: "ephemeral" });
    expect(countCacheBreakpoints(out)).toBe(4);
  });

  it("passes a body that is not JSON through", () => {
    const raw = Buffer.from("not json");
    expect(capCacheBreakpointsInJson(raw)).toBe(raw);
  });
});

describe("the Messages routes", () => {
  const over = () => ({ system: [text("s1", true), text("s2", true)], tools: [{ name: "t", cache_control: marker }], messages: [{ role: "user", content: [text("a", true), text("b", true)] }] });
  const run = async (route: string, hook?: (p: unknown) => unknown) => {
    let sent: unknown;
    const api = { stream: async (_m: unknown, _c: unknown, o: { onPayload: (p: unknown, m: unknown) => Promise<unknown> }) => { sent = await o.onPayload(over(), {}); }, streamSimple: async () => undefined };
    const capped = withCacheCap(api as never, { route, api: "anthropic-messages" } as never);
    await capped.stream({}, {}, hook ? { onPayload: hook } : {});
    return sent;
  };

  it("caps the API key route at four, after the other hooks", async () => {
    const sent = await run("key:anthropic", (p) => ({ ...(p as object), extra: true }));
    expect(countCacheBreakpoints(sent)).toBe(4);
    expect(sent).toHaveProperty("extra", true);
  });

  it("caps the gateway route at three, leaving the gateway room for its own", async () => {
    expect(countCacheBreakpoints(await run("studio"))).toBe(3);
  });

  it("caps the turn host's bodies, one fewer for the gateway", () => {
    const req = { model: "claude-opus-5-5", system: [text("s1", true), text("s2", true)], tools: [], messages: [{ role: "user", content: [text("a", true), text("b", true)] }] } as unknown as ModelRequest;
    expect(countCacheBreakpoints(requestBody(req))).toBe(4);
    expect(countCacheBreakpoints(requestBody(req, 3))).toBe(3);
  });
});
