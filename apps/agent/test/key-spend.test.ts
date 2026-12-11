import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { requestCost } from "@ue-mcp-studio/shared";
import { KeySpendStore, localDay } from "../src/key-spend.js";

const T0 = new Date(2026, 11, 10, 15, 0, 0).getTime();
const DAY = 86_400_000;
const dirs: string[] = [];
const tmp = (): string => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "key-spend-"));
  dirs.push(d);
  return d;
};

afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

describe("API key spend per day (#676)", () => {
  it("adds each request's reported tokens into its key's local day", () => {
    const s = new KeySpendStore(null, () => T0);
    s.add("anthropic", "claude-sonnet-4-5", { input: 1000, output: 200, cacheRead: 5000, cacheWrite: 300 });
    s.add("anthropic", "claude-sonnet-4-5", { input: 500, output: 100 });
    // More usage for a request already counted: the tokens add, the request count does not.
    s.add("anthropic", "claude-sonnet-4-5", { input: 0, output: 50 }, false);
    const [row] = s.recent();
    expect(row).toMatchObject({ day: localDay(T0), key: "anthropic", input: 1500, output: 350, cacheRead: 5000, cacheWrite: 300, requests: 2, reportedRequests: 0 });
    expect(row.reportedUsd).toBeUndefined();
  });

  it("keeps a provider-reported cost apart from the list-price estimate, never summed", () => {
    const s = new KeySpendStore(null, () => T0);
    s.add("endpoint:router", "anthropic/claude-sonnet-4.5", { input: 100, output: 10, costUsd: 0.25 });
    s.add("endpoint:router", "claude-sonnet-4-5", { input: 1000, output: 100 });
    const [row] = s.recent();
    expect(row.reportedUsd).toBe(0.25);
    expect(row.reportedRequests).toBe(1);
    expect(row.requests).toBe(2);
    expect(row.estimatedUsd).toBeCloseTo(requestCost("claude-sonnet-4-5", { input: 1000, output: 100 }, T0)!, 10);
  });

  it("leaves the estimate out for a model Studio has no prices for", () => {
    const s = new KeySpendStore(null, () => T0);
    s.add("endpoint:local", "my-own-finetune-7b", { input: 100, output: 10 });
    expect(s.recent()[0].estimatedUsd).toBeUndefined();
  });

  it("lists the last seven days newest first, keeps a month on disk and reads it back", () => {
    const dir = tmp();
    let now = T0 - 40 * DAY;
    const s = new KeySpendStore(dir, () => now);
    s.add("openai", "gpt-5", { input: 1, output: 1 });
    for (const back of [8, 2, 0]) {
      now = T0 - back * DAY;
      s.add("openai", "gpt-5", { input: 10, output: 1 });
    }
    now = T0;
    s.add("anthropic", "claude-sonnet-4-5", { input: 10, output: 1 });
    expect(s.recent().map((d) => `${d.day} ${d.key}`)).toEqual([`${localDay(T0)} anthropic`, `${localDay(T0)} openai`, `${localDay(T0 - 2 * DAY)} openai`]);
    const again = new KeySpendStore(dir, () => T0);
    expect(again.recent(30).map((d) => d.day)).toEqual([localDay(T0), localDay(T0), localDay(T0 - 2 * DAY), localDay(T0 - 8 * DAY)]);
  });

  it("starts empty on a file it cannot read", () => {
    const dir = tmp();
    fs.writeFileSync(path.join(dir, "key-spend.json"), "{not json");
    expect(new KeySpendStore(dir, () => T0).recent()).toEqual([]);
  });
});
