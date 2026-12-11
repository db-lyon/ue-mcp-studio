/**
 * Review a Blueprint change with Studio (#24), under /v1/ext/studio:
 *
 *   POST /review/blueprint   { assetPath, otherPath? | against?, label? }: run blueprint(diff) for the two versions,
 *                            start an Ask mode session with the diff and a request for findings, and point Studio
 *                            at it; answers { sessionId }
 *   POST /blueprint/focus    { assetPath, nodeId }: open the Blueprint editor on that node (blueprint(focus_node))
 *
 * The editor plugin's Review with Studio button in the Blueprint Diff window
 * sends the two Blueprints it shows (otherPath); its content browser entry
 * sends one Blueprint against the source control head. The agent is asked to
 * link each finding to its node as [title](ue-node:<path>#<guid>), which the
 * chat draws as a link that focuses the node.
 */
import type { ActionResult, DaemonExtensionApi } from "ue-mcp/daemon";
import { nodeLinkHref } from "@ue-mcp-studio/shared";
import { NO_MODEL, focus } from "./quick.js";

/** The diff the session is given, cut to this many characters; the agent can run it again for the rest. */
export const MAX_DIFF_CHARS = 60_000;

const text = (r: ActionResult): string => r.content.map((c) => c.text ?? "").join("\n");
const errorText = (r: ActionResult): string => text(r).replace(/^Error(?: \[[A-Z_]+\])?:\s*/, "");

export interface BlueprintReviewRequest {
  assetPath: string;
  otherPath?: string;
  against?: string;
  label?: string;
}

export function parseReviewRequest(body: unknown): BlueprintReviewRequest | string {
  const b = (body ?? {}) as Record<string, unknown>;
  const str = (k: string) => (typeof b[k] === "string" && (b[k] as string).trim() ? (b[k] as string).trim() : undefined);
  const assetPath = str("assetPath");
  if (!assetPath) return "body must be { assetPath, otherPath? | against?, label? } with assetPath";
  const otherPath = str("otherPath");
  const against = str("against");
  if (otherPath && against) return "give otherPath or against, not both";
  return { assetPath, ...(otherPath ? { otherPath } : {}), ...(!otherPath ? { against: against ?? "head" } : {}), ...(str("label") ? { label: str("label")!.slice(0, 200) } : {}) };
}

/** The Blueprint's short name: /Game/Doors/BP_Door.BP_Door gives BP_Door. */
export const blueprintName = (p: string): string => p.split("/").pop()!.split(".")[0];

/** The first message: what is compared, the diff, and how to report findings with links to their nodes. */
export function reviewMessage(req: BlueprintReviewRequest, diff: string): string {
  const changed = req.otherPath ?? req.assetPath;
  const what = req.otherPath
    ? `${req.label ?? `${blueprintName(req.assetPath)} against ${blueprintName(req.otherPath)}`}: ${req.assetPath} (before) to ${req.otherPath} (after)`
    : `${req.label ?? blueprintName(req.assetPath)}: ${req.assetPath} as it is now, against ${req.against === "head" ? "the source control head" : req.against}`;
  const cut = diff.length > MAX_DIFF_CHARS ? `${diff.slice(0, MAX_DIFF_CHARS)}\n(cut here; run blueprint diff again for the rest)` : diff;
  return [
    `Review this Blueprint change. ${what}.`,
    "",
    "Report findings under these headings, skipping any with none: Logic errors, Performance, Naming, Unused nodes. For each finding say what is wrong and what to do about it, in a sentence or two.",
    `Link every finding to its node as a markdown link [node title](${nodeLinkHref(changed, "<nodeGuid>")}), with the node's GUID from the diff, so clicking it focuses the node in the editor. A node only the old version has links with the old version's path instead.`,
    "Read more of either Blueprint if you need to; do not change anything.",
    "",
    "The structural diff (blueprint diff):",
    "```json",
    cut,
    "```",
  ].join("\n");
}

export interface ReviewDeps {
  connected(): boolean;
  create(title: string): { id: string };
  send(sessionId: string, text: string): Promise<void>;
}

export function registerBlueprintReviewRoutes(api: Pick<DaemonExtensionApi, "route" | "events" | "log" | "projectDir" | "callAction">, deps: ReviewDeps): void {
  api.route("POST", "/review/blueprint", async (req) => {
    const parsed = parseReviewRequest(req.body);
    if (typeof parsed === "string") return { status: 400, body: { error: parsed } };
    if (!deps.connected()) return { status: 409, body: { error: NO_MODEL } };
    const args = { assetPath: parsed.assetPath, ...(parsed.otherPath ? { otherPath: parsed.otherPath } : { against: parsed.against }) };
    const r = await api.callAction("blueprint", "diff", args).catch((e: unknown) => ({ isError: true, content: [{ type: "text", text: e instanceof Error ? e.message : String(e) }] }) as ActionResult);
    if (r.isError) return { status: 409, body: { error: `The Blueprint diff did not run: ${errorText(r)}` } };
    const s = deps.create(`Review ${blueprintName(parsed.otherPath ?? parsed.assetPath)}`);
    deps.send(s.id, reviewMessage(parsed, text(r))).catch((e) => api.log.warn(`the Blueprint review in session ${s.id} did not start`, e));
    focus(api, s.id);
    return { status: 201, body: { sessionId: s.id } };
  });

  api.route("POST", "/blueprint/focus", async (req) => {
    const b = (req.body ?? {}) as { assetPath?: unknown; nodeId?: unknown };
    if (typeof b.assetPath !== "string" || !b.assetPath || typeof b.nodeId !== "string" || !b.nodeId) return { status: 400, body: { error: "body must be { assetPath, nodeId }" } };
    const r = await api.callAction("blueprint", "focus_node", { assetPath: b.assetPath, nodeId: b.nodeId }).catch((e: unknown) => ({ isError: true, content: [{ type: "text", text: e instanceof Error ? e.message : String(e) }] }) as ActionResult);
    if (r.isError) return { status: 409, body: { error: errorText(r) } };
    return { body: { focused: true } };
  });
}
