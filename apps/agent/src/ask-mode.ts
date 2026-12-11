/**
 * What Ask mode refuses (#20), decided per call before it runs, the same on
 * every route. Reads go through: files, searches, the web, subagents (whose
 * calls are checked the same way), ue-mcp's search and describe, and ue-mcp
 * actions declared to only read. Everything else is refused, including a
 * ue-mcp action whose effect is not known, as ue-mcp's own read-only mode
 * counts it. ue-mcp enforces read-only access again on the editor's side.
 */
import { PLAN_TOOL_NAMES, askRefusal as refuseInAsk, planRefusal } from "@ue-mcp-studio/shared";
import type { ActionEffects } from "./approval-kind.js";
import { commandOnlyReads } from "./project-scope.js";

/** Tools that only read, hand work to a subagent, reach the user or keep the plan. */
const READS = new Set(["read_file", "glob", "grep", "web_fetch", "web_search", "agent", "skill", "ask_user", "notify_user", ...PLAN_TOOL_NAMES]);

const SHELLS = new Set(["shell", "bash", "sh"]);

/**
 * The refusal for a call in a mode that only reads, or null when it only
 * reads. Plan mode (#21) refuses the same calls, worded to put the change in
 * the plan.
 */
export function askModeRefusal(name: string, input: Record<string, unknown>, effects: ActionEffects, mode: "ask" | "plan" = "ask"): string | null {
  const askRefusal = mode === "plan" ? planRefusal : refuseInAsk;
  if (READS.has(name)) return null;
  if (SHELLS.has(name)) {
    return typeof input.command === "string" && commandOnlyReads(input.command) ? null : askRefusal("runs a command that may change something");
  }
  if (name === "write_file" || name === "edit_file") return askRefusal("changes a file");
  if (name === "editor_restart") return askRefusal("stops or restarts the editor");
  if (name === "ue_mcp") {
    if (input.action !== "call") return null;
    const category = typeof input.category === "string" ? input.category : "";
    const method = typeof input.method === "string" ? input.method : "";
    if (effects.readOnly(category, method) === true) return null;
    return askRefusal(effects.readOnly(category, method) === false ? `is ${category}(${method}), which changes the project or the editor` : `is ${category}(${method}), which ue-mcp does not declare as a read`);
  }
  return askRefusal(`is ${name}, which is not known to only read`);
}
