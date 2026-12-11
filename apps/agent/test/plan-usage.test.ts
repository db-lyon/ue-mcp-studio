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

  it("words a reset for an error, and says nothing for one that passed", () => {
    expect(resetSentence(null, T0)).toBe("");
    expect(resetSentence(T0 - 1, T0)).toBe("");
    expect(resetSentence(T0 + 3600_000, T0)).toMatch(/^ It resets at .+\.$/);
  });
});
