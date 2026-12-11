import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { PlanUsageStore, resetSentence } from "../src/plan-usage.js";
import { ResponsesProvider } from "../src/responses.js";

const T0 = Date.parse("2026-12-10T12:00:00Z");

describe("plan usage, read off the replies (#676)", () => {
  it("keeps each Claude window from the runtime's rate-limit events, merged over what it had", () => {
    const s = new PlanUsageStore(() => T0);
    s.claude({ status: "allowed", rateLimitType: "five_hour", utilization: 0.42, resetsAt: T0 / 1000 + 3600 });
    s.claude({ status: "allowed_warning", rateLimitType: "seven_day", utilization: 0.81, resetsAt: T0 / 1000 + 86400 });
    s.claude({ status: "allowed", rateLimitType: "five_hour", utilization: 0.5 });
    expect(s.list()).toEqual([{ signIn: "claude", at: T0, windows: [
      { kind: "five_hour", used: 50, resetsAt: T0 + 3600_000 },
      { kind: "seven_day", used: 81, resetsAt: T0 + 86400_000 },
    ] }]);
  });

  it("ignores an event that says nothing, and marks the window that stopped a request", () => {
    const s = new PlanUsageStore(() => T0);
    s.claude({ status: "allowed" });
    expect(s.list()).toEqual([]);
    s.claude({ status: "rejected", rateLimitType: "five_hour", resetsAt: T0 / 1000 + 600 });
    expect(s.get("claude")?.windows).toEqual([{ kind: "five_hour", used: null, resetsAt: T0 + 600_000, rejected: true }]);
    expect(s.resetOf("claude")).toBe(T0 + 600_000);
  });

  it("drops a window's old share once its reset has passed", () => {
    let now = T0;
    const s = new PlanUsageStore(() => now);
    s.claude({ rateLimitType: "five_hour", utilization: 0.9, resetsAt: T0 / 1000 + 60 });
    now = T0 + 120_000;
    s.claude({ rateLimitType: "five_hour", resetsAt: T0 / 1000 + 18_000 });
    expect(s.get("claude")?.windows[0]).toEqual({ kind: "five_hour", used: null, resetsAt: T0 + 18_000_000 });
  });

  it("reads ChatGPT's plan headers, and changes nothing for a reply without them", () => {
    const s = new PlanUsageStore(() => T0);
    s.chatgptHeaders(new Headers({ "content-type": "text/event-stream" }));
    expect(s.list()).toEqual([]);
    s.chatgptHeaders(new Headers({
      "x-codex-primary-used-percent": "12.5", "x-codex-primary-window-minutes": "300", "x-codex-primary-reset-after-seconds": "1800",
      "x-codex-secondary-used-percent": "40", "x-codex-secondary-window-minutes": "10080",
    }));
    expect(s.get("chatgpt")?.windows).toEqual([
      { kind: "primary", used: 12.5, resetsAt: T0 + 1800_000, minutes: 300 },
      { kind: "secondary", used: 40, resetsAt: null, minutes: 10080 },
    ]);
  });

  it("records the headers of every ChatGPT reply and says when a reached limit resets", async () => {
    const s = new PlanUsageStore();
    const reset = Math.floor(Date.now() / 1000) + 5400;
    const fetchImpl = (async () =>
      new Response(JSON.stringify({ error: { type: "usage_limit_reached", message: "The usage limit has been reached", resets_at: reset } }), {
        status: 429,
        // retry-after 0: the retries a 429 gets go at once.
        headers: { "x-codex-primary-used-percent": "100", "x-codex-primary-window-minutes": "300", "retry-after": "0" },
      })) as unknown as typeof fetch;
    const p = new ResponsesProvider(async () => "token", fetchImpl, s);
    const req = { model: "gpt-6", system: [], messages: [{ role: "user", content: "hi" }], tools: [] } as never;
    await expect(p.run(req, () => {}, new AbortController().signal)).rejects.toThrow(/usage limit is reached for now\. It resets at .+\. Press Retry/);
    expect(s.get("chatgpt")?.windows[0]).toMatchObject({ kind: "primary", used: 100, resetsAt: reset * 1000, rejected: true, minutes: 300 });
  });

  describe("the ChatGPT headers in their documented shape (fixture, not a live capture)", () => {
    const fixture = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "chatgpt-plan-headers.json"), "utf-8")) as {
      receivedAt: number;
      current: Record<string, string>;
      earlier: Record<string, string>;
    };
    const at = fixture.receivedAt * 1000;

    it("reads the current names: used percent, window length and the reset as a time", () => {
      const s = new PlanUsageStore(() => at);
      s.chatgptHeaders(new Headers(fixture.current));
      expect(s.get("chatgpt")).toEqual({ signIn: "chatgpt", at, windows: [
        { kind: "primary", used: 23, resetsAt: 1797515400_000, minutes: 300 },
        { kind: "secondary", used: 61.5, resetsAt: 1797880200_000, minutes: 10080 },
      ] });
      expect(s.unverified()).toEqual([]);
    });

    it("reads the earlier names, with the reset as seconds from the reply", () => {
      const s = new PlanUsageStore(() => at);
      // A Node response hands the headers over as a plain record as well: both are read alike.
      s.chatgptHeaders(fixture.earlier);
      expect(s.get("chatgpt")?.windows).toEqual([
        { kind: "primary", used: 7, resetsAt: at + 9000_000, minutes: 300 },
        { kind: "secondary", used: 100, resetsAt: at + 259200_000, minutes: 10080 },
      ]);
    });

    it("reads them off a live-shaped streamed reply through the provider", async () => {
      const s = new PlanUsageStore(() => at);
      const sse = `event: response.completed\ndata: ${JSON.stringify({ type: "response.completed", response: { output: [], usage: { input_tokens: 5, output_tokens: 1 } } })}\n\n`;
      const fetchImpl = (async () => new Response(sse, { status: 200, headers: fixture.current })) as unknown as typeof fetch;
      const p = new ResponsesProvider(async () => "token", fetchImpl, s);
      const req = { model: "gpt-6", system: [], messages: [{ role: "user", content: "hi" }], tools: [] } as never;
      await p.run(req, () => {}, new AbortController().signal).catch(() => {});
      expect(s.get("chatgpt")?.windows.map((w) => [w.kind, w.used])).toEqual([["primary", 23], ["secondary", 61.5]]);
      expect(s.unverified()).toEqual([]);
    });
  });

  it("calls ChatGPT's reading unconfirmed until a reply carries the headers, and says when one came without them", () => {
    let now = T0;
    const s = new PlanUsageStore(() => now);
    expect(s.unverified()).toEqual([{ signIn: "chatgpt", lastReplyAt: null }]);
    now = T0 + 60_000;
    s.chatgptHeaders(new Headers({ "content-type": "text/event-stream" }));
    expect(s.unverified()).toEqual([{ signIn: "chatgpt", lastReplyAt: T0 + 60_000 }]);
    // A reached limit read off the error body is not the headers: still unconfirmed.
    s.chatgptLimit({ resets_in_seconds: 60 });
    expect(s.unverified()).toHaveLength(1);
    s.chatgptHeaders(new Headers({ "x-codex-primary-used-percent": "5" }));
    expect(s.unverified()).toEqual([]);
    // Once confirmed, a later reply without them does not take it back.
    s.chatgptHeaders(new Headers({}));
    expect(s.unverified()).toEqual([]);
  });

  it("words a reset for an error, and says nothing for one that passed", () => {
    expect(resetSentence(null, T0)).toBe("");
    expect(resetSentence(T0 - 1, T0)).toBe("");
    expect(resetSentence(T0 + 3600_000, T0)).toMatch(/^ It resets at .+\.$/);
  });
});
