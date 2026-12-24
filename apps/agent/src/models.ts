/**
 * The models the picker offers, each once, under its vendor. A vendor with a
 * saved key is asked for its own list, so new models appear without a Studio
 * release; until then, and when it cannot be reached, a short starting list
 * stands in. Each model names the sign-ins that can run it.
 */
import { CLAUDE_SIGN_IN_AVAILABLE, DEFAULT_ROUTE_ORDER, KEY_PROVIDER_IDS, PROVIDERS, STUDIO_PLAN_AVAILABLE, endpointIdOf, endpointVendor, routesInOrder, type CustomEndpoint, type KeyProviderId, type ModelCatalog, type ModelOption, type ModelRoute, type RouteOrder, type SignInId, type VendorId } from "@ue-mcp-studio/shared";
import { claudeName } from "./claude-ids.js";
import { OPENAI_BASE_URLS } from "./openai-compat.js";
import { knownWindow, rememberWindow } from "./context-windows.js";

/**
 * The Studio plan's models until the signed-in plan says otherwise. The gateway
 * runs Anthropic models only.
 */
export const DEFAULT_PLAN_MODELS = ["claude-opus-5-5", "claude-sonnet-5-5", "claude-fable-5-1"];

/** Whether the Studio plan can run a model. */
export const inPlan = (vendor: KeyProviderId, model: string, planModels: readonly string[]): boolean =>
  vendor === "anthropic" && planModels.includes(model);

type Listed = Omit<ModelOption, "signIns">;

export const DEFAULT_MODELS: Record<KeyProviderId, Listed[]> = {
  anthropic: [
    { id: "claude-opus-5-6", name: "Opus 5.6" },
    { id: "claude-sonnet-5-6", name: "Sonnet 5.6" },
    { id: "claude-opus-5-5", name: "Opus 5.5" },
    { id: "claude-sonnet-5-5", name: "Sonnet 5.5" },
    { id: "claude-fable-5-1", name: "Fable 5.1" },
    { id: "claude-haiku-5-5", name: "Haiku 5.5" },
  ],
  openai: [
    { id: "gpt-6-astra", name: "6 Astra" },
    { id: "gpt-6-sol", name: "6 Sol" },
    { id: "gpt-6-luna", name: "6 Luna" },
  ],
  google: [
    { id: "gemini-3.1-pro-preview", name: "3.1 Pro" },
    { id: "gemini-3.8-flash", name: "3.8 Flash" },
  ],
};

/** Chat models only: the lists also carry image, audio, embedding and moderation models the agent cannot drive. */
const NOT_CHAT = /(embed|image|audio|realtime|live|tts|transcribe|whisper|dall-e|moderation|search|computer-use|banana|veo|imagen|aqa)/i;

/** OpenAI lists a dated snapshot beside each model it already names. */
const DATED = /-\d{4}-\d{2}-\d{2}$|-\d{8}$/;

/**
 * A model's name without its vendor's word: the picker groups models under
 * the vendor and names the sign-in beside them, so "Claude" says nothing twice.
 */
export function shortName(name: string): string {
  return name.replace(/^(claude|gpt|gemini)(\s+|-(?=\d))/i, "").trim() || name;
}

export function chatModels(provider: KeyProviderId, ids: Array<{ id: string; name?: string }>): Listed[] {
  const keep = (id: string) =>
    !NOT_CHAT.test(id) && !(provider === "openai" && DATED.test(id)) && (provider === "anthropic" ? id.startsWith("claude-") : provider === "openai" ? /^(gpt-|o\d)/.test(id) : id.startsWith("gemini-"));
  return ids
    .map((m) => ({ id: m.id.replace(/^models\//, ""), name: m.name }))
    .filter((m) => keep(m.id))
    .map((m) => ({ id: m.id, name: m.name && m.name !== m.id ? shortName(m.name) : m.id }))
    .sort((a, b) => b.id.localeCompare(a.id, undefined, { numeric: true }));
}

async function listLive(provider: KeyProviderId, key: string): Promise<Listed[]> {
  const res = provider === "anthropic"
    ? await fetch("https://api.anthropic.com/v1/models?limit=100", { headers: { "x-api-key": key, "anthropic-version": "2023-06-01" } })
    : await fetch(`${OPENAI_BASE_URLS[provider]}/models`, { headers: { authorization: `Bearer ${key}` } });
  if (!res.ok) throw new Error(`${PROVIDERS[provider].name} models: ${res.status}`);
  const body = (await res.json()) as { data?: Array<{ id: string; display_name?: string }> };
  for (const m of body.data ?? []) rememberWindow(m.id, m);
  return chatModels(provider, (body.data ?? []).map((m) => ({ id: m.id, name: m.display_name })));
}

const TTL_MS = 10 * 60_000;

/** What can run models besides a vendor key: the Studio plan's models, and the ChatGPT account's. */
export interface SignInCoverage {
  planModels: readonly string[];
  /** The OpenAI models the signed-in ChatGPT account may use; null when no one is signed in. */
  chatgptModels?: ReadonlyArray<{ id: string; name: string }> | null;
  /** The models the Claude runtime lists for the signed-in account; null when no one is signed in or it has not said. */
  claudeModels?: ReadonlyArray<{ id: string; name: string }> | null;
}

/** The sign-ins that can run a model, in the order they are preferred. */
export function signInsFor(vendor: KeyProviderId, model: string, c: SignInCoverage): SignInId[] {
  const out: SignInId[] = [];
  if (vendor === "openai") out.push("chatgpt");
  if (CLAUDE_SIGN_IN_AVAILABLE && vendor === "anthropic") out.push("claude");
  if (STUDIO_PLAN_AVAILABLE && inPlan(vendor, model, c.planModels)) out.push("studio");
  return out;
}

/** What a route pick needs to know about this machine. */
export interface RouteContext {
  signedIn: Record<SignInId, boolean>;
  coverage: SignInCoverage;
  hasKey: (vendor: KeyProviderId) => boolean;
  /** Whether a custom endpoint by this id exists. */
  hasEndpoint: (id: string) => boolean;
  order: RouteOrder;
}

/**
 * How a model runs now. A custom endpoint's model runs on that endpoint. A
 * named vendor's runs on the first connected route by the route order: its
 * sign-ins then its key, or its key then its sign-ins. Nothing connected: null.
 */
export function pickRoute(vendor: VendorId, model: string, c: RouteContext): ModelRoute {
  const endpoint = endpointIdOf(vendor);
  if (endpoint !== null) return c.hasEndpoint(endpoint) ? "endpoint" : null;
  if (!KEY_PROVIDER_IDS.includes(vendor as KeyProviderId)) return null;
  const v = vendor as KeyProviderId;
  return routesInOrder(signInsFor(v, model, c.coverage), c.order).find((r) => (r === "key" ? c.hasKey(v) : c.signedIn[r])) ?? null;
}

/**
 * The model to run while the user has picked none: the stored one when
 * something runs it, else the first model of the first vendor something on
 * this machine runs (a sign-in, a key, or a custom endpoint), else null. No
 * vendor is preferred: the user's connections decide.
 */
export function firstRunnable(stored: { provider: VendorId; model: string }, c: RouteContext, endpoints: ReadonlyArray<Pick<CustomEndpoint, "id" | "models">> = []): { provider: VendorId; model: string } | null {
  if (pickRoute(stored.provider, stored.model, c)) return null;
  for (const v of KEY_PROVIDER_IDS) {
    // A ChatGPT sign-in names the models it runs; any other route runs the vendor's list.
    const list = v === "openai" && c.coverage.chatgptModels?.length ? c.coverage.chatgptModels : DEFAULT_MODELS[v];
    const m = list.find((x) => pickRoute(v, x.id, c));
    if (m) return { provider: v, model: m.id };
  }
  for (const e of endpoints) {
    if (e.models.length && c.hasEndpoint(e.id)) return { provider: endpointVendor(e.id), model: e.models[0].id };
  }
  return null;
}

/** A custom endpoint as the picker lists it: its models, run by the endpoint itself. */
export function endpointCatalog(e: CustomEndpoint): ModelCatalog["providers"][number] {
  return {
    id: endpointVendor(e.id),
    name: e.name,
    connected: true,
    source: e.models.some((m) => !m.typed) ? "live" : "typed",
    endpoint: { id: e.id, ...(e.listError ? { listError: e.listError } : {}) },
    models: e.models.map((m) => (m.contextWindow ? { id: m.id, name: m.id, signIns: [], contextWindow: m.contextWindow } : withWindow({ id: m.id, name: m.id, signIns: [] }))),
  };
}

/** A model as the picker lists it, with its window when a model list stated one. */
function withWindow(m: ModelOption): ModelOption {
  const w = knownWindow(m.id);
  return w ? { ...m, contextWindow: w } : m;
}

export class ModelCatalogSource {
  private readonly cache = new Map<string, { at: number; models: Listed[] }>();

  constructor(private readonly keyOf: (p: KeyProviderId) => string | null) {}

  async catalog(signedIn: Record<SignInId, boolean>, coverage: SignInCoverage, extra: { endpoints?: CustomEndpoint[]; routeOrder?: RouteOrder } = {}): Promise<ModelCatalog> {
    const providers: ModelCatalog["providers"] = [];
    for (const p of KEY_PROVIDER_IDS) {
      const key = this.keyOf(p);
      let models: Listed[] | null = null;
      if (key) {
        // Keyed on the key's tail, so a changed key is asked again.
        const id = `${p}:${key.slice(-6)}`;
        const hit = this.cache.get(id);
        if (hit && Date.now() - hit.at < TTL_MS) models = hit.models;
        else {
          models = await listLive(p, key).catch(() => null);
          if (models && models.length) this.cache.set(id, { at: Date.now(), models });
        }
      }
      // A ChatGPT sign-in names the OpenAI models it can run; that list leads.
      if (p === "openai" && coverage.chatgptModels?.length) models = coverage.chatgptModels.map((m) => ({ ...m, name: shortName(m.name) }));
      // A Claude sign-in runs the models its runtime lists; beside a key's own list, the ones that list leaves out.
      if (p === "anthropic" && coverage.claudeModels?.length) {
        const keyed = models ?? [];
        models = [...keyed, ...coverage.claudeModels.filter((m) => !keyed.some((x) => x.id === m.id))];
      }
      const live = !!models && models.length > 0;
      const list = live ? models! : DEFAULT_MODELS[p];
      // A plan model the vendor's list does not name still belongs in the picker.
      const extra = live && p === "anthropic"
        ? DEFAULT_MODELS.anthropic.filter((m) => coverage.planModels.includes(m.id) && !list.some((x) => x.id === m.id))
        : [];
      providers.push({
        id: p,
        name: PROVIDERS[p].name,
        connected: !!key,
        source: live ? "live" : "default",
        models: [...list, ...extra].map((m) => withWindow({ ...m, signIns: signInsFor(p, m.id, coverage) })),
      });
    }
    // Custom endpoints follow the named vendors, in the order they were added.
    for (const e of extra.endpoints ?? []) providers.push(endpointCatalog(e));
    return { signedIn, routeOrder: extra.routeOrder ?? DEFAULT_ROUTE_ORDER, providers };
  }
}

/** A model as Models & accounts names it: its vendor, then its name. */
export function fullModelName(id: string): string {
  for (const [vendor, list] of Object.entries(DEFAULT_MODELS)) for (const m of list) if (m.id === id) return `${PROVIDERS[vendor as KeyProviderId].name} ${m.name}`;
  const claude = claudeName(id);
  return claude ? `${PROVIDERS.anthropic.name} ${claude}` : id;
}

/** A model's display name, or its id when neither Studio's list nor the id gives one. */
export function modelName(id: string): string {
  for (const list of Object.values(DEFAULT_MODELS)) for (const m of list) if (m.id === id) return m.name;
  return claudeName(id) ?? id;
}
