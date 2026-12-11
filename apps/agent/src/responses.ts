/**
 * OpenAI's Responses API, for a ChatGPT sign-in: the account's plan pays for
 * the calls. Sessions are kept in the Messages format; this translates them to
 * Responses input items and reads the event stream back into content blocks.
 * Every request is sent with store: false and stream: true, as plan usage
 * requires, and a turn counts only once response.completed arrives.
 */
import { isSearchRefusal, type ContentBlock, type ModelProvider, type ModelRequest, type ModelTurn, type WebSearchRecord } from "./providers.js";
import { sseLines } from "./openai-compat.js";
import { openaiEffort, withEffort } from "./effort.js";
import { openaiUsage, type TokenUsage } from "./usage.js";
import { fetchRetrying } from "./retry.js";
import { planUsage, resetSentence, type PlanUsageStore } from "./plan-usage.js";

export const RESPONSES_URL = "https://api.openai.com/v1/responses";

type Block = { type: string; [k: string]: unknown };

const textOf = (content: unknown): string =>
  typeof content === "string" ? content : Array.isArray(content) ? content.map((c) => (c as { text?: string }).text ?? "").join("") : "";

/** The Responses request for one turn; with search, OpenAI's own web search goes with Studio's tools. */
export function toResponsesRequest(req: ModelRequest, search = false): Record<string, unknown> {
  const input: unknown[] = [];
  for (const m of req.messages) {
    const blocks: Block[] = typeof m.content === "string" ? [{ type: "text", text: m.content }] : (m.content as unknown as Block[]);
    if (m.role === "assistant") {
      const text = blocks.filter((b) => b.type === "text").map((b) => String(b.text)).join("");
      if (text) input.push({ role: "assistant", content: [{ type: "output_text", text }] });
      for (const b of blocks) {
        if (b.type === "tool_use") input.push({ type: "function_call", call_id: b.id, name: b.name, arguments: JSON.stringify(b.input ?? {}) });
      }
      continue;
    }
    // A tool result goes first, as the function call's output; then anything the user said with it.
    // Images a tool returned follow in the user message after the outputs, as input images.
    const parts: unknown[] = [];
    for (const b of blocks) {
      if (b.type !== "tool_result") continue;
      input.push({ type: "function_call_output", call_id: b.tool_use_id, output: b.is_error ? `Error: ${textOf(b.content)}` : textOf(b.content) });
      const shown = (Array.isArray(b.content) ? (b.content as Block[]) : []).flatMap((c) => {
        const src = c.source as { type?: string; media_type?: string; data?: string } | undefined;
        return c.type === "image" && src?.type === "base64" ? [{ type: "input_image", image_url: `data:${src.media_type};base64,${src.data}` }] : [];
      });
      if (shown.length) parts.push({ type: "input_text", text: `[Studio] The image${shown.length === 1 ? "" : "s"} the ${String(b.tool_use_id)} call returned:` }, ...shown);
    }
    for (const b of blocks) {
      const src = b.source as { type?: string; media_type?: string; data?: string } | undefined;
      if (b.type === "text") parts.push({ type: "input_text", text: String(b.text) });
      else if (b.type === "image" && src?.type === "base64") parts.push({ type: "input_image", image_url: `data:${src.media_type};base64,${src.data}` });
      else if (b.type === "document" && src?.type === "base64") parts.push({ type: "input_file", filename: "document.pdf", file_data: `data:${src.media_type};base64,${src.data}` });
    }
    if (parts.length) input.push({ role: "user", content: parts });
  }
  const tools = req.tools.map((t) => {
    const tool = t as { name: string; description?: string; input_schema?: unknown };
    return { type: "function", name: tool.name, description: tool.description ?? "", parameters: tool.input_schema ?? { type: "object" } } as Record<string, unknown>;
  });
  if (search && req.search !== false) tools.push({ type: "web_search" });
  return {
    model: req.model,
    instructions: req.system.map((b) => b.text).join("\n\n"),
    input,
    ...(tools.length ? { tools } : {}),
    ...withEffort("reasoning", openaiEffort(req.model, req.effort)),
    store: false,
    stream: true,
  };
}

/** Why a plan-usage request stopped, in words the panel can show. */
const USAGE_ERRORS: Record<string, string> = {
  subscription_sharing_usage_limit_exceeded: "Your ChatGPT plan's usage limit is reached for now. Press Retry once it resets, or pick another model or an API key in the model picker.",
  subscription_sharing_usage_unavailable: "Your ChatGPT plan's usage is not available to other apps right now. Press Retry later, or pick another model or an API key in the model picker.",
};

/** A plan-usage error in words, with when the limit resets where the error or the last reply said it; null for any other error. */
function usageError(err: { code?: string; message?: string; type?: string; resets_at?: unknown; resets_in_seconds?: unknown } | undefined, plans: PlanUsageStore = planUsage): string | null {
  const code = err?.code ?? err?.type;
  if (code === "usage_limit_reached" || code === "subscription_sharing_usage_limit_exceeded") {
    plans.chatgptLimit(err);
    const text = USAGE_ERRORS.subscription_sharing_usage_limit_exceeded;
    const reset = resetSentence(plans.resetOf("chatgpt"));
    return reset ? text.replace("for now.", `for now.${reset}`) : text;
  }
  return (code && USAGE_ERRORS[code]) ?? null;
}

/** Fold a Responses event stream into one turn. Rejects unless the stream ends in response.completed. */
export async function readResponsesStream(lines: AsyncIterable<string>, onText: (text: string) => void): Promise<ModelTurn> {
  const content: ContentBlock[] = [];
  const searches: WebSearchRecord[] = [];
  let completed = false;
  let usage: TokenUsage | undefined;
  for await (const line of lines) {
    if (!line.startsWith("data:")) continue;
    const data = line.slice(5).trim();
    if (!data || data === "[DONE]") continue;
    const e = JSON.parse(data) as { type: string; delta?: string; item?: Block; response?: { error?: { code?: string; message?: string }; incomplete_details?: { reason?: string }; usage?: unknown } };
    if (e.type === "response.output_text.delta" && e.delta) onText(e.delta);
    else if (e.type === "response.output_item.done" && e.item) {
      const it = e.item;
      if (it.type === "message") {
        const text = ((it.content as Array<{ type: string; text?: string; refusal?: string }>) ?? [])
          .map((c) => (c.type === "output_text" ? c.text ?? "" : c.type === "refusal" ? c.refusal ?? "" : ""))
          .join("");
        if (text) content.push({ type: "text", text, citations: null } as unknown as ContentBlock);
      } else if (it.type === "web_search_call") {
        // The search ran on OpenAI's side; only the transcript keeps it.
        const action = (it.action ?? {}) as { query?: string; sources?: Array<{ url?: string; title?: string }> };
        searches.push({
          id: String(it.id ?? `ws_${searches.length}`),
          query: action.query ?? "",
          results: (action.sources ?? []).map((x) => ({ title: x.title ?? "", url: x.url ?? "" })),
          ...(it.status === "failed" ? { error: "the search failed" } : {}),
        });
      } else if (it.type === "function_call") {
        let input: unknown = {};
        try {
          input = JSON.parse(String(it.arguments ?? "{}"));
        } catch {
          input = { _unparsed: it.arguments };
        }
        content.push({ type: "tool_use", id: String(it.call_id), name: String(it.name), input } as unknown as ContentBlock);
      }
    } else if (e.type === "response.completed") {
      completed = true;
      usage = openaiUsage(e.response?.usage);
    } else if (e.type === "response.failed" || e.type === "error") {
      const err = e.response?.error ?? (e as unknown as { error?: { code?: string; message?: string } }).error;
      throw new Error(usageError(err) ?? `ChatGPT: ${err?.message ?? err?.code ?? "the response failed"}`);
    } else if (e.type === "response.incomplete") {
      const reason = e.response?.incomplete_details?.reason ?? "incomplete";
      // Cut off at the output limit: what came is kept, and the loop asks the model to go on.
      if (reason === "max_output_tokens") {
        usage = openaiUsage(e.response?.usage);
        return { content, stopReason: "max_tokens", searches, ...(usage ? { usage } : {}) };
      }
      throw new Error(`ChatGPT stopped before finishing (${reason}). Press Retry to send it again.`);
    }
  }
  if (!completed) throw new Error("The ChatGPT response ended before it completed. Press Retry to send it again.");
  return { content, stopReason: content.some((b) => b.type === "tool_use") ? "tool_use" : "end_turn", searches, ...(usage ? { usage } : {}) };
}

export class ResponsesProvider implements ModelProvider {
  constructor(
    private readonly accessToken: () => Promise<string>,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly plans: PlanUsageStore = planUsage,
  ) {}

  /** Off once the endpoint refused the native search; turns go on without it. */
  private search = true;

  async run(req: ModelRequest, onText: (text: string) => void, signal: AbortSignal): Promise<ModelTurn> {
    try {
      return await this.request(req, onText, signal);
    } catch (e) {
      if (!this.search || !isSearchRefusal(e)) throw e;
      this.search = false;
      return this.request(req, onText, signal);
    }
  }

  private async request(req: ModelRequest, onText: (text: string) => void, signal: AbortSignal): Promise<ModelTurn> {
    const res = await fetchRetrying(this.fetchImpl, RESPONSES_URL, {
      method: "POST",
      signal,
      headers: { "content-type": "application/json", authorization: `Bearer ${await this.accessToken()}` },
      body: JSON.stringify(toResponsesRequest(req, this.search)),
    });
    if (res.headers) this.plans.chatgptHeaders(res.headers);
    if (!res.ok || !res.body) {
      const text = await res.text().catch(() => "");
      let message = text;
      let limit: string | null = null;
      try {
        const err = (JSON.parse(text) as { error?: { message?: string; code?: string; type?: string } }).error;
        message = err?.message ?? text;
        limit = usageError(err, this.plans);
      } catch {
        // Not JSON: show it as it came.
      }
      throw Object.assign(new Error(limit ?? `ChatGPT ${res.status}: ${message.slice(0, 300)}`), { status: res.status });
    }
    return readResponsesStream(sseLines(res.body), onText);
  }
}
