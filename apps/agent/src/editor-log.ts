/**
 * The tail of the editor's own log, for the editor banner's Log while the
 * daemon starts, restarts or rebuilds it (#549): GET /v1/ext/studio/editor/log.
 *
 * Unreal writes `Saved/Logs/<Project>.log` from the first moment of a start,
 * so the tail says where a slow start is (shader compiles, asset loading).
 * Only the last part of the file is read, never the whole of it.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import type { EditorLogTail } from "@ue-mcp-studio/shared";

/** How much of the end of the file is read: enough for the lines shown. */
const TAIL_BYTES = 64 * 1024;
export const EDITOR_LOG_LINES = 200;

/** The project's log file: named for its .uproject, else the newest log in Saved/Logs. */
export function editorLogPath(projectDir: string): string | null {
  const logs = path.join(projectDir, "Saved", "Logs");
  let uproject: string | undefined;
  try {
    uproject = fs.readdirSync(projectDir).find((f) => f.toLowerCase().endsWith(".uproject"));
  } catch {
    return null;
  }
  if (uproject) {
    const named = path.join(logs, `${uproject.slice(0, -".uproject".length)}.log`);
    if (fs.existsSync(named)) return named;
  }
  try {
    const newest = fs.readdirSync(logs)
      .filter((f) => f.toLowerCase().endsWith(".log") && !f.includes("-backup-"))
      .map((f) => ({ f, at: fs.statSync(path.join(logs, f)).mtimeMs }))
      .sort((a, b) => b.at - a.at)[0];
    return newest ? path.join(logs, newest.f) : null;
  } catch {
    return null;
  }
}

/** The last lines of the editor's log, or no lines when it has none yet. */
export function editorLogTail(projectDir: string, lines = EDITOR_LOG_LINES): EditorLogTail {
  const file = editorLogPath(projectDir);
  if (!file) return { path: null, lines: [], modifiedAt: null };
  let fd: number | null = null;
  try {
    fd = fs.openSync(file, "r");
    const size = fs.fstatSync(fd).size;
    const start = Math.max(0, size - TAIL_BYTES);
    const buf = Buffer.alloc(size - start);
    fs.readSync(fd, buf, 0, buf.length, start);
    let text = buf.toString("utf8");
    // A read that starts mid-file starts mid-line: drop that partial line.
    if (start > 0) text = text.slice(text.indexOf("\n") + 1);
    const all = text.split(/\r?\n/);
    if (all[all.length - 1] === "") all.pop();
    return { path: file, lines: all.slice(-Math.max(1, lines)), modifiedAt: new Date(fs.fstatSync(fd).mtimeMs).toISOString() };
  } catch {
    return { path: file, lines: [], modifiedAt: null };
  } finally {
    if (fd !== null) fs.closeSync(fd);
  }
}
