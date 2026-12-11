import { describe, expect, it } from "vitest";
import type { KeySpendDay } from "@ue-mcp-studio/shared";
import { keySpendDays, keySpendLine, planReadAt, planUnverifiedLine, planWarning, planWindowLine, spendDayLabel, untilText, windowName } from "../src/plan-usage.js";

const NOW = new Date(2026, 11, 10, 12, 0, 0).getTime();
const H = 3600_000;

describe("plan usage in words (#676)", () => {
  it("names each window the services report", () => {
    expect(windowName({ kind: "five_hour", used: null, resetsAt: null })).toBe("5-hour limit");
    expect(windowName({ kind: "seven_day", used: null, resetsAt: null })).toBe("Weekly limit");
    expect(windowName({ kind: "primary", used: null, resetsAt: null, minutes: 300 })).toBe("5-hour limit");
    expect(windowName({ kind: "secondary", used: null, resetsAt: null, minutes: 10080 })).toBe("Weekly limit");
    expect(windowName({ kind: "primary", used: null, resetsAt: null, minutes: 90 })).toBe("90-minute limit");
  });

  it("says the share and the reset, in local time and from now", () => {
    expect(untilText(NOW + 80 * 60_000, NOW)).toBe("1 h 20 min");
    expect(untilText(NOW + 52 * H, NOW)).toBe("2 d 4 h");
    const line = planWindowLine({ kind: "five_hour", used: 42.4, resetsAt: NOW + 80 * 60_000 }, NOW);
    expect(line).toMatch(/^5-hour limit: 42% used, resets .+ \(in 1 h 20 min\)$/);
    expect(planWindowLine({ kind: "five_hour", used: null, resetsAt: null, rejected: true }, NOW)).toBe("5-hour limit: reached");
  });

  it("never shows a share past its reset as current", () => {
    expect(planWindowLine({ kind: "five_hour", used: 90, resetsAt: NOW - 60_000 }, NOW)).toMatch(/^5-hour limit: reset at .+\. The next reply reads it again\.$/);
    expect(planWarning([{ signIn: "claude", at: NOW - H, windows: [{ kind: "five_hour", used: 99, resetsAt: NOW - 1 }] }], NOW)).toBeNull();
  });

  it("warns from 80 % and turns red from 95 % or once a limit stopped a request, naming the fullest window", () => {
    expect(planWarning([{ signIn: "claude", at: NOW, windows: [{ kind: "five_hour", used: 79, resetsAt: null }] }], NOW)).toBeNull();
    const warn = planWarning([
      { signIn: "claude", at: NOW, windows: [{ kind: "five_hour", used: 82, resetsAt: NOW + H }, { kind: "seven_day", used: 60, resetsAt: null }] },
      { signIn: "chatgpt", at: NOW, windows: [{ kind: "primary", used: 50, resetsAt: null, minutes: 300 }] },
    ], NOW);
    expect(warn).toMatchObject({ key: "claude:five_hour:warn", level: "warn" });
    expect(warn?.text).toMatch(/^Your Claude plan's 5-hour limit is 82% used\. It resets at .+ \(in 1 h\)\.$/);
    expect(planWarning([{ signIn: "chatgpt", at: NOW, windows: [{ kind: "secondary", used: 96, resetsAt: null, minutes: 10080 }] }], NOW))
      .toEqual({ key: "chatgpt:secondary:danger", level: "danger", text: "Your ChatGPT plan's weekly limit is 96% used." });
    expect(planWarning([{ signIn: "claude", at: NOW, windows: [{ kind: "five_hour", used: null, resetsAt: null, rejected: true }] }], NOW)?.text).toBe("Your Claude plan's 5-hour limit is reached.");
  });

  it("says when a reading arrived", () => {
    expect(planReadAt(NOW - 20_000, NOW)).toBe("read just now");
    expect(planReadAt(NOW - 4 * 60_000, NOW)).toBe("read 4 min ago");
    expect(planReadAt(NOW - 3 * H, NOW)).toBe("read 3 h ago");
  });

  it("calls a ChatGPT reading unconfirmed until a reply carries its headers", () => {
    expect(planUnverifiedLine({ signIn: "chatgpt", lastReplyAt: null }, NOW)).toMatch(/^ChatGPT plan: unconfirmed\. .+no reply has arrived since Studio started/);
    expect(planUnverifiedLine({ signIn: "chatgpt", lastReplyAt: NOW - 4 * 60_000 }, NOW)).toBe("ChatGPT plan: unconfirmed. The last reply (4 min ago) carried no plan headers, so its limits are unknown.");
  });
});

describe("API key spend per day in words (#676)", () => {
  const day = (back: number): string => {
    const d = new Date(NOW - back * 24 * H);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  const row = (over: Partial<KeySpendDay>): KeySpendDay => ({ day: day(0), key: "anthropic", name: "Anthropic key", input: 210_000, cacheRead: 0, cacheWrite: 0, output: 8200, requests: 14, reportedRequests: 0, ...over });

  it("names the days against the daemon's clock", () => {
    expect(spendDayLabel(day(0), NOW)).toBe("Today");
    expect(spendDayLabel(day(1), NOW)).toBe("Yesterday");
    expect(spendDayLabel(day(3), NOW)).toBe("Mon, Dec 7");
  });

  it("calls a list-price figure an estimate and a provider's figure reported, never one sum", () => {
    expect(keySpendLine(row({ estimatedUsd: 0.734 }))).toBe("Anthropic key: 14 requests, 210k in, 8.2k out. About $0.73 at list prices (estimate).");
    expect(keySpendLine(row({ name: "Router", reportedUsd: 0.31, reportedRequests: 14 }))).toBe("Router: 14 requests, 210k in, 8.2k out. $0.31 reported.");
    expect(keySpendLine(row({ cacheRead: 40_000, reportedUsd: 0.31, reportedRequests: 10, estimatedUsd: 0.12 }))).toBe("Anthropic key: 14 requests, 210k in, 40k cached, 8.2k out. $0.31 reported for 10 of them, about $0.12 more at list prices (estimate).");
    expect(keySpendLine(row({ requests: 1 }))).toBe("Anthropic key: 1 request, 210k in, 8.2k out. No cost reported, and no list prices for this model.");
  });

  it("groups the rows by day, newest first", () => {
    const groups = keySpendDays([row({ day: day(2) }), row({ key: "openai" }), row({})], NOW);
    expect(groups.map((g) => [g.label, g.rows.map((r) => r.key)])).toEqual([["Today", ["openai", "anthropic"]], [spendDayLabel(day(2), NOW), ["anthropic"]]]);
    expect(keySpendDays(undefined, NOW)).toEqual([]);
  });
});
