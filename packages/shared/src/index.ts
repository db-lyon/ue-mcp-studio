/**
 * Types the Studio agent and UI share. The daemon's own types come from
 * `ue-mcp/daemon`; these are Studio's routes on top of it.
 */

/** Name the agent registers its routes under: /v1/ext/studio/... */
export const EXTENSION_NAME = "studio";

import type { TimelineMark, TurnReview } from "./review.js";
import type { FlowRunState, FlowStepProgress } from "./flows.js";
import type { Approvals } from "./composer.js";
import type { CardEntry } from "@ue-mcp-studio/extension-api";
import type { CompactionRecord, ContextUsage, SessionSpend } from "./context.js";
import type { SessionAgent, WorkingFacts } from "./agents.js";
import type { ReplyImageInfo } from "./files.js";
import type { AskCard } from "./ask-user.js";

/** GET /v1/ext/studio/about */
export interface StudioAbout {
  agentVersion: string;
  daemonVersion: string;
  /** Version of the UI bundle the daemon is serving, or null. */
  uiVersion: string | null;
  projectDir: string;
  /** The name the relay lists this project under: "<project> on <computer>". Absent from an older agent. */
  name?: string;
  /** The extension API versions this Studio offers. Absent from an older agent. */
  extensionApi?: { agent: number; ui: number };
}

/** GET and PUT /v1/ext/studio/config: ue-mcp.yml as text. */
export interface StudioConfigFile {
  path: string;
  exists: boolean;
  text: string;
}

/** Model vendors: each model belongs to one, and each can take the user's own API key. */
export type KeyProviderId = "anthropic" | "openai" | "google";
export const KEY_PROVIDER_IDS: readonly KeyProviderId[] = ["anthropic", "openai", "google"];

/**
 * Accounts the user signs in to instead of pasting a key. Claude runs Claude
 * models on the user's Claude plan through the Agent SDK's runtime and its own
 * sign-in; Studio runs the models its plan includes. A sign-in is the default way to run
 * a model; a vendor key is the fallback.
 */
export type SignInId = "chatgpt" | "claude" | "studio";
export const SIGN_IN_IDS: readonly SignInId[] = ["chatgpt", "claude", "studio"];

/**
 * One of a sign-in plan's usage limits as its service last reported it: the
 * share used (0-100, null when it was not said) and when it resets (ms since
 * the epoch, null when it was not said). `rejected` once the limit stopped a
 * request.
 */
export interface PlanWindow {
  /** The service's name for the window: five_hour, seven_day, seven_day_opus, primary, secondary, ... */
  kind: string;
  used: number | null;
  resetsAt: number | null;
  /** The window's length in minutes, when the service says it. */
  minutes?: number;
  rejected?: boolean;
}

/** A sign-in's plan usage, read off its replies: only what the service sent, with when it was read. */
export interface PlanUsage {
  signIn: "claude" | "chatgpt";
  windows: PlanWindow[];
  /** When the last reading arrived, ms since the epoch. */
  at: number;
}

/**
 * A signed-in plan whose usage Studio reads from headers it has not yet seen on
 * a live reply since the daemon started (#676): the ChatGPT x-codex-* headers
 * are read in their documented shape, so until a reply carries them the panel
 * says the reading is unconfirmed instead of promising one.
 */
export interface PlanUnverified {
  signIn: "chatgpt";
  /** When the last reply on this sign-in arrived without the headers, ms since the epoch; null when no reply has arrived yet. */
  lastReplyAt: number | null;
}

/**
 * One local day's requests on one API key or custom endpoint (#676): the
 * tokens the provider reported, the cost where the provider reported one, and
 * apart from it an estimate at list prices for the requests it did not price.
 */
export interface KeySpendDay {
  /** The local day, YYYY-MM-DD. */
  day: string;
  /** The key's vendor ("anthropic", "openai", "google") or the endpoint's vendor id ("endpoint:<id>"). */
  key: string;
  /** The key's name as Settings shows it ("Anthropic key", an endpoint's name), in the plan-usage answer. */
  name?: string;
  input: number;
  cacheRead: number;
  cacheWrite: number;
  output: number;
  requests: number;
  /** The sum of the costs the provider reported, in USD; absent when no request that day came with one. */
  reportedUsd?: number;
  /** How many of the requests came with a reported cost. */
  reportedRequests: number;
  /** The requests without a reported cost at the vendor's list prices, in USD: an estimate, absent when Studio has no prices for the model. */
  estimatedUsd?: number;
}

/** Whether the panel offers the Studio plan sign-in. Off: it is hidden everywhere. */
export const STUDIO_PLAN_AVAILABLE = false;

/**
 * Whether Claude models may run on the user's Claude Code login. Studio has no
 * Claude sign-in of its own: the user runs `claude /login`. Off: Claude models
 * run on a key only, and the release bundle leaves out the Agent SDK.
 */
export const CLAUDE_SIGN_IN_AVAILABLE = true;

/** The sign-ins the panel offers now. */
export const OFFERED_SIGN_INS: readonly SignInId[] = SIGN_IN_IDS.filter((s) => (s !== "studio" || STUDIO_PLAN_AVAILABLE) && (s !== "claude" || CLAUDE_SIGN_IN_AVAILABLE));

/**
 * A model's vendor: one of the named vendors, or a custom OpenAI-compatible
 * endpoint the user added, as `endpoint:<id>`.
 */
export type EndpointVendorId = `endpoint:${string}`;
export type VendorId = KeyProviderId | EndpointVendorId;

/** The vendor id a custom endpoint's models carry. */
export const endpointVendor = (id: string): EndpointVendorId => `endpoint:${id}`;
/** A custom endpoint's id from its vendor id, or null for a named vendor. */
export const endpointIdOf = (vendor: string): string | null => (vendor.startsWith("endpoint:") && vendor.length > 9 ? vendor.slice(9) : null);
/** What an endpoint id may be: lowercase letters, digits and hyphens, so it never holds the vendor separator. */
export const ENDPOINT_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
export const isVendorId = (v: unknown): v is VendorId =>
  typeof v === "string" && (KEY_PROVIDER_IDS.includes(v as KeyProviderId) || ENDPOINT_ID.test(endpointIdOf(v) ?? ""));

/**
 * Which route runs a model several can run: a sign-in before the vendor's
 * key (the plan is already paid for), or the key first.
 */
export type RouteOrder = "signins-first" | "keys-first";
export const ROUTE_ORDERS: readonly RouteOrder[] = ["signins-first", "keys-first"];
export const DEFAULT_ROUTE_ORDER: RouteOrder = "signins-first";

export type ProviderId = SignInId | KeyProviderId;
export const PROVIDER_IDS: readonly ProviderId[] = [...SIGN_IN_IDS, ...KEY_PROVIDER_IDS];

export interface ProviderInfo {
  id: ProviderId;
  name: string;
  /** For vendors: what the key looks like and where to get one. */
  keyPlaceholder?: string;
  keyUrl?: string;
}

export const PROVIDERS: Record<ProviderId, ProviderInfo> = {
  chatgpt: { id: "chatgpt", name: "ChatGPT" },
  claude: { id: "claude", name: "Claude subscription" },
  studio: { id: "studio", name: "Studio" },
  anthropic: { id: "anthropic", name: "Anthropic", keyPlaceholder: "sk-ant-...", keyUrl: "https://console.anthropic.com/settings/keys" },
  openai: { id: "openai", name: "OpenAI", keyPlaceholder: "sk-...", keyUrl: "https://platform.openai.com/api-keys" },
  google: { id: "google", name: "Google", keyPlaceholder: "AIza...", keyUrl: "https://aistudio.google.com/apikey" },
};

/** How the UI looks: the ue-mcp.com look, a light variant, or the editor's own colors. */
export type StudioTheme = "ue-mcp" | "editor-orange" | "editor";
export const STUDIO_THEMES: readonly StudioTheme[] = ["ue-mcp", "editor-orange", "editor"];

/** How long the model reasons before it answers. A vendor without a level takes its nearest one. */
export type Effort = "low" | "medium" | "high" | "xhigh" | "max";
export const EFFORTS: readonly Effort[] = ["low", "medium", "high", "xhigh", "max"];
export const EFFORT_NAMES: Record<Effort, string> = { low: "Low", medium: "Medium", high: "High", xhigh: "Extra high", max: "Max" };

/** When the agent hands work to subagents: never (no agent tool at all), only when the user asks, or whenever the work splits. */
export type SubagentMode = "off" | "asked" | "automatic";
export const SUBAGENT_MODES: readonly SubagentMode[] = ["off", "asked", "automatic"];

/** What a worker may reach: everything, or the project's files with no editor tool (#678). */
export type WorkerScope = "full" | "files";
export const WORKER_SCOPES: readonly WorkerScope[] = ["full", "files"];

/** The longest side of an image the model is sent, by name. */
export type ImageSize = "full" | "standard" | "small";
export const IMAGE_EDGES: Record<ImageSize, number> = { full: 2000, standard: 1568, small: 1024 };

/** The most subagents a turn may run at once, short of no limit. */
export const MAX_SUBAGENTS_PER_TURN = 16;
/** Concurrency with no limit: every subagent starts at once, none queued. */
export const UNLIMITED_SUBAGENTS = -1;

/** How much a turn may spend, and on what. Settings > Agent > Usage. */
export interface UsageSettings {
  subagents: SubagentMode;
  /** The model subagents run on, of the main model's vendor; null runs them on the main model. */
  subagentModel: { provider: KeyProviderId; model: string } | null;
  /** How long subagents reason; null for the main effort. */
  subagentEffort: Effort | null;
  /** Models the agent may name for one subagent in its agent call, beside the worker model; each runs on its own sign-in or key (#678). */
  workerChoices: Array<{ provider: KeyProviderId; model: string }>;
  /** What Studio's worker may reach: the editor and the project's files, or the files only, never the editor (#678). */
  workerScope: WorkerScope;
  /** How many subagents a turn runs at once, more waiting until running ones finish; -1 for no limit. */
  subagentsPerTurn: number;
  /** Put the project's CLAUDE.md in the agent's instructions, as a terminal client does. */
  projectInstructions: boolean;
  imageSize: ImageSize;
}

export const DEFAULT_USAGE: UsageSettings = {
  subagents: "asked",
  subagentModel: null,
  subagentEffort: null,
  workerChoices: [],
  workerScope: "full",
  subagentsPerTurn: 4,
  projectInstructions: true,
  imageSize: "standard",
};

/** GET /v1/ext/studio/settings. Secrets are reported by presence only, never returned. */
export interface StudioSettings {
  /** The selected model and its vendor. */
  provider: VendorId;
  model: string;
  /** How the selected model runs now, or null when nothing that can run it is connected. */
  route: ModelRoute;
  /** Which route runs a model that a sign-in and a key can both run. */
  routeOrder: RouteOrder;
  effort: Effort;
  gatewayUrl: string;
  theme: StudioTheme;
  /** Ask the user before the agent runs a command or edits a file: true when either approval row asks. Kept for an older panel. */
  askBeforeChanges: boolean;
  /** What each kind of action does first, in Approvals & review. */
  approvals: Approvals;
  /** "Allow in project" also covers the engine's folder (#551). Absent from an older agent: off. */
  engineInProject?: boolean;
  /** The project's Engine folder as Studio found it, or null when it could not. Absent from an older agent. */
  engineDir?: string | null;
  /** Checkpoint each turn and show what it changed, for sessions that have not set their own (per-turn review). */
  reviewTurns: boolean;
  /** The height dragged on the chat composer's divider, in pixels, or null for the default. */
  composerHeight: number | null;
  /** When an editor dialog needs an answer. */
  dialogPolicy: DialogPolicy;
  usage: UsageSettings;
  /** Which sign-ins are done and which vendor keys are saved. */
  connected: Record<ProviderId, boolean>;
  /** How many custom endpoints are set up. Absent from an older agent. */
  endpoints?: number;
  /**
   * The Studio account's login, when signed in. `email` and `github` (the
   * GitHub login) are its ways to sign in, null when not set up; absent from
   * an agent from before email sign-in and for a `ue-mcp login` account.
   */
  account: { login: string; via: "studio" | "ue-mcp-login"; email?: string | null; github?: string | null } | null;
  /**
   * Who the Claude and ChatGPT sign-ins are signed in as: the account's
   * email, with a Claude organization's name when it is not the personal one.
   * Absent where the sign-in did not say, and from an older agent.
   */
  signInAccounts?: Partial<Record<"claude" | "chatgpt", string>>;
  /** Experimental features switched on in Settings > General. Absent from an older agent: all off. */
  experiments?: StudioExperiments;
}

/** Experimental features, each off unless switched on. */
export interface StudioExperiments {
  /** The Playtest Hub: goals, checks, run history and the queue, on the Playtests tab. */
  playtestHub: boolean;
}

/** Whether anything on this machine can run a model: a sign-in, a key or a custom endpoint. */
export const anythingConnected = (s: Pick<StudioSettings, "connected" | "endpoints">): boolean =>
  Object.values(s.connected ?? {}).some(Boolean) || (s.endpoints ?? 0) > 0;

/** PUT /v1/ext/studio/settings. An absent secret is left as it is; an empty string clears it. */
export interface StudioSettingsUpdate {
  provider?: VendorId;
  model?: string;
  routeOrder?: RouteOrder;
  effort?: Effort;
  gatewayUrl?: string;
  theme?: StudioTheme;
  /** The old switch: sets the shell and file rows together. */
  askBeforeChanges?: boolean;
  approvals?: Partial<Approvals>;
  engineInProject?: boolean;
  reviewTurns?: boolean;
  composerHeight?: number | null;
  dialogPolicy?: DialogPolicy;
  /** The fields given change; the rest stay. */
  usage?: Partial<UsageSettings>;
  keys?: Partial<Record<KeyProviderId, string>>;
  signOut?: SignInId;
  /** The fields given change; the rest stay. */
  experiments?: Partial<StudioExperiments>;
}

/** How a model runs: a sign-in, the vendor key, or the custom endpoint that serves it. */
export type ModelRoute = SignInId | "key" | "endpoint" | null;

export interface ModelOption {
  id: string;
  name: string;
  /** The sign-ins that can run this model, in the order they are preferred. */
  signIns: SignInId[];
  /** Its context window in tokens, when the vendor's list says. */
  contextWindow?: number;
}

/** The routes that can run a vendor's model, in the order they are tried: its sign-ins and its key, by the route order. */
export function routesInOrder(signIns: readonly SignInId[], order: RouteOrder = DEFAULT_ROUTE_ORDER): Array<SignInId | "key"> {
  return order === "keys-first" ? ["key", ...signIns] : [...signIns, "key"];
}

/** GET /v1/ext/studio/models: every vendor's models, each listed once, for the picker. */
export interface ModelCatalog {
  /** Which sign-ins are done. */
  signedIn: Record<SignInId, boolean>;
  /** Which route runs a model a sign-in and a key can both run. Absent from an older agent: sign-ins first. */
  routeOrder?: RouteOrder;
  providers: Array<{
    id: VendorId;
    name: string;
    /** The user's own key is saved; for a custom endpoint, always true, since it runs its models itself. */
    connected: boolean;
    /** live: listed by the vendor for this key; default: a starting list until a key is saved; typed: a custom endpoint's models as the user typed them. */
    source: "live" | "default" | "typed";
    /** Set for a custom endpoint. */
    /** A custom endpoint, and why its model list could not be read when it could not. */
    endpoint?: { id: string; listError?: string };
    models: ModelOption[];
  }>;
}

/** A custom endpoint's model: listed by its /models or typed. */
export interface EndpointModel {
  id: string;
  /** Typed by the user rather than listed by the endpoint; kept when the list is read again. */
  typed?: boolean;
  /** The context window its /models stated, kept so a restart does not lose it. */
  contextWindow?: number;
}

/** GET /v1/ext/studio/endpoints: a custom OpenAI-compatible endpoint, its key by presence only. */
export interface CustomEndpoint {
  id: string;
  name: string;
  /** The base URL its /chat/completions and /models hang off, without a trailing slash. */
  baseUrl: string;
  hasKey: boolean;
  models: EndpointModel[];
  /** When its /models was last read, and why that failed when it did. */
  listedAt: string | null;
  listError: string | null;
}

/** POST /endpoints and PUT /endpoints/:id. An absent field stays; an empty key clears it. */
export interface CustomEndpointInput {
  name?: string;
  baseUrl?: string;
  key?: string;
  /** Replaces the typed models; listed models stay listed. */
  models?: EndpointModel[];
}

/** GET /v1/ext/studio/endpoints */
export interface CustomEndpointList {
  endpoints: CustomEndpoint[];
}

/** GET and POST /v1/ext/studio/signin/:id: signing in to Studio from the panel. */
export type StudioSignIn =
  /** `terminal`: a sign-in Studio does not run, only names the command for. */
  | { state: "idle"; terminal?: string }
  /**
   * Open `url` to sign in; a device-code sign-in also shows `userCode` to enter there.
   * No `url`: the sign-in opened the browser itself, and `terminal` is the command that does it from a terminal instead.
   */
  | { state: "pending"; url?: string; userCode?: string; terminal?: string; expiresAt: string }
  | { state: "done"; login: string }
  | { state: "error"; error: string; terminal?: string };

export type TurnStatus = "idle" | "running" | "waiting" | "stopped" | "error";

/** A tool call the agent made, as the UI lists it. */
export interface ToolCallRecord {
  id: string;
  name: string;
  input: unknown;
  /**
   * unknown: the editor went away while it ran, so whether it took effect is
   * not known. stopped: the user stopped it (a whole turn, or one subagent).
   * declined: the user did not allow it, so it never ran.
   */
  outcome: "pending" | "done" | "error" | "unknown" | "stopped" | "declined";
  /** A subagent waiting for one of the turn's running subagents to finish before it starts. */
  queued?: boolean;
  result?: string;
  /** Set instead of `result` when a long one was left out of the session: its length, fetched with GET /sessions/:id/calls/:callId/result. */
  resultSize?: number;
  /** The images the model was shown with the result, kept as the session's files. */
  images?: Attachment[];
  /** The approved plan's step being worked on when the call started, as an index (#21): a subagent links back to it. */
  planStep?: number;
  startedAt: string;
  endedAt?: string;
}

/** Something the session changed, tracked so a crash can be reconciled against disk. */
export interface TouchedItem {
  kind: "asset" | "actor";
  path: string;
  saved: boolean;
}

/** A transcript entry the UI renders. */
/**
 * One line of the conversation. `parent` is the id of the agent call whose
 * subagent wrote it; the main agent's entries have none.
 */
/** A file the user dropped or pasted into a message. */
export interface Attachment {
  id: string;
  name: string;
  /** MIME type, as the browser reported it. */
  type: string;
  size: number;
}

/** POST /v1/ext/studio/sessions/:id/attachments: one file, its bytes as base64. */
export interface AttachmentUpload {
  name: string;
  type: string;
  data: string;
  /**
   * One part of a file sent in several, in order: a paired device's request
   * body is capped (MAX_REQUEST_BYTES), so a larger file goes up in parts.
   * Every part but the last answers 202 with no attachment; the last answers
   * with the whole file's.
   */
  part?: { id: string; index: number; last: boolean };
}

/** The most raw bytes one upload part carries: within MAX_REQUEST_BYTES once base64 and JSON. */
export const ATTACHMENT_PART_BYTES = 4 * 1024 * 1024;

/** The largest file the agent keeps, sent in parts of ATTACHMENT_PART_BYTES and written to disk as they arrive. */
export const MAX_ATTACHMENT_BYTES = 2 * 1024 * 1024 * 1024;

/** What became of a message the user wrote in a subagent's thread. */
export type MessageDelivery = "waiting" | "read" | "main";

export type TranscriptEntry = (
  /**
   * With a parent: a message the user sent that subagent from its thread.
   * delivery, on such a message, where the daemon can tell: waiting for the subagent's next step, read by it, or sent to the main agent
   * because the subagent ended before it read it. Absent: from a Studio that did not track it, or a subagent that cannot confirm it read one.
   */
  | { kind: "user"; text: string; at: string; attachments?: Attachment[]; source?: number; delivery?: MessageDelivery; /** The session's mode when it was sent; absent in Agent mode (#20). */ mode?: SessionMode }
  /**
   * images: what the daemon read of each project image the text shows, by its path as
   * replyImagePaths gives it. Absent from a Studio older than 0.1.35-beta.31, and for
   * an image the daemon could not read.
   */
  | { kind: "assistant"; text: string; at: string; images?: Record<string, ReplyImageInfo> }
  | { kind: "tool"; call: ToolCallRecord }
  | { kind: "note"; text: string; at: string }
  /** The model's thinking before a reply or call, kept so the card stays after the turn; seconds: how long it ran. */
  | { kind: "thinking"; text: string; at: string; seconds?: number }
  | { kind: "dialog"; dialog: EditorDialog }
  /** What a turn changed in the project, with Keep or Revert per item: per-turn review. Main thread only. */
  | { kind: "review"; review: TurnReview }
  /**
   * A /flow: the flow, the params it was run with, each step as the flow.*
   * events report it, and the run's summary and errors once it has ended.
   */
  | { kind: "flow"; name: string; params: Record<string, unknown>; state: FlowRunState; steps: FlowStepProgress[]; summary?: string; errors?: string[]; duration?: number; at: string }
  /** A card an extension posted: kept in the transcript only, drawn by its chat.card contribution, never sent to a model. */
  | CardEntry
  /** The conversation was compacted here: what the agent sees from now on is the summary. A subagent's carries its parent. */
  | ({ kind: "compaction"; at: string } & CompactionRecord)
) & { parent?: string };

export interface SessionSummary {
  id: string;
  title: string;
  status: TurnStatus;
  createdAt: string;
  updatedAt: string;
  /** Why a waiting turn is waiting. */
  waitingCause: string | null;
  /** Hidden from the session list until restored. */
  archived: boolean;
  /** The session's subagents: how many there are, and how many are still running. */
  agents: { total: number; running: number };
  /** Tool calls waiting for the user to allow or deny them. */
  awaiting: number;
  /** The model of its last turn, by name. */
  model?: string;
  /** How that model was reached: a sign-in or a key. */
  route?: string;
}

/**
 * A message waiting for the running turn to end. POST .../queue adds one,
 * PUT and DELETE .../queue/:qid change or remove it before it is sent.
 */
export interface QueuedMessage {
  id: string;
  text: string;
  /** The session's files it carries, as on a sent message. */
  attachments: Attachment[];
  at: string;
  /** Written in the thread of this agent call's subagent after it had finished: the main agent is told so. */
  about?: string;
}

/** A session's own model: its vendor (or custom endpoint) and model id. PUT /sessions/:id/model takes one, or null. */
export interface SessionModel {
  provider: VendorId;
  model: string;
}

/** PUT /v1/ext/studio/sessions/:id: rename, archive or restore. */
export interface SessionUpdate {
  title?: string;
  archived?: boolean;
}

export interface SessionDetail extends SessionSummary {
  transcript: TranscriptEntry[];
  /**
   * The index in the session's transcript of `transcript[0]`, when a client
   * holds only its newest entries (asked for with `tail`). Absent or 0: whole.
   */
  from?: number;
  /**
   * Worked out by the daemon from the whole transcript and sent with every
   * answer (whole, page or delta), so a client holding a page shows what one
   * holding everything shows; the only source clients use for these. Absent
   * from a daemon older than 0.1.35-beta.24.
   */
  /** Every subagent of the session, in the order they started, with its state and current step. */
  subagents?: SessionAgent[];
  /** The working line's facts: when the turn started and the main agent's running call. */
  working?: WorkingFacts;
  /** The main conversation is being compacted now. */
  compacting?: boolean;
  touched: TouchedItem[];
  draft: string;
  /** The subagent threads the user has opened. */
  seen: string[];
  /** Finished subagents the user dismissed from the thread list, by agent call id. */
  dismissed: string[];
  /** Messages written while a turn ran, sent one by one, in order, as each turn ends. */
  queue: QueuedMessage[];
  /**
   * The main agent takes a message now, on any route: its subagents are
   * working and it waits only on them, or its reply ended while they work on.
   * A message sent now goes to it at once, and the subagents keep working.
   */
  mainFree?: boolean;
  error: string | null;
  /** Tool calls waiting for the user, oldest first. */
  approvals: ApprovalRequest[];
  /** The latest turn, from its tool calls: what the composer's pills are made from. */
  turn?: TurnFacts;
  /** This session's review switch; absent or null follows Settings > Approvals & review. */
  review?: boolean | null;
  /**
   * The session's own model (#553), set by the composer's picker or taken from
   * the Settings default as its first turn starts. Absent or null: it has none
   * yet and runs on the default. Absent from a daemon older than this field.
   */
  choice?: SessionModel | null;
  /** Agent changes things; Ask only reads (#20); Plan reads and proposes a plan (#21). Absent from an older agent: Agent. */
  mode?: SessionMode;
  /** The plan proposed in Plan mode, then carried out with its steps ticked (#21). Null or absent: none. */
  plan?: SessionPlan | null;
  /** The session's checkpoints, oldest first: each reviewed turn, restore and playtest loop attempt. */
  timeline?: TimelineMark[];
  /** Input and output tokens each agent spent this session: "main", or a subagent's agent call id. */
  tokens?: Record<string, number>;
  /** Each agent's current context, by its latest request: "main", or a subagent's agent call id. */
  context?: Record<string, ContextUsage>;
  /** What the session spent, every agent and request together. */
  totals?: SessionSpend;
}

/**
 * GET /sessions/:id?sync=1[&have=<hashes>][&tail=<n>[&before=<i>]]: the detail
 * with long tool results left out, and a hash per transcript entry (always for
 * the whole transcript). Without `have`, `transcript` is whole; with it,
 * `changed` holds only the entries whose hash differs and the transcript's new
 * length. Without `have` but with `tail`, `transcript` is only the `tail`
 * entries ending before index `before` (the end when absent), `from` is the
 * index of the first, and `total` the transcript's length.
 */
export interface SessionSync extends Omit<SessionDetail, "transcript"> {
  hashes: string;
  transcript?: TranscriptEntry[];
  /** With `tail`: how many entries the whole transcript has. */
  total?: number;
  changed?: { length: number; entries: Array<[number, TranscriptEntry]> };
  /** The session's op (studio.session.ops) this answer is current with; absent from a daemon that sends no ops. */
  opsSeq?: number;
}

/**
 * studio.session.ops: what one saved change of a session did, in order per
 * session. A client holding the answer of op `seq - 1` (or newer) applies it:
 * the transcript is cut or grown to `length`, each changed entry is set at its
 * index (as the sync sends it, with its hash), and each changed top-level
 * field of the detail is set (`removed`: fields no longer present). `resync`:
 * the change was too large to send; read the session again.
 */
export interface SessionOps {
  sessionId: string;
  seq: number;
  length: number;
  entries: Array<[number, TranscriptEntry, number]>;
  head?: Partial<Omit<SessionDetail, "transcript">>;
  removed?: string[];
  resync?: true;
}

/**
 * What one turn did, from its tool calls alone. `start` is the transcript
 * index of the message that began it. `mutations` counts the calls that
 * changed something, as the tool layer classifies them (an editor call whose
 * answer reports a change, a command, a file write or edit); `targets` are the
 * assets and actors those calls named.
 */
export interface TurnFacts {
  start: number;
  mutations: number;
  targets: TouchedItem[];
  /** Subagents the turn has started. */
  agents?: number;
}

/** One line of a diff: kept, removed or added. A gap stands for unchanged lines left out. */
export type DiffLine = { op: " " | "-" | "+"; text: string } | { op: "gap"; count: number };

/** A command or a file change the agent wants to make, waiting for the user. */
export interface ApprovalRequest {
  id: string;
  /** The tool call it belongs to. */
  toolUseId: string;
  tool: "shell" | "write_file" | "edit_file" | "editor_restart" | "ue_mcp";
  /** The agent call of the subagent that asked, when a subagent did. */
  parent: string | null;
  /** That subagent's short task name. */
  subagent?: string;
  /** shell: the command and where it runs. */
  command?: string;
  cwd?: string;
  /** write_file and edit_file: the file, absolute, and the change. */
  path?: string;
  diff?: DiffLine[];
  /** write_file: the file does not exist yet. */
  creates?: boolean;
  /** editor_restart: what it does, and the reason the agent gave. */
  operation?: "restart" | "rebuild" | "stop" | "start";
  reason?: string;
  /** ue_mcp: the action that deletes or overwrites, and its arguments. */
  call?: { category: string; method: string; args: Record<string, unknown> };
  /** Set when the rule is "Allow in project" and the call reaches outside it: why it asks, worded to follow "it". */
  outside?: string;
  at: string;
}

/** POST /v1/ext/studio/sessions/:id/approvals/:approvalId. session: allow this kind of call for the rest of the session. */
export type ApprovalDecision = "allow" | "session" | "deny";

/**
 * Event payloads the agent publishes. The daemon prefixes the extension name,
 * so `turn.delta` arrives as `studio.turn.delta`.
 */
export interface TurnDeltaEvent {
  sessionId: string;
  text: string;
}
/** studio.turn.thinking: the main agent's thinking, as what was added; `reset` when a new answer's thinking starts over. The transcript keeps it as a thinking entry when the answer lands. */
export interface TurnThinkingEvent {
  sessionId: string;
  text: string;
  reset?: boolean;
}
/** studio.tool.output: what a running call has printed since the last one (a shell command's output). */
export interface ToolOutputEvent {
  sessionId: string;
  callId: string;
  text: string;
}
export interface SessionChangedEvent {
  sessionId: string;
  status: TurnStatus;
  waitingCause: string | null;
}
export * from "./account.js";
export * from "./remote.js";

/** GET /v1/ext/studio/vcs: the project's source control, or null when it has none Studio can see. */
export interface VcsStatus {
  kind: "git" | "perforce" | "plastic" | "svn";
  /** Its product name, for display. */
  name: string;
  /** The branch, stream or workspace the project is on. */
  branch: string | null;
  /** More about where it is, such as the Perforce workspace of a stream. */
  detail?: string;
  /** Changed (Git, Plastic, Subversion) or opened (Perforce) files; null when the tool is not installed. */
  changes: number | null;
  /** Git only: commits ahead of and behind the upstream branch. */
  ahead?: number;
  behind?: number;
  root: string;
}

/** GET /v1/ext/studio/vcs/changes: one changed file. */
export interface VcsChange {
  path: string;
  status: "modified" | "added" | "deleted" | "renamed" | "untracked" | "conflicted";
  changelist?: string;
}

/** POST /v1/ext/studio/feedback: a report for Studio's GitHub tracker. */
export interface FeedbackReport {
  kind: "problem" | "idea";
  title: string;
  description: string;
  /** Add the installed versions, the engine, the OS and the model in use. Never keys or paths. */
  includeEnvironment: boolean;
}

/** Filed as an issue, or a prefilled new-issue link for the user to finish when it could not be. */
export type FeedbackResult =
  | { filed: true; url: string; number: number }
  | { filed: false; reason: string; link: string };

/** How many unchanged lines a diff keeps around each change. */
export const DIFF_CONTEXT = 3;

/**
 * A line diff of two texts, unchanged runs cut to DIFF_CONTEXT lines around
 * each change. Past a size where the table would be too large, it shows the
 * old text removed and the new one added.
 */
export function lineDiff(before: string, after: string, context = DIFF_CONTEXT): DiffLine[] {
  const lines = (t: string): string[] => {
    const l = t === "" ? [] : t.replace(/\r\n/g, "\n").split("\n");
    if (l[l.length - 1] === "") l.pop();
    return l;
  };
  const a = lines(before);
  const b = lines(after);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const ma = a.slice(start, endA);
  const mb = b.slice(start, endB);
  const mid: DiffLine[] = [];
  if (ma.length * mb.length > 4_000_000) {
    for (const t of ma) mid.push({ op: "-", text: t });
    for (const t of mb) mid.push({ op: "+", text: t });
  } else {
    // Longest common subsequence, walked from the front.
    const n = ma.length;
    const m = mb.length;
    const w = m + 1;
    const lcs = new Uint32Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        lcs[i * w + j] = ma[i] === mb[j] ? lcs[(i + 1) * w + j + 1] + 1 : Math.max(lcs[(i + 1) * w + j], lcs[i * w + j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && ma[i] === mb[j]) {
        mid.push({ op: " ", text: ma[i++] });
        j++;
      } else if (i < n && (j >= m || lcs[(i + 1) * w + j] >= lcs[i * w + j + 1])) {
        // Removed lines before added ones, as a diff reads.
        mid.push({ op: "-", text: ma[i++] });
      } else {
        mid.push({ op: "+", text: mb[j++] });
      }
    }
  }
  const all: DiffLine[] = [...a.slice(0, start).map((text) => ({ op: " " as const, text })), ...mid, ...a.slice(endA).map((text) => ({ op: " " as const, text }))];
  // Keep only the unchanged lines near a change.
  const near = new Array<boolean>(all.length).fill(false);
  all.forEach((l, k) => {
    if (l.op === " ") return;
    for (let x = Math.max(0, k - context); x <= Math.min(all.length - 1, k + context); x++) near[x] = true;
  });
  const out: DiffLine[] = [];
  let skipped = 0;
  all.forEach((l, k) => {
    if (near[k]) {
      if (skipped) out.push({ op: "gap", count: skipped });
      skipped = 0;
      out.push(l);
    } else skipped++;
  });
  if (skipped && out.length) out.push({ op: "gap", count: skipped });
  return out;
}

/** One ue-mcp call the editor is working on, as GET /v1/ext/studio/busy reports it. */
export interface BusyCall {
  id: number;
  category: string;
  action: string;
  /** Daemon clock, epoch ms. */
  startedAt: number;
  /** studio: Studio's agent made it; client: another MCP client did. */
  source: "studio" | "client";
  sessionId?: string;
  client?: string;
  /** The turn waiting on it was stopped; the editor finishes the call regardless. */
  stopped: boolean;
}

/**
 * An editor restart, rebuild, start or stop the daemon is running, and how the
 * last one ended when it did not bring the editor back: ue-mcp's own types.
 */
import type { EditorOperation, EditorOperationFailure } from "ue-mcp/daemon";
export type { EditorOperation, EditorOperationFailure };

/** GET /v1/ext/studio/busy, and the data of studio.busy.changed. `now` is the daemon's clock. */
export interface BusyState {
  now: number;
  calls: BusyCall[];
  /** The editor operation in progress, when there is one. */
  operation?: EditorOperation;
  /** The last operation's failure, until the editor connects or another operation starts. */
  failure?: EditorOperationFailure;
}

/** GET /v1/ext/studio/editor/log: the last lines of the editor's own log. No lines while it has none yet. */
export interface EditorLogTail {
  /** The log file read, or null when the project has none. */
  path: string | null;
  lines: string[];
  /** When the file was last written, as ISO time. */
  modifiedAt: string | null;
}

/** POST /v1/ext/studio/window: open Studio's own window for this project. */
export interface WindowRequest {
  /** The editor process the window follows. The connected editor's when not given. */
  editorPid?: number;
  /** Opened from the editor: the window closes when that editor exits. */
  fromEditor?: boolean;
  /** Switch to this mode and keep it for the project: over the editor's dock tab, or a window of its own. */
  mode?: "docked" | "window";
  /** Where the panel opens: a hash such as #/settings/general. */
  location?: string;
}

/** What POST /v1/ext/studio/window did: Studio's window, the system browser where there is none, or nothing. */
export interface WindowLaunch {
  opened: "window" | "browser" | "none";
  pid?: number;
  reason?: string;
}
export * from "./assets.js";

/**
 * When an editor dialog needs an answer, per project:
 *   wait   ask me and wait
 *   agent  ask me, then let the agent decide after `minutes`
 *   safe   ask me, then press the safe default (Cancel or Keep) after `minutes`
 */
export type DialogPolicy = { kind: "wait" } | { kind: "agent" | "safe"; minutes: number };
export const DEFAULT_DIALOG_POLICY: DialogPolicy = { kind: "agent", minutes: 2 };
/** The longest a policy waits before acting, in minutes. */
export const MAX_DIALOG_MINUTES = 120;

/** Seconds a destructive answer the agent chose waits, so the user can override it. */
export const DESTRUCTIVE_HOLD_SECONDS = 10;

/** Answers that discard work. In auto mode the agent's pick of one is held for a countdown. */
export function isDestructiveAnswer(button: string): boolean {
  return /^don['’]?t save\b|\bdelete\b|\bdiscard\b|\brevert\b/i.test(button.trim());
}

/** The button the safe-default policy presses: Cancel, or one that keeps things as they are. Null when there is none. */
export function safeButton(buttons: string[]): string | null {
  const t = buttons.map((b) => b.trim());
  return t.find((b) => /^cancel$/i.test(b))
    ?? t.find((b) => /^keep\b/i.test(b))
    ?? (t.length === 1 && /^(ok|close)$/i.test(t[0]) ? t[0] : null);
}

/**
 * One block of an editor dialog's body (ue-mcp's DialogBlock, restated so
 * Studio builds against older releases). A table's `checked` is each row's
 * checkbox state, null for a row without one, and `items` the row's index in
 * the dialog's `items`, which a press ticks.
 */
export type DialogBlock =
  | { type: "paragraph"; text: string }
  | { type: "table"; columns: string[]; rows: string[][]; checked?: Array<boolean | null>; items?: Array<number | null> };

/**
 * A dialog's input as one form (ue-mcp's DialogForm, from 1.4.16-beta.17,
 * restated so Studio builds against older releases). `buttons` then holds only
 * the dialog's answers; what a person fills in before answering is here.
 *
 *   tables      each list or tree view: its visible column headings and per
 *               row an `id`, its cells and `checked` (null without a checkbox).
 *   checkboxes  each checkbox outside a table, by `id`.
 *   textFields  each editable text box, by `index`.
 *   combos      each drop-down picker, by `index`; `options` only where ue-mcp
 *               could list them without opening the menu.
 */
export interface DialogForm {
  tables: Array<{
    columns: string[];
    rows: Array<{ id: string; cells: string[]; checked: boolean | null; enabled: boolean }>;
  }>;
  checkboxes: Array<{ id: string; label: string; checked: boolean; enabled: boolean }>;
  textFields: Array<{ index: number; label: string; value: string; hint?: string; readOnly: boolean; enabled: boolean }>;
  combos: Array<{ index: number; label: string; value: string; enabled: boolean; optionsReadable?: boolean; options?: string[] }>;
}

/** One control of a dialog's form to set before its button is pressed (ue-mcp's DialogFormSet). */
export type DialogFormSet =
  | { row: string; checked: boolean }
  | { checkbox: string; checked: boolean }
  | { textField: number; text: string }
  | { combo: number; option: string }
  | { combo: number; optionIndex: number };

/** A list as DialogFormSet entries, or null when any entry is not one. */
export function dialogFormSetOf(v: unknown): DialogFormSet[] | null {
  if (!Array.isArray(v)) return null;
  const out: DialogFormSet[] = [];
  for (const e of v) {
    if (typeof e !== "object" || e === null) return null;
    const r = e as Record<string, unknown>;
    if (typeof r.row === "string" && typeof r.checked === "boolean") out.push({ row: r.row, checked: r.checked });
    else if (typeof r.checkbox === "string" && typeof r.checked === "boolean") out.push({ checkbox: r.checkbox, checked: r.checked });
    else if (typeof r.textField === "number" && typeof r.text === "string") out.push({ textField: r.textField, text: r.text });
    else if (typeof r.combo === "number" && typeof r.option === "string") out.push({ combo: r.combo, option: r.option });
    else if (typeof r.combo === "number" && typeof r.optionIndex === "number") out.push({ combo: r.combo, optionIndex: r.optionIndex });
    else return null;
  }
  return out;
}

/** A form as ue-mcp reports it, or undefined when the value is not one: an object holding at least its tables and checkboxes. */
export function dialogFormOf(v: unknown): DialogForm | undefined {
  if (typeof v !== "object" || v === null) return undefined;
  const f = v as Record<string, unknown>;
  if (!Array.isArray(f.tables) || !Array.isArray(f.checkboxes)) return undefined;
  return {
    tables: (f.tables as DialogForm["tables"]).filter((t) => t && Array.isArray(t.columns) && Array.isArray(t.rows)),
    checkboxes: f.checkboxes as DialogForm["checkboxes"],
    textFields: Array.isArray(f.textFields) ? (f.textFields as DialogForm["textFields"]) : [],
    combos: Array.isArray(f.combos) ? (f.combos as DialogForm["combos"]) : [],
  };
}

/** What ue-mcp says about a native dialog: its window, process, kind, what it means, and log lines that explain it. */
export interface NativeDialogFacts {
  hwnd: string;
  pid: number;
  kind: "gpu-crash" | "assert" | "ensure" | "missing-modules" | "crash" | "message";
  summary: string;
  details?: string[];
}

/** The notification line for a dialog waiting on the user: what it is, and for a GPU device loss, what pressing does. */
export function dialogWaitingBody(d: { native?: NativeDialogFacts }): string {
  if (d.native?.kind === "gpu-crash") return "The editor lost its GPU device and exits when OK is pressed";
  if (d.native) return "A Windows dialog in the editor needs your answer";
  return "An editor dialog needs your answer";
}

/**
 * A modal dialog in the editor, as Studio shows it: a card in the chat while
 * it is open, and a line in the transcript of the session whose call met it.
 * Times are the daemon's clock, epoch ms.
 */
export interface EditorDialog {
  id: string;
  editor: string;
  title: string;
  message: string;
  /** In the order the dialog lays them out. */
  buttons: string[];
  /** Rows the dialog asks about one by one, such as each unsaved asset. */
  items?: Array<{ index: number; label: string; cells: string[]; checked: boolean }>;
  /**
   * The body as ue-mcp read it off the dialog: paragraphs and tables in
   * reading order, without the title or the button labels. Absent from a
   * ue-mcp or plugin that predates it, and then `message` is the body.
   */
  blocks?: DialogBlock[];
  /**
   * What the dialog asks a person to fill in before answering: its tables'
   * rows with their ticks, its checkboxes, text fields and pickers. Absent
   * from a ue-mcp before 1.4.16-beta.17, and then `items` are the rows.
   */
  form?: DialogForm;
  /** What the agent's answer set on the form, as it sent it with its button. */
  agentSet?: DialogFormSet[];
  /**
   * A native Windows dialog of the editor process (a GPU device loss, an
   * assert box, a startup prompt), which ue-mcp reads from outside the editor
   * because the bridge cannot answer while it is up. Its buttons can be
   * pressed from any client whatever the dialog mode. Absent for Slate dialogs
   * and from a ue-mcp before 1.4.14-beta.4.
   */
  native?: NativeDialogFacts;
  /** Who answers: auto the agent, interactive the user here, defer the user in the editor. Null when unknown. */
  mode: "auto" | "interactive" | "defer" | null;
  openedAt: number;
  /** The session, call and subagent that met it, when it was a Studio call. */
  sessionId: string | null;
  toolUseId: string | null;
  parent: string | null;
  subagent?: string;
  /** The action that met it, e.g. editor.stop_editor. */
  call: string | null;
  /** Studio is asking the user: the card's buttons answer it. */
  asking: null | {
    since: number;
    /** The buttons stay disabled until since + minHumanMs. */
    minHumanMs: number;
    policy: DialogPolicy;
    /** When the policy acts; null for wait. */
    deadline: number | null;
    /** What the safe policy presses, when it can. */
    safeButton: string | null;
  };
  /** auto: the agent picked an answer that discards work, held until `until` unless overridden. */
  held: null | { button: string; until: number };
  /** Every transition, oldest first: asked, handed to the agent and why, the agent's choice, the press. */
  steps: Array<{ at: number; text: string }>;
  /** How it ended; delegated means the agent is deciding now. */
  outcome: null | {
    kind: "pressed" | "delegated" | "closed";
    button?: string;
    by?: "you" | "agent" | "policy";
    at: number;
  };
}

/** GET /v1/ext/studio/dialogs, and the data of studio.dialog.changed. */
export interface DialogsState {
  now: number;
  /** The dialogs open now. */
  dialogs: EditorDialog[];
}

/** POST /v1/ext/studio/dialogs/:id */
export type DialogAnswer =
  /** `set` changes the dialog's form with the press, when it reports one; `items` ticks rows of a dialog that does not. */
  | { answer: "press"; button: string; items?: Array<{ index: number; checked: boolean }>; set?: DialogFormSet[] }
  | { answer: "delegate" }
  | { answer: "release" };

/** One field of a form ue-mcp asks the user to fill in. */
export type FormField =
  | { type: "string"; title?: string; description?: string; enum?: string[]; enumNames?: string[]; default?: string; /** Several lines, such as JSON: a text box rather than a line. */ multiline?: boolean }
  | { type: "number" | "integer"; title?: string; description?: string; default?: number }
  | { type: "boolean"; title?: string; description?: string; default?: boolean };

/** A form ue-mcp raised during a turn, such as approving a feedback report, waiting for the user. */
export interface PendingForm {
  id: string;
  sessionId: string;
  /** The call that raised it, as category(action). */
  call: string;
  at: string;
  message: string;
  fields: Record<string, FormField>;
  required: string[];
  /** Set on a ue-mcp guard's override form, from its _meta: the card shows it as a guard card (#163). */
  guard?: import("./guard.js").GuardFacts | null;
  /** The agent's ask_user card, drawn as its questions by a client that knows it (askUserForm). */
  ask?: AskCard;
}

/** How ue-mcp files feedback: ask first, file without asking, or keep it to review later. */
export type FeedbackMode = "interactive" | "auto-approve" | "defer";
/** Who answers an editor dialog: the user, the agent, or nobody until the user does it in the editor. */
export type DialogMode = "interactive" | "auto" | "defer";

/** The agent settings ue-mcp owns. */
export interface AgentSettings {
  feedbackTool: boolean;
  /** project: this project sets it, else it is the per-user one. */
  feedbackMode: { mode: FeedbackMode; project: boolean };
  /** mode null: left to each client. */
  dialogMode: { mode: DialogMode | null; project: boolean };
  restarting?: boolean;
}

/** An actor or asset the editor's "Chat about this" hands to a quick ask. */
export interface QuickContextItem {
  kind: "actor" | "asset" | "location" | "graph" | "node";
  /** For a location, the actor the cursor was over; may be empty. */
  label: string;
  /**
   * The object path: /Game/Maps/L.L:PersistentLevel.Actor, or /Game/Dir/Asset.Asset.
   * For a location, the world point and surface normal under the cursor.
   */
  path: string;
  /** The actor's or node's class; for a location, the map it is in; for a graph, the asset that owns it. */
  class?: string;
  /** For a graph, the cursor's position in it. */
  at?: string;
}

/** One step of a quick ask's thread, as the editor's pill lists it. */
export interface QuickStep {
  label: string;
  state: "running" | "done" | "failed" | "stopped";
}

/** GET /v1/ext/studio/quick/:id: a session as the editor's pill shows it. */
export interface QuickThread {
  sessionId: string;
  status: TurnStatus;
  /** The steps of the turn, newest last, at most QUICK_STEPS of them. */
  steps: QuickStep[];
  /** Steps left out ahead of those. */
  earlier: number;
  /** The reply so far: the text streaming now, else the agent's last message. */
  reply: string;
  /** The reply as Unreal rich text markup: <b> bold, <c> code, lists and headings laid out. */
  replyMarkup: string;
  /** What the turn waits on the user for, which only the Studio panel can answer. */
  needsYou: string | null;
  error: string | null;
}

/** POST /v1/ext/studio/quick: a new session whose first message is `text`, with the context ahead of it. */
export interface QuickRequest {
  text: string;
  context?: QuickContextItem[];
  /** The session's mode. Unset, the editor's quick ask opens in Ask mode (#20); "Continue this thread" keeps it. */
  mode?: SessionMode;
}

/** The quick ask's session. Studio's UI is sent to it with studio.session.focus. */
export interface QuickResponse {
  sessionId: string;
}

/** The editor plugin in GET /v1/ext/studio/updates. */
export interface StudioPluginUpdate {
  installed: string | null;
  latest: string | null;
  /** Update can install the newer plugin itself. */
  available: boolean;
  /** A newer plugin exists, whether or not Update can install it. */
  newer?: boolean;
  /** project: in the project's Plugins folder. engine: anywhere else, such as the engine. */
  location: "project" | "engine" | "none";
  engine: string | null;
  /** The engine the installed plugin is built for (its descriptor's EngineVersion, major.minor), or null when it names none. */
  builtFor?: string | null;
  /** What Update installs: the release's prebuilt plugin for this engine, or, when it has none, its source for the project to build. */
  build?: "prebuilt" | "source";
  /** The installed plugin is older than this Studio needs, or built for another engine than the project's. */
  required?: boolean;
}
export * from "./agents.js";
export * from "./review.js";
export * from "./diff-tree.js";
export * from "./pictures.js";
export * from "./commands.js";
export * from "./flows.js";
export * from "./actions.js";
export * from "./composer.js";
export * from "./native.js";
export * from "./settings-read.js";
export * from "./version.js";
export * from "./whats-new.js";
export * from "./mentions.js";
export * from "./context.js";
export * from "./notifications.js";
export * from "./files.js";
export * from "./video.js";
export * from "./viewport.js";
export * from "./feedback.js";
export * from "./ask-user.js";
export * from "./guard.js";
export * from "./ask-mode.js";
import type { SessionMode } from "./ask-mode.js";
export * from "./plan.js";
import type { SessionPlan } from "./plan.js";
export * from "./changes.js";
export * from "./node-links.js";
export * from "./chat-export.js";
export * from "./session-backup.js";
