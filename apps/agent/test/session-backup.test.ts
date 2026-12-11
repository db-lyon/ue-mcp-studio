import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { BUNDLE_FORMAT, backupFileName, isBackupFile } from "@ue-mcp-studio/shared";
import { SessionStore } from "../src/sessions.js";
import { SessionBackups, applyBackupUpdate, bundleOf, importBundle } from "../src/session-backup.js";

const tmp = (p: string) => fs.mkdtempSync(path.join(os.tmpdir(), p));

function storeWith(titles: string[]) {
  const store = new SessionStore(tmp("studio-bk-"), () => {});
  for (const t of titles) {
    const s = store.create(t);
    s.transcript.push({ kind: "user", text: `about ${t}`, at: "2026-12-11T00:00:00Z" });
    s.messages.push({ role: "user", content: `about ${t}` });
    store.save(s);
  }
  return store;
}

describe("session bundles (#345)", () => {
  it("carries every session to another machine and back, at rest", () => {
    const from = storeWith(["Door", "Lights"]);
    const running = from.all()[0];
    running.status = "running";
    running.hostTurn = { seq: 3, lastId: "x", background: [] };
    from.save(running);
    const bundle = JSON.parse(JSON.stringify(bundleOf(from, "Vale")));
    expect(bundle).toMatchObject({ format: BUNDLE_FORMAT, version: 1, project: "Vale" });

    const to = storeWith([]);
    const r = importBundle(to, bundle);
    expect(r).toMatchObject({ imported: 2, renamed: 0, skipped: 0, invalid: 0 });
    expect(to.all().map((s) => s.title).sort()).toEqual(["Door", "Lights"]);
    const back = to.get(running.id)!;
    expect(back.status).toBe("idle");
    expect(back.hostTurn).toBeUndefined();
    expect(back.transcript).toEqual(running.transcript);
  });

  it("skips what is here already and never overwrites a different session with the same id", () => {
    const store = storeWith(["Door"]);
    const bundle = JSON.parse(JSON.stringify(bundleOf(store, "Vale")));
    expect(importBundle(store, bundle)).toMatchObject({ imported: 0, skipped: 1 });
    const mine = store.all()[0];
    mine.transcript.push({ kind: "assistant", text: "newer here", at: "x" });
    store.save(mine);
    const r = importBundle(store, bundle);
    expect(r).toMatchObject({ imported: 0, renamed: 1 });
    expect(store.get(mine.id)!.transcript.at(-1)).toMatchObject({ text: "newer here" });
    expect(store.all()).toHaveLength(2);
  });

  it("refuses a file that is not a sessions bundle, and counts unreadable sessions", () => {
    const store = storeWith([]);
    expect(importBundle(store, { format: "other" })).toMatch(/not a Studio sessions file/);
    expect(importBundle(store, { format: BUNDLE_FORMAT, version: 1, sessions: [{ id: 1 }, null] })).toMatchObject({ invalid: 2, imported: 0 });
  });
});

describe("automatic backups (#345)", () => {
  it("checks the folder and the numbers it is given", () => {
    const base = { folder: null, keep: 10, everyHours: 24 };
    expect(applyBackupUpdate(base, { folder: "relative/dir" })).toMatch(/absolute/);
    expect(applyBackupUpdate(base, { folder: path.join(os.tmpdir(), "no-such-dir-studio-xyz") })).toMatch(/does not exist/);
    expect(applyBackupUpdate(base, { keep: 0 })).toMatch(/keep/);
    expect(applyBackupUpdate(base, { everyHours: 0.5 })).toMatch(/everyHours/);
    const dir = tmp("studio-bk-dir-");
    expect(applyBackupUpdate(base, { folder: dir, keep: 3, everyHours: 6 })).toEqual({ folder: path.normalize(dir), keep: 3, everyHours: 6 });
  });

  it("writes a backup when due, keeps the newest few, and leaves other files alone", () => {
    const dataDir = tmp("studio-bk-data-");
    const folder = tmp("studio-bk-out-");
    fs.writeFileSync(path.join(folder, "notes.txt"), "mine");
    fs.writeFileSync(path.join(folder, backupFileName("Other", new Date("2026-01-01T00:00:00Z"))), "{}");
    let now = new Date("2026-12-11T00:00:00Z");
    const store = storeWith(["Door"]);
    const b = new SessionBackups({ dataDir, project: "Vale", store, now: () => now });
    expect(b.due()).toBe(false);
    b.update({ folder, keep: 2, everyHours: 24 });
    expect(b.due()).toBe(true);
    for (let i = 0; i < 3; i++) {
      const v = b.run();
      expect(v.lastError).toBeNull();
      now = new Date(now.getTime() + 25 * 3_600_000);
    }
    const files = fs.readdirSync(folder).sort();
    expect(files.filter((f) => isBackupFile("Vale", f))).toEqual([backupFileName("Vale", new Date("2026-12-12T01:00:00Z")), backupFileName("Vale", new Date("2026-12-13T02:00:00Z"))]);
    expect(files).toContain("notes.txt");
    expect(files).toContain(backupFileName("Other", new Date("2026-01-01T00:00:00Z")));
    const written = JSON.parse(fs.readFileSync(path.join(folder, b.view().lastFile!), "utf-8"));
    expect(written.sessions.map((s: { title: string }) => s.title)).toEqual(["Door"]);
    // The settings and the last run survive a restart.
    const again = new SessionBackups({ dataDir, project: "Vale", store, now: () => now });
    expect(again.view()).toMatchObject({ settings: { folder: path.normalize(folder), keep: 2 }, lastFile: b.view().lastFile, count: 1 });
    expect(again.view().sessionsDir).toBe(path.join(dataDir, "sessions"));
  });

  it("says why a backup was not written", () => {
    const b = new SessionBackups({ dataDir: tmp("studio-bk-e-"), project: "Vale", store: storeWith([]) });
    expect(b.run().lastError).toBe("No backup folder is chosen.");
  });
});
