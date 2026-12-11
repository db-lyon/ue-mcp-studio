/**
 * How a model runs, in words the model picker, the Models table and the
 * sign-in rows share: the route it would take now, and that route's name.
 */
import { routesInOrder, type ModelCatalog, type ModelOption, type SessionModel, type SignInId, type StudioSettings, type VendorId } from "@ue-mcp-studio/shared";

type Vendor = ModelCatalog["providers"][number];
export type Via = SignInId | "key" | "endpoint";

/**
 * How a model would run now: a custom endpoint's on that endpoint; a named
 * vendor's on the first connected sign-in or key by the route order; else nothing.
 */
export function runsVia(catalog: ModelCatalog, vendor: Vendor, m: ModelOption): Via | null {
  if (vendor.endpoint) return "endpoint";
  return routesInOrder(m.signIns, catalog.routeOrder).find((r) => (r === "key" ? vendor.connected : catalog.signedIn[r])) ?? null;
}

/** One name per route, the same in the picker, the Models table and the sign-in rows. */
export const VIA_LABEL: Record<SignInId | "key", string> = { chatgpt: "ChatGPT sign-in", claude: "Claude sign-in", studio: "Studio plan", key: "key" };

/** A route's name beside a model: a key and an endpoint by their vendor's name. */
export function viaName(via: Via, vendorName: string): string {
  return via === "endpoint" ? vendorName : via === "key" ? `${vendorName} key` : VIA_LABEL[via];
}

/** A model in the catalog by its vendor and id. */
export function findModel(catalog: ModelCatalog | null, vendor: VendorId, model: string): { vendor: Vendor; model: ModelOption } | null {
  const v = catalog?.providers.find((p) => p.id === vendor);
  const m = v?.models.find((x) => x.id === model);
  return v && m ? { vendor: v, model: m } : null;
}

/** Under Settings > Agents > Main agent, on both clients: what that model is now that each session keeps its own. */
export const DEFAULT_MODEL_NOTE = "New sessions start on this model. The model picker in the chat changes only the open session's model.";

/** Under the Worker's model in Settings > Agents. */
export const WORKER_NOTE = "Studio's built-in subagent. It runs on the main agent's model unless you pick another. A model of another vendor runs on its own sign-in or key, so its use counts against that plan.";

/** Under the Worker's model choices in Settings > Agents, on both clients (#678). */
export const WORKER_CHOICES_HELP = "Models the agent may pick for one subagent, such as a cheaper one for a bounded job. Without any, every subagent runs on the worker model.";

/** Under the Worker's scope in Settings > Agents, on both clients (#678). */
export const WORKER_SCOPE_HELP = "Files only: subagents get the shell and the project's files but no editor tools, so only the main agent changes the editor. With Editor and files the agent chooses per subagent.";

/** The Worker's scope choices, on both clients (#678). */
export const WORKER_SCOPE_OPTIONS: ReadonlyArray<{ id: "full" | "files"; name: string }> = [
  { id: "full", name: "Editor and files" },
  { id: "files", name: "Files only" },
];

/** The worker model choices with one added, each model once. */
export function withWorkerChoice<T extends { provider: string; model: string }>(list: readonly T[], add: T): T[] {
  return list.some((c) => c.provider === add.provider && c.model === add.model) ? [...list] : [...list, add];
}

/**
 * The settings the composer's model picker shows for a session (#553): its own
 * model, and how that runs by the catalog (none until the catalog is read), or
 * the Settings default while it has none.
 */
export function sessionSettings(settings: StudioSettings, choice: SessionModel | null | undefined, catalog: ModelCatalog | null): StudioSettings {
  if (!choice || (choice.provider === settings.provider && choice.model === settings.model)) return settings;
  const found = findModel(catalog, choice.provider, choice.model);
  return { ...settings, provider: choice.provider, model: choice.model, route: catalog && found ? runsVia(catalog, found.vendor, found.model) : null };
}

/** What a model nothing connected can run says beside it on a paired device, where sign-ins and keys cannot be added. */
export const CONNECT_ON_COMPUTER = "Connect on your computer";

/**
 * The word beside a model nothing connected runs: "sign in" or "connect" on
 * the computer; on a paired device, which cannot add either, CONNECT_ON_COMPUTER.
 */
export function lockedVia(m: Pick<ModelOption, "signIns">, remote: boolean): string {
  if (remote) return CONNECT_ON_COMPUTER;
  return m.signIns.length ? "sign in" : "connect";
}
