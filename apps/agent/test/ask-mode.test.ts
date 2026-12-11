import { describe, expect, it } from "vitest";
import { ASK_REFUSAL_PREFIX, isAskRefusal } from "@ue-mcp-studio/shared";
import { askModeRefusal } from "../src/ask-mode.js";
import { commandOnlyReads } from "../src/project-scope.js";
import type { ActionEffects } from "../src/approval-kind.js";

/** ue-mcp's effects: get_* reads, delete and spawn change, anything else unknown. */
const effects: ActionEffects = {
  destructive: (_c, m) => m === "delete",
  readOnly: (_c, m) => (m.startsWith("get_") ? true : m === "delete" || m === "spawn_actor" ? false : null),
};

describe("Ask mode (#20)", () => {
  it("lets reads through: files, searches, the web, subagents and ue-mcp's search, describe and read actions", () => {
    for (const name of ["read_file", "glob", "grep", "web_fetch", "web_search", "agent", "skill", "ask_user"]) expect(askModeRefusal(name, {}, effects)).toBeNull();
    expect(askModeRefusal("ue_mcp", { action: "search", query: "lights" }, effects)).toBeNull();
    expect(askModeRefusal("ue_mcp", { action: "describe", category: "level" }, effects)).toBeNull();
    expect(askModeRefusal("ue_mcp", { action: "call", category: "level", method: "get_actors" }, effects)).toBeNull();
  });

  it("refuses changes, and an action whose effect ue-mcp does not declare, as ue-mcp's read-only mode does", () => {
    const refused = [
      askModeRefusal("write_file", { path: "a.txt", content: "x" }, effects),
      askModeRefusal("edit_file", { path: "a.txt" }, effects),
      askModeRefusal("editor_restart", {}, effects),
      askModeRefusal("ue_mcp", { action: "call", category: "asset", method: "delete" }, effects),
      askModeRefusal("ue_mcp", { action: "call", category: "editor", method: "execute_python" }, effects),
      askModeRefusal("some_plugin_tool", {}, effects),
    ];
    for (const r of refused) {
      expect(r).not.toBeNull();
      expect(isAskRefusal(r!)).toBe(true);
    }
    expect(refused[3]).toContain("asset(delete), which changes");
    expect(refused[4]).toContain("does not declare as a read");
  });

  it("runs only shell commands that read", () => {
    expect(askModeRefusal("shell", { command: "grep -rn Door Source | head -20" }, effects)).toBeNull();
    expect(askModeRefusal("shell", { command: "git status && git log --oneline -5" }, effects)).toBeNull();
    expect(askModeRefusal("shell", { command: "rm -rf Saved" }, effects)?.startsWith(ASK_REFUSAL_PREFIX)).toBe(true);
    expect(askModeRefusal("shell", { command: "cat a.txt > b.txt" }, effects)).not.toBeNull();
  });
});

describe("commandOnlyReads", () => {
  it("takes reading programs and reading git, and nothing that writes, runs code or substitutes", () => {
    expect(commandOnlyReads("ls Content && cat Config/DefaultGame.ini")).toBe(true);
    expect(commandOnlyReads("d=Source; grep -rn Hinge \"$d\" 2>/dev/null")).toBe(true);
    expect(commandOnlyReads("git diff HEAD~1 -- Source")).toBe(true);
    expect(commandOnlyReads("git branch")).toBe(true);
    expect(commandOnlyReads("git branch -D old")).toBe(false);
    expect(commandOnlyReads("git commit -am x")).toBe(false);
    expect(commandOnlyReads("find . -name '*.tmp' -delete")).toBe(false);
    expect(commandOnlyReads("echo $(rm x)")).toBe(false);
    expect(commandOnlyReads("python tool.py")).toBe(false);
    expect(commandOnlyReads("echo hi >> notes.txt")).toBe(false);
  });
});
