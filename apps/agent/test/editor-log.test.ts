import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { editorLogPath, editorLogTail } from "../src/editor-log.js";

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "studio-editor-log-"));
  fs.writeFileSync(path.join(dir, "Futz.uproject"), "{}");
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const logs = () => {
  const d = path.join(dir, "Saved", "Logs");
  fs.mkdirSync(d, { recursive: true });
  return d;
};

describe("the editor log tail (#549)", () => {
  it("has no lines before the project has a log", () => {
    expect(editorLogTail(dir)).toEqual({ path: null, lines: [], modifiedAt: null });
  });

  it("reads the log named for the project, its last lines only", () => {
    const d = logs();
    fs.writeFileSync(path.join(d, "Other.log"), "not this one\n");
    fs.writeFileSync(path.join(d, "Futz.log"), Array.from({ length: 500 }, (_, i) => `LogInit: line ${i}`).join("\r\n") + "\r\n");
    const tail = editorLogTail(dir, 3);
    expect(tail.path).toBe(path.join(d, "Futz.log"));
    expect(tail.lines).toEqual(["LogInit: line 497", "LogInit: line 498", "LogInit: line 499"]);
    expect(tail.modifiedAt).toMatch(/^\d{4}-/);
  });

  it("starts a long log's tail at a whole line", () => {
    fs.writeFileSync(path.join(logs(), "Futz.log"), "x".repeat(70 * 1024) + "\nLogShaders: compiling 12 shaders\n");
    expect(editorLogTail(dir).lines).toEqual(["LogShaders: compiling 12 shaders"]);
  });

  it("falls back to the newest log that is not a backup", () => {
    const d = logs();
    fs.writeFileSync(path.join(d, "Futz-backup-2026.12.01-10.00.00.log"), "old\n");
    fs.writeFileSync(path.join(d, "Renamed.log"), "new\n");
    fs.rmSync(path.join(dir, "Futz.uproject"));
    expect(editorLogPath(dir)).toBe(path.join(d, "Renamed.log"));
  });
});
