/**
 * What each API key and custom endpoint spent per local day in this project
 * (#676), from the usage each reply reports. Tokens are the provider's own
 * counts. A cost is kept as reported only when the provider sent one with the
 * reply; for the other requests a list-price figure is kept apart from it and
 * always called an estimate, never mixed into the reported sum.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { requestCost, type KeySpendDay } from "@ue-mcp-studio/shared";
import { writeFileAtomic } from "./atomic-write.js";
import type { TokenUsage } from "./usage.js";

/** Days kept on disk: a month, so the list a client asks for always has its range. */
const KEEP_DAYS = 31;
const FILE = "key-spend.json";

/** The local day of a time, YYYY-MM-DD. */
export function localDay(at: number): string {
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export class KeySpendStore {
  private days: KeySpendDay[] = [];
  private readonly file: string | null;

  constructor(dataDir: string | null, private readonly now: () => number = Date.now, private readonly log: (msg: string, e?: unknown) => void = () => {}) {
    this.file = dataDir ? path.join(dataDir, FILE) : null;
    if (!this.file) return;
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, "utf-8")) as unknown;
      if (Array.isArray(raw)) this.days = raw.filter((d): d is KeySpendDay => !!d && typeof d === "object" && typeof (d as KeySpendDay).day === "string" && typeof (d as KeySpendDay).key === "string");
    } catch {
      // No file yet, or one this Studio cannot read: start empty.
    }
  }

  /** One request's usage on a key or endpoint. `request` false: more usage for a request already counted. */
  add(key: string, model: string, u: TokenUsage, request = true): void {
    const day = localDay(this.now());
    let row = this.days.find((d) => d.day === day && d.key === key);
    if (!row) this.days.push((row = { day, key, input: 0, cacheRead: 0, cacheWrite: 0, output: 0, requests: 0, reportedRequests: 0 }));
    row.input += u.input;
    row.cacheRead += u.cacheRead ?? 0;
    row.cacheWrite += u.cacheWrite ?? 0;
    row.output += u.output;
    if (request) row.requests += 1;
    if (u.costUsd !== undefined) {
      row.reportedUsd = (row.reportedUsd ?? 0) + u.costUsd;
      if (request) row.reportedRequests += 1;
    } else {
      const est = requestCost(model, u, this.now());
      if (est !== null) row.estimatedUsd = (row.estimatedUsd ?? 0) + est;
    }
    this.save();
  }

  /** The last `n` local days that had requests, newest first, each key's row apart. */
  recent(n = 7): KeySpendDay[] {
    const first = localDay(this.now() - (n - 1) * 86_400_000);
    return this.days.filter((d) => d.day >= first).sort((a, b) => (a.day === b.day ? a.key.localeCompare(b.key) : b.day.localeCompare(a.day))).map((d) => ({ ...d }));
  }

  private save(): void {
    const oldest = localDay(this.now() - (KEEP_DAYS - 1) * 86_400_000);
    this.days = this.days.filter((d) => d.day >= oldest);
    if (!this.file) return;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      writeFileAtomic(this.file, JSON.stringify(this.days));
    } catch (e) {
      this.log("could not write the API key spend; it is kept in memory and written on the next request", e);
    }
  }
}
