/**
 * The agent's routes, under /v1/ext/studio:
 *
 *   GET  /settings                  the selected model, theme, which providers are connected
 *   PUT  /settings                  change them; keys are written, never returned
 *   GET  /models                    every provider and its models, for the picker
 *   /endpoints                      custom OpenAI-compatible endpoints (endpoints.ts)
 *   GET  /signin/:id                a sign-in's progress
 *   POST /signin/:id                start it
 *   DELETE /signin/:id              cancel it
 *   /auth, /account/*               the ue-mcp account's email sign-in and ways to sign in (account-routes.ts)
 *   GET  /sessions                  every session, newest first
 *   POST /sessions                  a new session
 *   GET  /sessions/:id              one session's transcript and state
 *   DELETE /sessions/:id            remove one (stops its turn first)
 *   PUT  /sessions/:id/draft        the unsent message, kept across reloads
 *   PUT  /sessions/:id/model        the session's own model: { provider, model }, or null for the Settings default
 *   PUT  /sessions/:id/mode         { mode: agent | ask }: Ask only reads (#20)
 *   POST /sessions/:id/seen         a subagent thread the user opened, so it is no longer new
 *   POST /sessions/:id/messages     send a message; the turn runs in the background
 *   POST /sessions/:id/flow         a /flow: { name, params?, text? }, run through the daemon's /v1/flows/<name>/run
 *   GET  /actions                   every ue-mcp action as category.method, with its line and effect, for /action's menu
 *   GET  /actions/:name             one action's parameters (project(describe_action)), for /action's form
 *   POST /sessions/:id/action       a /action: { category, method, args?, text? }, run as a ue_mcp call under the approval rules
 *   POST /sessions/:id/compact      summarise the conversation to free context: { instructions? }; the transcript stays whole
 *   POST /sessions/:id/stop         stop the turn
 *   POST /sessions/:id/agents/:callId/messages  a message written in a subagent's thread: to it while it runs, else to the main agent
 *   POST /sessions/:id/approvals/:approvalId   allow or deny a command or file change
 *   POST /quick                     the editor's quick ask: a new session with its first message (quick.ts)
 *   PUT  /updates/channel           stable or beta, for every project
 *   POST /updates/{plugin,studio,restart}       run an update step, or keep it until no turn is in progress
 *   POST /updates/deferred/now      Restart now: end the turns in progress and run the waiting steps
 *
 * Per-turn review (/review, /sessions/:id/review, /sessions/:id/reviews, /sessions/:id/timeline) is in review.ts.
 * Editor dialogs (/dialogs) are in dialog-routes.ts; the Playtest Hub is ue-mcp's (/v1/hub), given Studio's signals in hub-bridge.ts. Studio's window and the editor's busy state are in window-routes.ts; resolving
 * and opening the assets the chat names (/assets/resolve, /assets/open) in asset-links.ts; the composer's @-mention search
 * (/mentions/search) in mentions.ts.
 *
 * Progress arrives on the daemon's event stream as studio.session.changed,
 * studio.transcript.added, studio.turn.delta, studio.turn.thinking, studio.tool.output, studio.tool.finished,
 * studio.tool.queued, studio.approval.requested and studio.approval.resolved. A client that read a
 * session (whose sync answer carries opsSeq) follows it through studio.session.ops (session-ops.ts).
 */
import { registerVersionNotice } from "./version-notice.js";
import { registerWhatsNew } from "./whats-new.js";
import { readDiscovery, type DaemonExtensionApi, type RunRecord } from "ue-mcp/daemon";
import { CONSENT_FEATURE, ConsentLedger, type DisruptionView } from "./consent.js";
import { UPDATE_REASON, UPDATE_REQUESTER, UpdateHold, consentOf, updateOp, type UpdateHoldState } from "./update-hold.js";
import { runPersonOperation, stopOwnSubagents, type DisruptionDeps } from "./editor-disruption.js";
import { registerQueueRoutes } from "./queue-routes.js";
import { registerVideoRoutes } from "./video-routes.js";
import { FlowCaller, offersStepApproval, type FlowStepHost } from "./flow-run.js";

import { ActionCatalog } from "./action-catalog.js";
import type { AgentHost } from "./tools.js";
import { registerFlowModel, type ModelHost } from "./flow-model.js";
import { CLAUDE_SIGN_IN_AVAILABLE, IMAGE_EDGES, PROVIDERS, SESSION_MODES, modeNote, type SessionMode } from "@ue-mcp-studio/shared";
import { approvePlan } from "./plan.js";
import { setImageEdge } from "./images.js";
import type { ActionRunRequest, ApprovalDecision, FlowRunRequest, FeedbackReport, VcsStatus, AttachmentUpload, ModelRoute, SessionUpdate, SignInId, StudioSettings, StudioSettingsUpdate, AccountUsage, StudioAccountResponse } from "@ue-mcp-studio/shared";
import { MENTION_KINDS, exportSession, splitActionName, type MentionKind } from "@ue-mcp-studio/shared";
import { AgentRunner, RESTART_CAUSE_FILE } from "./runner.js";
import { SessionStore, hasConversation, type StoredSession } from "./sessions.js";
import { parseSessionModel, pinSessionModel, sessionModelOf, workerModelOf } from "./session-model.js";
import { SettingsStore } from "./settings.js";
import { fetchAccountUsage } from "./account-usage.js";
import { EndpointStore, registerEndpointRoutes } from "./endpoints.js";
import { providerFor } from "./providers.js";
import { DEFAULT_PLAN_MODELS, ModelCatalogSource, firstRunnable, pickRoute, type SignInCoverage } from "./models.js";
import { knownWindow } from "./context-windows.js";
import { registerNotifications, type NotifySession } from "./notify.js";
import { StudioSignInFlow } from "./signin.js";
import { registerAccountRoutes } from "./account-routes.js";
import { AccountSource } from "./account-source.js";
import { AttachmentStore } from "./attachments.js";
import { detectVcs, diffOf, listChanges } from "./vcs.js";
import { Updater, readChannel, writeChannel } from "./updates.js";
import { findEngineDir } from "./engine-dir.js";
import { DEFERRED_STEPS, UpdateQueue, type DeferredStep } from "./update-queue.js";
import { issueBody, submitFeedback, validate, type Environment } from "./feedback.js";
import * as fs from "node:fs";
import * as path from "node:path";
import { resultOf, syncOf, threadOf } from "./session-delta.js";
import { SessionWatch } from "./session-ops.js";
import { ClaudeLoginCheck, claudeHome, claudeLogin, loginAccount, refreshClaudeLogin, studioClaudeHome } from "./claude-auth.js";
import { deleteTranscripts, restoreTranscripts } from "./claude-sessions.js";
import { ChatGptAuth, ChatGptSignInFlow, chatgptModels } from "./chatgpt.js";
import { BusyTracker } from "./busy.js";
import { registerDialogs } from "./dialog-routes.js";
import { registerForms } from "./forms.js";
import { configureHub, offersHub } from "./hub-bridge.js";
import type { PieWatch } from "./viewport/pie-watch.js";
import type { Presence } from "./notify.js";
import { registerReview } from "./review.js";
import { registerAgentSettings } from "./agent-settings.js";
import { daemonWindowHost, registerWindowRoutes } from "./window-routes.js";
import { editorLogTail } from "./editor-log.js";
import { projectName } from "./window.js";
import { registerQuickRoute } from "./quick.js";
import { registerChangeRoutes } from "./changes.js";
import { registerBackupRoutes } from "./session-backup.js";
import { registerBlueprintReviewRoutes } from "./blueprint-review.js";
import { AssetResolver, editorBusy, missLine, openAsset, traceName } from "./asset-links.js";
import { MentionSearch, SUPERSEDED } from "./mentions.js";
import type { AssetRef } from "@ue-mcp-studio/shared";
import { DaemonActionEffects } from "./approval-kind.js";
import { required } from "./backend.js";
import { projectStrategy, registerComposerRoutes } from "./composer-routes.js";
import { registerNativeRoutes } from "./native-routes.js";
import { ContextSurfaces, contextApiOf } from "./context-surface.js";
import { fullModelName, modelName } from "./models.js";
import { TurnHosts } from "./hosted-turn.js";
import { DurableSetting, durableRouteOf, registerDurableRoutes, routeSpec } from "./durable/routes.js";
import { ClaudeModels } from "./claude-models.js";
import { ensureRuntime } from "./runtime.js";
import { userHome } from "./instructions.js";
import { replyImages } from "./reply-images.js";
import { loadout } from "./native.js";
import { planUsage } from "./plan-usage.js";
import { KeySpendStore } from "./key-spend.js";
import type { TokenUsage } from "./usage.js";
import { sameModel } from "@ue-mcp-studio/shared";
import { composeNative, modelOf, toolsFor, type NativeHelper, type NativeRun } from "./native-runtime.js";
import { KEY_PROVIDER_IDS, STUDIO_PLAN_AVAILABLE, conventionOf, endpointIdOf, endpointVendor, type KeyProviderId, type SessionModel, type VendorId } from "@ue-mcp-studio/shared";

/** The longest a turn that starts or resumes after the daemon starts waits for the sign-ins to be read. */
const SIGN_INS_READY_MS = 20_000;

export function registerChat(api: DaemonExtensionApi, agentVersion = "0.0.0", packageDir?: string, sharedAccount?: AccountSource, pie?: PieWatch): { runner: AgentRunner; shutdown(): Promise<void>; dispose(): void } {
  const settings = new SettingsStore(api.dataDir);
  // A sign-in from the panel wins; otherwise the account from `ue-mcp login`. Remote control reads the same source.
  const account = sharedAccount ?? new AccountSource(settings, () => api.registryAccount());
  // Every image the model is shown, from a tool or the user, goes at the project's Image size.
  setImageEdge(() => IMAGE_EDGES[settings.usage().imageSize]);
  const store = new SessionStore(api.dataDir, (msg, e) => api.log.warn(`sessions: ${msg}`, e));
  const attachments = new AttachmentStore(api.dataDir);
  // Custom OpenAI-compatible endpoints, for every project like the vendor keys.
  const endpoints = new EndpointStore();
  // The windows each endpoint listed last time are known at once; the lists are read again in the background below.
  endpoints.hydrateWindows();
  // ue-mcp's own word on which actions delete or overwrite, for that approval row.
  const actionsApi = required((api as unknown as { actions?: { effects(): Array<{ category: string; action: string; effect: string; destructive?: boolean }> } }).actions, "actions.effects");
  const effects = new DaemonActionEffects(() => actionsApi.effects());
  // How ue-mcp's tools are put to Studio's own agent, projected by the daemon.
  const surfaces = new ContextSurfaces(contextApiOf(api), () => projectStrategy(api.projectDir));
  // /action's catalog and forms, read from ue-mcp's own surface.
  const actionCatalog = new ActionCatalog({ effects: () => actionsApi.effects(), callAction: (c, a, args) => api.callAction(c, a, args) });
  const unwatchPlugins = api.events.subscribe((e) => {
    if (e.type === "plugins.changed") {
      actionCatalog.invalidate();
      effects.refresh();
      surfaces.invalidate();
    }
  });

  // The signed-in plan's models, once the gateway has said; the default plan's until then.
  let planModels: readonly string[] = DEFAULT_PLAN_MODELS;
  // `ue-mcp login` is read again every minute, so a sign-in there is picked up without a restart.
  const refreshAccount = async (): Promise<void> => {
    await account.refresh();
    const token = accountToken();
    if (!token) return;
    const res = await fetchUsage(token).catch(() => null);
    if (res?.ok) planModels = ((await res.json()) as AccountUsage).plan.models;
  };
  const accountToken = (): string | null => account.current();
  const fetchUsage = (token: string): Promise<Response> => fetchAccountUsage(settings.gatewayUrl(), token);

  const claudeModels = new ClaudeModels((m) => api.log.warn(m));
  /** Which Claude account is signed in, for the models read for it; null when none is. */
  const claudeAccount = (): string | null => {
    const l = CLAUDE_SIGN_IN_AVAILABLE ? claudeLogin() : null;
    return l && `${l.method} ${loginAccount(l) ?? ""}`;
  };
  const coverage = (): SignInCoverage => ({ planModels, chatgptModels: chatgpt.signedIn() ? chatgptList?.models ?? null : null, claudeModels: claudeModels.list(claudeAccount()) });
  const chatgpt = new ChatGptAuth();
  // The signed-in ChatGPT account's models, read once per sign-in.
  let chatgptList: { email: string | null; models: Array<{ id: string; name: string }> } | null = null;
  const refreshChatgptModels = async (): Promise<void> => {
    const who = chatgpt.signedIn();
    if (!who) return void (chatgptList = null);
    if (chatgptList && chatgptList.email === who.email) return;
    const models = await chatgpt.accessToken().then((t) => chatgptModels(t)).catch(() => null);
    chatgptList = models ? { email: who.email, models } : null;
  };
  const signedIn = (): Record<SignInId, boolean> => ({ chatgpt: chatgpt.signedIn() !== null, claude: CLAUDE_SIGN_IN_AVAILABLE && claudeLogin() !== null, studio: accountToken() !== null });

  /** How a model runs now: its endpoint, or the first connected sign-in or key by the route order, else nothing. */
  const routeOf = (vendor: VendorId, model: string): ModelRoute =>
    pickRoute(vendor, model, {
      signedIn: signedIn(),
      coverage: coverage(),
      hasKey: (v) => settings.key(v) !== null,
      hasEndpoint: (id) => endpoints.get(id) !== null,
      order: settings.routeOrder(),
    });
  // Until the user picks a model, the first one something on this machine runs, of whichever vendor.
  settings.setFallback(() => firstRunnable(settings.storedChoice(), {
    signedIn: signedIn(),
    coverage: coverage(),
    hasKey: (v) => settings.key(v) !== null,
    hasEndpoint: (id) => endpoints.get(id) !== null,
    order: settings.routeOrder(),
  }, endpoints.list()));
  /** The Settings default's route: what a session with no model of its own runs on. */
  const route = (): ModelRoute => routeOf(settings.provider(), settings.model());
  /** A session's model (#553): its own, else the Settings default. */
  const defaultModel = (): SessionModel => ({ provider: settings.provider(), model: settings.model() });
  const choiceOf = (s: StoredSession): SessionModel => sessionModelOf(s, defaultModel);
  /** How a session's model runs now. */
  const routeFor = (s: StoredSession): ModelRoute => {
    const c = choiceOf(s);
    return routeOf(c.provider, c.model);
  };
  /**
   * The vendor a request's model belongs to: the session's model, the Worker's
   * or one the agent may choose, else the vendor its name says; null when
   * nothing says. Paired with routeOf, it says which key a request spent on.
   */
  const vendorOfRequest = (s: StoredSession, model: string): VendorId | null => {
    const u = settings.usage();
    const known = [choiceOf(s), u.subagentModel, ...u.workerChoices].find((c) => c && sameModel(c.model, model));
    if (known) return known.provider;
    const id = model.toLowerCase();
    if (/^(anthropic[./])?claude/.test(id)) return "anthropic";
    if (/^(openai[./])?(gpt|o\d|codex)/.test(id)) return "openai";
    if (/^(google[./]|models\/)?gemini/.test(id)) return "google";
    return null;
  };
  const keySpend = new KeySpendStore(api.dataDir, Date.now, (msg, e) => api.log.warn(msg, e));
  /** A request that ran on an API key or a custom endpoint, counted for that key's day (#676). Sign-in requests are not billed per request. */
  const recordSpend = (s: StoredSession, model: string, u: TokenUsage, request: boolean): void => {
    const vendor = vendorOfRequest(s, model);
    if (!vendor) return;
    const r = routeOf(vendor, model);
    if (r === "key" || r === "endpoint") keySpend.add(vendor, model, u, request);
  };
  const endpointName = (vendor: string): string | null => {
    const id = endpointIdOf(vendor);
    return id === null ? null : endpoints.get(id)?.name ?? id;
  };
  /** What every provider is made with: the sign-ins' tokens and each endpoint's address and key. */
  const providerContext = () => ({
    accountToken: accountToken(),
    agentVersion,
    chatgptToken: () => chatgpt.accessToken(),
    endpoint: (id: string) => {
      const e = endpoints.get(id);
      return e ? { baseUrl: e.baseUrl, key: endpoints.key(id) } : null;
    },
  });
  // Who is signed in to Claude comes from the runtime's own `auth status`.
  /** When the Claude login was last asked: the model list waits for it only when that is a minute old. */
  let claudeCheckedAt = 0;
  const refreshClaude = async (): Promise<void> => {
    if (!CLAUDE_SIGN_IN_AVAILABLE) return;
    claudeCheckedAt = Date.now();
    // A switch to another account on the same method changes the account Settings names, so it counts too.
    const before = claudeAccount();
    await refreshClaudeLogin();
    if (claudeAccount() !== before) api.events.publish("settings.changed", {});
  };
  // Until both are read the routes cannot tell signed in from signed out: turns that start or resume wait for them, up to a limit.
  let signInsRead = false;
  const signInsReady: Promise<void> = Promise.race([
    Promise.allSettled([refreshAccount(), refreshClaude()]).then(() => undefined),
    new Promise<void>((resolve) => setTimeout(resolve, SIGN_INS_READY_MS).unref?.()),
  ]).then(() => {
    signInsRead = true;
  });
  const accountTimer = setInterval(() => {
    void refreshAccount();
    void refreshClaude();
  }, 60_000);
  accountTimer.unref();


  /** Who each sign-in is signed in as, where it says (#539). */
  const signInAccounts = (): NonNullable<StudioSettings["signInAccounts"]> => {
    const out: NonNullable<StudioSettings["signInAccounts"]> = {};
    const claude = CLAUDE_SIGN_IN_AVAILABLE ? loginAccount(claudeLogin()) : null;
    if (claude) out.claude = claude;
    const chat = chatgpt.signedIn()?.email;
    if (chat) out.chatgpt = chat;
    return out;
  };

  // The project's Engine folder, found once a minute at most: it moves only when the project changes engine.
  let engineFound: { at: number; dir: string | null } | null = null;
  const engineDir = (): string | null => {
    if (!engineFound || Date.now() - engineFound.at > 60_000) engineFound = { at: Date.now(), dir: findEngineDir(api.projectDir) };
    return engineFound.dir;
  };
  const view = (): StudioSettings => {
    const { keys, ...rest } = settings.view();
    const login = settings.accountToken() ? settings.accountLogin() ?? "your account" : null;
    return {
      ...rest,
      route: route(),
      connected: { ...signedIn(), ...keys },
      endpoints: endpoints.list().length,
      engineDir: engineDir(),
      signInAccounts: signInAccounts(),
      account: login ? { login, via: "studio", ...settings.accountProfile() } : account.registryLogin() ? { login: account.registryLogin()!.login, via: "ue-mcp-login", ...accountRoutes.registryProfile() } : null,
    };
  };

  const catalog = new ModelCatalogSource((p) => settings.key(p));

  const accountChanged = () => {
    account.changed();
    void refreshAccount().then(() => api.events.publish("settings.changed", {}));
  };
  const accountRoutes = registerAccountRoutes(api, { settings, changed: accountChanged, registryToken: () => account.registryLogin()?.token ?? null });

  const signins: Record<SignInId, { view(): unknown; start(): Promise<unknown>; cancel(): void }> = {
    claude: new ClaudeLoginCheck(() => api.events.publish("settings.changed", {})),
    chatgpt: new ChatGptSignInFlow(chatgpt, () => {
      chatgptList = null;
      void refreshChatgptModels().then(() => api.events.publish("settings.changed", {}));
    }),
    studio: new StudioSignInFlow((token, login) => {
      settings.signIn(token, login);
      accountChanged();
      // The email and whether GitHub is linked come from the account view.
      void accountRoutes.refresh();
    }),
  };
  const signinOf = (id: string) => (id === "studio" || (id === "claude" && CLAUDE_SIGN_IN_AVAILABLE) || id === "chatgpt" ? signins[id] : null);

  const busy = new BusyTracker((type, data) => api.events.publish(type, data), Date.now, () => api.editors().some((e) => e.connected));
  const unobserve = api.events.subscribe((e) => busy.observe(e));
  const forms = registerForms(api);
  const dialogs = registerDialogs(api, store, settings, forms);
  const review = registerReview(api, store, () => settings.reviewTurns());
  /** The daemon's own address, for the flow routes. */
  const endpoint = () => {
    const d = readDiscovery(api.projectDir);
    return d ? { port: d.port, token: d.token } : null;
  };
  /** ue-mcp's editor consent ledger, over the daemon's own HTTP API. */
  const ledger = new ConsentLedger(endpoint);
  const consentOn = (): boolean => ((api as { features?: readonly string[] }).features ?? []).includes(CONSENT_FEATURE);
  // The main agent's vendor's own files: instructions, subagents and skills (native.ts), read again at most every few seconds.
  const skillOwners = (): Map<string, string> => {
    const skills = required((api as unknown as { skills?: { list(): Array<{ dir: string; owner: { kind: string; package?: string } }> } }).skills, "skills");
    try {
      return new Map(skills.list().filter((s) => s.owner.kind === "plugin" && s.owner.package).map((s) => [path.resolve(s.dir), s.owner.package!]));
    } catch {
      return new Map();
    }
  };
  // Sessions on different models read different vendors' files: one cached read per model and route.
  let nativeCache = new Map<string, { at: number; run: NativeRun | null }>();
  const nativeRun = (s: StoredSession): NativeRun | null => {
    if (!settings.usage().projectInstructions) return null;
    const { provider: vendor, model: mainModel } = choiceOf(s);
    const mainRoute = routeOf(vendor, mainModel);
    const key = `${vendor}:${mainModel}:${mainRoute}`;
    const cached = nativeCache.get(key);
    if (cached && Date.now() - cached.at < 3000) return cached.run;
    const convention = conventionOf(vendor);
    const l = loadout(convention, api.projectDir, userHome(), skillOwners());
    const helpers: NativeHelper[] = l.subagents.filter((a) => !a.problems.some((p) => p.endsWith("is required"))).map((a) => {
      const { allowed } = toolsFor(a);
      const wants = modelOf(convention, a.model);
      const base = { name: a.name, description: a.description, prompt: a.prompt, allowed, maxTurns: a.maxTurns, effort: a.effort, ...(a.background ? { background: true } : {}) };
      if (!wants || (wants.vendor === vendor && wants.model === mainModel)) return base;
      const r = KEY_PROVIDER_IDS.includes(wants.vendor as KeyProviderId) ? routeOf(wants.vendor as KeyProviderId, wants.model) : null;
      if (!r) return { ...base, note: `Its file names ${a.model}, which nothing on this machine runs; it runs on the main agent's model.` };
      // A model only the Claude sign-in reaches runs as a session of its own in that runtime, as any subagent there does.
      return { ...base, run: { model: wants.model, vendor: wants.vendor, route: r, provider: () => providerFor(settings, r, providerContext(), wants.vendor as KeyProviderId) } };
    });
    const run: NativeRun = { convention, loadout: l, composed: composeNative(l), helpers, skills: l.skills, sdkLoads: mainRoute === "claude" };
    nativeCache.set(key, { at: Date.now(), run });
    return run;
  };
  // ue-mcp asks before each flow step as it runs when it offers "flows.stepApproval"; older daemons get the plan check.
  const stepHost = api as unknown as FlowStepHost;
  // The durable runtime, per route: on by default for the routes in DURABLE_DEFAULT_ON, each can be turned off (durable/routes.ts).
  const durableSetting = new DurableSetting(api.dataDir);
  const nodeTooOld = durableSetting.blocked();
  if (nodeTooOld) api.log.warn(nodeTooOld);
  const durableRoute = (s: StoredSession) => {
    const r = durableRouteOf(routeFor(s), choiceOf(s).provider);
    return durableSetting.on(r) ? r : null;
  };
  /** The model a session's subagents run on: the worker model when it is of the session's vendor, else the session's own. */
  const subagentModelFor = (s: StoredSession): string => workerModelOf(choiceOf(s), settings.usage().subagentModel);
  /** A Worker of another vendor than the session's runs on that model's own route (#678); null when nothing here runs it. */
  const workerRunFor = (s: StoredSession) => {
    const w = settings.usage().subagentModel;
    if (!w || w.provider === choiceOf(s).provider) return null;
    return modelRunFor(s, w);
  };
  /** Any model on its own route, for a model the agent names for one subagent (#678); null when nothing here runs it. */
  const modelRunFor = (_s: StoredSession, c: { provider: KeyProviderId; model: string }) => {
    const r = routeOf(c.provider, c.model);
    if (!r) return null;
    return { model: c.model, vendor: c.provider, route: r, provider: () => providerFor(settings, r, providerContext(), c.provider) };
  };
  const endpointOf = (id: string) => {
    const e = endpoints.get(id);
    return e ? { baseUrl: e.baseUrl, key: endpoints.key(id) } : null;
  };
  // Who is at this computer, from the notifier registered below; the hub reads it only when it decides to start work.
  let presence: Presence | null = null;
  const runner = new AgentRunner({
    // callAction takes the turn's signal on a daemon with "callAction.signal"; the pinned ue-mcp's types do not say so yet.
    host: api as unknown as AgentHost,
    replyImages: (text) => replyImages(text, { projectDir: api.projectDir, home: userHome() }, path.join(api.dataDir, "posters")),
    review,
    busy,
    dialogs,
    forms,
    // The notifier is registered below, once the runner exists; a call comes only from a turn, after both.
    notify: (sessionId, title, text) => notifications.notifier.emit("agent.notice", sessionId, title, text, { sessionId }),
    store,
    // Each session's own model, provider and route (#553); a session with none runs on the Settings default.
    provider: (s) => {
      const c = choiceOf(s);
      return providerFor(settings, routeOf(c.provider, c.model), providerContext(), c.provider, c.model);
    },
    model: (s) => choiceOf(s).model,
    effort: () => settings.effort(),
    usage: () => settings.usage(),
    surfaces,
    subagentModel: subagentModelFor,
    workerRun: workerRunFor,
    modelRun: modelRunFor,
    subscription: (s) => routeFor(s) === "claude",
    pinModel: (s) => {
      if (pinSessionModel(s, defaultModel)) store.save(s, { touch: false });
    },
    ready: () => (signInsRead ? null : signInsReady),
    onSpend: recordSpend,
    // A key names its vendor, since model names no longer do.
    route: (s) => {
      const r = routeFor(s);
      const vendor = choiceOf(s).provider;
      if (r === "endpoint") return endpointName(vendor);
      if (r === "key") return `${PROVIDERS[vendor as KeyProviderId].name} key`;
      return ({ claude: "Claude Code login", chatgpt: "ChatGPT sign-in", studio: "UE-MCP account" } as Record<string, string>)[r ?? ""] ?? null;
    },
    askBeforeChanges: () => settings.askBeforeChanges(),
    approvals: () => settings.approvals(),
    scopeDirs: () => {
      const dir = settings.engineInProject() ? engineDir() : null;
      return dir ? [dir] : [];
    },
    effects,
    native: nativeRun,
    flows: new FlowCaller({ endpoint, subscribe: (listener) => api.events.subscribe((e) => listener(e)) }),
    flowStepApproval: () => offersStepApproval(stepHost),
    contextWindow: knownWindow,
    // ue-mcp's editor consent ledger: each conversation takes part in deciding whether the editor may be stopped (used on a daemon with "editor.consent").
    consent: ledger,
    // Claude sign-in turns run in host processes beside the bundle, so an update installs while they run.
    turnHosts: new TurnHosts({
      dataDir: api.dataDir,
      projectDir: api.projectDir,
      version: agentVersion,
      script: packageDir ? path.join(packageDir, "dist", "turn-host.js") : null,
      log: api.log,
    }),
    durable: {
      route: durableRoute,
      routeSpec: (model, on, s) => {
        // A helper on another vendor's model runs on that model's own route, in the same harness.
        const r = on ? durableRouteOf(on.route as ModelRoute, on.vendor as VendorId) : durableRoute(s);
        if (!r) throw new Error(on ? `Nothing on this computer runs ${model} on the durable runtime.` : "The durable runtime is off for this route.");
        return routeSpec({ route: r, model, vendor: (on?.vendor ?? choiceOf(s).provider) as VendorId, gatewayUrl: settings.gatewayUrl(), agentVersion, endpoint: endpointOf });
      },
      credential: async (r) => {
        if (r === "studio") return accountToken();
        if (r === "key:anthropic" || r === "key:openai" || r === "key:google") return settings.key(r.slice(4) as KeyProviderId);
        if (r === "chatgpt") return chatgpt.accessToken();
        if (r === "endpoint" || r.startsWith("endpoint:")) {
          const id = r.startsWith("endpoint:") ? r.slice("endpoint:".length) : endpointIdOf(settings.provider());
          return id !== null ? endpointOf(id)?.key ?? null : null;
        }
        return null;
      },
      harness: {
        dataDir: api.dataDir,
        projectDir: api.projectDir,
        version: agentVersion,
        script: packageDir ? path.join(packageDir, "dist", "durable-harness.js") : null,
        extensionFile: packageDir ? path.join(packageDir, "dist", "durable-extension.js") : null,
        claudeCommand: () => (CLAUDE_SIGN_IN_AVAILABLE ? ensureRuntime() : Promise.resolve(null)),
      },
    },
  });
  // A question card the agent left for later: its answers reach the main agent as a message.
  forms.onLater = (form, result) => runner.answerLater(form, result);
  registerDurableRoutes(api, { setting: durableSetting, harness: () => runner.durableHarness(), inspect: () => runner.durableInspect(), traces: (q) => runner.durableTraces(q) });
  const unregisterSteps = offersStepApproval(stepHost) ? stepHost.flows!.approveSteps((r) => runner.approveFlowStep(r)) : () => {};
  // Flow agent steps run on the model picked here, on its route.
  const unregisterModel = registerFlowModel(api as ModelHost, {
    projectDir: api.projectDir,
    model: () => settings.model(),
    effort: () => settings.effort(),
    subscription: () => route() === "claude",
    provider: () => providerFor(settings, route(), providerContext()),
  });
  // The Playtest Hub runs in ue-mcp's daemon (/v1/hub), and Studio is its UI. Studio gives it the signals only a
  // chat client has: the experiment's switch, whether someone is at this computer, and its own agents' editor calls.
  const unconfigureHub = configureHub({
    api,
    enabled: () => settings.experiments().playtestHub,
    inputAgeMs: () => presence?.desktopInputAgeMs() ?? null,
    busy: () => busy.state(),
  });

  const bad = (error: string) => ({ status: 400, body: { error } });
  const missing = (id: string) => ({ status: 404, body: { error: `no session ${id}` } });

  api.route("GET", "/settings", () => ({ body: view() }));

  // The project's source control, read at most every few seconds however often the panel asks.
  // A read older than that answers at once while a fresh one runs; only the first read is waited for.
  let vcs: { at: number; value: Promise<VcsStatus | null>; last?: VcsStatus | null } | null = null;
  const readVcs = () => {
    const prior = vcs;
    const next: NonNullable<typeof vcs> = { at: Date.now(), value: detectVcs(api.projectDir).catch(() => null), last: prior?.last };
    void next.value.then((v) => void (next.last = v));
    vcs = next;
    return next;
  };
  void readVcs();
  api.route("GET", "/vcs", async () => {
    const cur = vcs && Date.now() - vcs.at <= 5000 ? vcs : null;
    if (cur) return { body: { vcs: await cur.value } };
    const stale = vcs?.last;
    const next = readVcs();
    return { body: { vcs: stale !== undefined ? stale : await next.value } };
  });

  // Studio's own updates: the extension and the editor plugin, against the release channel.
  // A Studio update or restart that fails in the background stops the panel's run with what npm said.
  const updater = new Updater(api, agentVersion, (type, data) => api.events.publish(type, data), fetch, () => readChannel(), (step, error) => updates.fail(step, error));
  // An Update closes the editor as the person who clicked it, so it carries their override past the consent gate.
  const disruptionDeps: DisruptionDeps = {
    consentOn,
    ledger,
    api: (op, opts) => (api.editorOperation as (op: string, o?: Record<string, unknown>) => Promise<Record<string, unknown>>)(op, opts),
    subagents: () => runner.runningSubagents(),
    stop: (s) => runner.stopSubagent(s.sessionId, s.callId),
  };
  updater.usePersonOps((op, consent) => runPersonOperation(disruptionDeps, op, { ...(consent.force ? { force: true } : {}) }));
  // An Update the gate held, shown on every client until the request is decided; the queue goes on from a waiting step's answer.
  const hold = new UpdateHold({
    publish: (type, data) => api.events.publish(type, data),
    decided: (source, decision) => {
      if (source === "queue") void updates.decide(decision);
    },
  });
  api.events.subscribe((e) => hold.onEvent(e));
  // Closing the editor waits while any turn is in progress; restarting the daemon only while a turn runs inside it.
  const writeRestartCause = (cause: string) => {
    fs.mkdirSync(api.dataDir, { recursive: true });
    fs.writeFileSync(path.join(api.dataDir, RESTART_CAUSE_FILE), JSON.stringify({ cause, at: Date.now() }));
  };
  const updates = new UpdateQueue({
    dataDir: api.dataDir,
    busy: () => runner.activeSessions().length > 0,
    pinned: () => runner.pinnedSessions().length > 0,
    // A Studio update also waits for turns in a turn host: the Studio after the cutover cannot take them over.
    hosted: () => runner.hostedSessions().length > 0,
    interruptTurns: () => {
      for (const id of runner.activeSessions()) runner.interrupt(id, { by: "studio", why: "the user chose Restart now to install an update" });
    },
    run: async (step, consent) => {
      if (step === "plugin") return updater.updatePlugin(consent);
      writeRestartCause(step === "studio" ? "Studio's daemon restarted to install a Studio update" : "Studio's daemon restarted to load the updated ue-mcp");
      const r = step === "studio" ? await updater.updateStudio() : await updater.restartDaemon();
      if (!r.started) fs.rmSync(path.join(api.dataDir, RESTART_CAUSE_FILE), { force: true });
      return { ok: r.started, started: r.started, error: r.error };
    },
    held: (request, subagents) => hold.set(request, "queue", subagents),
    publish: (type, data) => api.events.publish(type, data),
  });
  const stepBody = (body: unknown): { now?: boolean; then?: DeferredStep[]; force?: boolean } => {
    const b = (body ?? {}) as { now?: unknown; then?: unknown };
    return { now: b.now === true, then: Array.isArray(b.then) ? b.then.filter((s): s is DeferredStep => (DEFERRED_STEPS as readonly unknown[]).includes(s)) : [], ...consentOf(body) };
  };
  /** A step the panel ran that the gate held: every client is asked, and the panel goes on from the answer. */
  const heldStep = (request: DisruptionView, error: string | undefined, subagents?: UpdateHoldState["subagents"]) => {
    hold.set(request, "panel", subagents);
    return { status: 409, body: { ok: false, error, request, ...(subagents ? { subagents } : {}) } };
  };
  registerAgentSettings(api, () => updates.request("restart", {}));
  registerEndpointRoutes(api, {
    store: endpoints,
    changed: () => {
      nativeCache = new Map();
      api.events.publish("settings.changed", {});
    },
    // A model selected on a removed endpoint has nothing to run it: the model follows what is connected again.
    removed: (id) => {
      if (settings.provider() === endpointVendor(id)) settings.forgetModel();
      // A session whose own model ran there goes back to the Settings default.
      for (const s of store.all()) {
        if (s.choice?.provider !== endpointVendor(id)) continue;
        s.choice = null;
        store.save(s, { touch: false });
      }
    },
  });
  // Refresh every endpoint's models at startup so no one has to press Read models. A failure is kept on the endpoint beside its saved list.
  void endpoints.refreshAll().then(() => {
    nativeCache = new Map();
    api.events.publish("settings.changed", {});
  }, () => undefined);
  registerNativeRoutes(api, {
    enabled: () => settings.usage().projectInstructions,
    main: () => ({ vendor: settings.provider(), model: settings.model(), route: route() }),
    routesFor: (vendor) => {
      // AGENTS.md is what every custom endpoint reads.
      if (vendor === "endpoint") return endpoints.list().map((e) => e.name);
      if (!KEY_PROVIDER_IDS.includes(vendor as KeyProviderId)) return [];
      const done = signedIn();
      const names: string[] = [];
      if (vendor === "anthropic" && done.claude) names.push("Claude sign-in");
      if (vendor === "anthropic" && done.studio && STUDIO_PLAN_AVAILABLE) names.push("Studio plan");
      if (vendor === "openai" && done.chatgpt) names.push("ChatGPT sign-in");
      if (settings.key(vendor as KeyProviderId)) names.push(`${PROVIDERS[vendor as KeyProviderId].name} key`);
      return names;
    },
    runsOverApi: (vendor, model) => {
      if (endpointIdOf(vendor) !== null) return routeOf(vendor as VendorId, model) !== null;
      if (!KEY_PROVIDER_IDS.includes(vendor as KeyProviderId)) return false;
      const r = routeOf(vendor as KeyProviderId, model);
      return r !== null && (r !== "claude" || !!settings.key(vendor as KeyProviderId));
    },
    modelName: fullModelName,
    worker: () => {
      const u = settings.usage();
      // Unset, the worker follows the main agent, whichever model that is.
      return {
        // A model of another vendor than the main agent's runs on that model's own route (#678).
        model: u.subagentModel ? fullModelName(u.subagentModel.model) : null,
        effort: u.subagentEffort,
        starts: u.subagents,
      };
    },
    home: userHome,
    owners: skillOwners,
  });
  registerComposerRoutes(api, {
    settings,
    restartUeMcp: () => updates.request("restart", {}),
  });
  const stepRoute = async (step: DeferredStep, body: unknown) => {
    const r = await updates.request(step, stepBody(body));
    if (r.deferred) return { status: 202, body: { ok: true, deferred: r.deferred } };
    if (!r.ok && r.request) return heldStep(r.request, r.error, r.subagents);
    if (!r.ok) return { status: 500, body: { error: r.error } };
    return { status: r.started ? 202 : 200, body: r };
  };
  // What's new: each part's release notes for the releases newer than the installed one.
  registerWhatsNew(api, {
    dataDir: api.dataDir,
    installed: () => ({ studio: agentVersion, plugin: updater.installedPlugin()?.version ?? null, bridge: updater.bridgeVersion(), ueMcp: api.version }),
    channel: () => readChannel(),
  });
  api.route("GET", "/updates", async () => ({ body: { ...(await updater.check()), deferred: updates.steps(), failure: updater.lastFailure() } }));
  // An Update held for the other sessions using the editor, for a client that loads while it is held.
  api.route("GET", "/updates/consent", () => ({ body: { hold: hold.current() } }));
  /**
   * Before an Update closes the editor: the person's request to the other
   * sessions, opened now so the panel can ask before anything is downloaded.
   * Null when no step closes the editor, the gate approved it at once, or the
   * daemon has no gate.
   */
  api.route("POST", "/updates/consent", async (req) => {
    const steps = (req.body as { steps?: unknown } | undefined)?.steps;
    const op = consentOn() && Array.isArray(steps) ? updateOp(steps.filter((s): s is string => typeof s === "string"), updater.bridgeKind() === "source") : null;
    const request = op ? await ledger.ask(op, UPDATE_REQUESTER, UPDATE_REASON).catch(() => null) : null;
    if (!request || request.state === "approved") return { body: { request: null } };
    hold.set(request, "panel");
    return { body: { request } };
  });
  // The person agreed to stop Studio's own running subagents so the held request can go on: they are stopped and the request confirmed paused.
  api.route("POST", "/updates/consent/subagents", async (req) => {
    const held = hold.current();
    const id = (req.body as { requestId?: unknown } | undefined)?.requestId;
    if (!held || held.request.id !== id) return { status: 404, body: { error: "that request is not waiting on subagents" } };
    try {
      await stopOwnSubagents(disruptionDeps, held.request);
    } catch (e) {
      return { status: 502, body: { error: e instanceof Error ? e.message : String(e) } };
    }
    return { body: { ok: true } };
  });
  // Stable or beta, for every project: Update follows it for Studio and the editor plugin.
  api.route("PUT", "/updates/channel", (req) => {
    const channel = (req.body as { channel?: unknown } | undefined)?.channel;
    if (channel !== "stable" && channel !== "beta") return { status: 400, body: { error: "channel is stable or beta" } };
    writeChannel(channel);
    return { body: { channel } };
  });
  // Reports for Studio's tracker, with what is installed when the user includes it.
  const environment = (): Environment => ({
    studio: agentVersion,
    plugin: updater.pluginVersion(),
    ueMcp: api.version,
    engine: updater.engine(),
    model: settings.model(),
    route: route(),
  });
  api.route("GET", "/feedback/environment", () => ({ body: { environment: environment(), body: issueBody({ kind: "problem", title: "", description: "", includeEnvironment: true }, environment()).trim() } }));
  api.route("POST", "/feedback", async (req) => {
    const r = (req.body ?? {}) as FeedbackReport;
    const invalid = validate(r);
    if (invalid) return { status: 400, body: { error: invalid } };
    return { body: await submitFeedback(r, environment()) };
  });

  // The panel's update run, kept here because the page that resumes it is served on the next daemon's port.
  const runFile = path.join(api.dataDir, "update-run.json");
  api.route("GET", "/updates/run", () => {
    let run: { steps?: Array<{ key: string; state: string }>; error?: string } | null;
    try {
      run = JSON.parse(fs.readFileSync(runFile, "utf-8")) as typeof run;
    } catch {
      return { body: { run: null } };
    }
    // A step that failed after it took the old daemon down: the chain kept the failure, so the run stops on it here.
    const failure = updater.lastFailure();
    if (run && !run.error && failure && Array.isArray(run.steps) && run.steps.some((s) => s.key === failure.step && s.state !== "done")) {
      run = { ...run, error: failure.error, steps: run.steps.map((s) => (s.key === failure.step ? { ...s, state: "failed" } : s)) };
    }
    return { body: { run } };
  });
  api.route("PUT", "/updates/run", (req) => {
    const run = (req.body as { run?: unknown } | undefined)?.run ?? null;
    if (run === null) fs.rmSync(runFile, { force: true });
    else fs.writeFileSync(runFile, JSON.stringify(run));
    return { body: { ok: true } };
  });
  api.route("POST", "/updates/restart", (req) => stepRoute("restart", req.body));
  api.route("POST", "/updates/studio", (req) => stepRoute("studio", req.body));
  // Another project installed a newer Studio: move this one to it through the same Studio step, or keep this version.
  registerVersionNotice(api, (version) => {
    updater.targetInstalled(version);
    return stepRoute("studio", {});
  });
  api.route("POST", "/updates/plugin", (req) => stepRoute("plugin", req.body));
  api.route("POST", "/updates/ueMcp", async (req) => {
    const version = String((req.body as { version?: unknown } | undefined)?.version ?? "");
    const r = await updater.updateUeMcp(version, consentOf(req.body));
    if (r.request) return heldStep(r.request, r.error, r.subagents);
    return r.ok ? { body: { ok: true } } : { status: 500, body: { ok: false, error: r.error } };
  });
  // Restart now: end the turns in progress and run the waiting steps.
  api.route("POST", "/updates/deferred/now", async () => {
    if (updates.steps().length === 0) return { status: 404, body: { error: "no update is waiting" } };
    const r = await updates.runNow();
    return r.ok ? { status: 202, body: r } : { status: 500, body: { error: r.error } };
  });

  api.route("GET", "/vcs/changes", async () => ({ body: await listChanges(api.projectDir) }));
  api.route("GET", "/vcs/diff", async (req) => {
    const file = req.query.path;
    if (typeof file !== "string" || !file) return bad("query must name ?path=");
    return { body: await diffOf(api.projectDir, file) };
  });

  /** The sign-in plans' usage as their services last reported it, for the sign-ins still signed in; `now` lets a client place the readings in time. */
  api.route("GET", "/plan-usage", () => {
    const on = signedIn();
    // keys: each API key's and endpoint's last seven days (#676), named as the settings name them now.
    const keys = keySpend.recent(7).map((d) => ({ ...d, name: endpointName(d.key) ?? `${PROVIDERS[d.key as KeyProviderId]?.name ?? d.key} key` }));
    // unverified: ChatGPT's plan headers until a live reply has carried them (#676), for a signed-in ChatGPT only.
    const unverified = planUsage.unverified().filter((u) => on[u.signIn]);
    return { body: { plans: planUsage.list().filter((p) => on[p.signIn]), keys, unverified, now: Date.now() } };
  });

  api.route("GET", "/models", async () => {
    // The login check runs a process; the minute timer keeps it fresh, so the list only waits for a stale one.
    const claude = Date.now() - claudeCheckedAt > 60_000 ? refreshClaude() : Promise.resolve();
    await Promise.all([refreshChatgptModels(), claude.then(() => claudeModels.refresh(claudeAccount()))]);
    return { body: await catalog.catalog(signedIn(), coverage(), { endpoints: endpoints.list(), routeOrder: settings.routeOrder() }) };
  });

  const noSignIn = (id: string) => ({ status: 404, body: { error: `no sign-in ${id}` } });
  api.route("GET", "/signin/:id", (req) => {
    const f = signinOf(req.params.id);
    return f ? { body: f.view() } : noSignIn(req.params.id);
  });
  api.route("POST", "/signin/:id", async (req) => {
    const f = signinOf(req.params.id);
    return f ? { body: await f.start() } : noSignIn(req.params.id);
  });
  api.route("DELETE", "/signin/:id", (req) => {
    const f = signinOf(req.params.id);
    if (!f) return noSignIn(req.params.id);
    f.cancel();
    return { status: 204 };
  });

  // Plan and usage from the gateway, for the Account tab.
  api.route("GET", "/account", async () => {
    await refreshAccount();
    const token = accountToken();
    if (!token) {
      const out: StudioAccountResponse = { signedIn: false, reason: "Not signed in." };
      return { body: out };
    }
    try {
      const res = await fetchUsage(token);
      if (res.status === 401) return { body: { signedIn: false, reason: "The sign-in has expired. Sign in again." } satisfies StudioAccountResponse };
      if (!res.ok) return { status: 502, body: { error: `gateway ${res.status}` } };
      const usage = (await res.json()) as AccountUsage;
      const out: StudioAccountResponse = { signedIn: true, usage, manageUrl: process.env.UE_MCP_STUDIO_MANAGE_URL ?? null };
      return { body: out };
    } catch (e) {
      return { status: 502, body: { error: `gateway unreachable: ${e instanceof Error ? e.message : String(e)}` } };
    }
  });
  api.route("PUT", "/settings", async (req) => {
    try {
      const u = (req.body ?? {}) as StudioSettingsUpdate;
      if (u.signOut === "chatgpt") {
        await chatgpt.signOut();
        chatgptList = null;
        delete u.signOut;
      }
      settings.update(u);
      if (u.signOut === "studio") {
        account.changed();
        api.events.publish("settings.changed", {});
      }
      return { body: view() };
    } catch (e) {
      return bad(e instanceof Error ? e.message : String(e));
    }
  });

  // Sessions from 0.1.3 to 0.1.22, which kept their Claude conversations in Studio's own home, continue from Claude Code's.
  try {
    const ids = store.all().flatMap((x) => [x.sdkSession ?? "", ...(x.sdkPast ?? [])]);
    const copied = restoreTranscripts(ids, studioClaudeHome(), claudeHome(), api.projectDir);
    if (copied) api.log.info(`copied ${copied} Claude conversation(s) into Claude Code's home`);
  } catch (e) {
    api.log.warn("could not copy Claude conversations into Claude Code's home", e);
  }
  // The clients' watch of each session: every saved change as one studio.session.ops event, which the relay carries too.
  const watch = new SessionWatch((id) => {
    const s = store.get(id);
    return s ? SessionStore.detail(s, (callId) => runner.canMessage(s, callId)) : null;
  }, (ops) => api.events.publish("session.ops", ops as unknown as Record<string, unknown>));
  store.onChange = (id, deleted) => (deleted ? watch.forget(id) : watch.changed(id));
  api.route("GET", "/sessions", () => ({ body: { sessions: store.all().map(SessionStore.summary) } }));
  api.route("POST", "/sessions", () => ({ status: 201, body: SessionStore.detail(store.blank()) }));
  api.route("GET", "/sessions/:id", (req) => {
    const s = store.get(req.params.id);
    if (!s) return missing(req.params.id);
    const detail = SessionStore.detail(s, (callId) => runner.canMessage(s, callId));
    if (req.query.sync === undefined) return { body: detail };
    const count = (v: unknown) => (typeof v === "string" && /^\d+$/.test(v) ? Number(v) : undefined);
    return { body: syncOf(detail, typeof req.query.have === "string" ? req.query.have : undefined, { tail: count(req.query.tail), before: count(req.query.before) }, watch.seq(s.id)) };
  });
  // One subagent's own entries, a page at a time, whatever part of the main transcript the client holds.
  api.route("GET", "/sessions/:id/agents/:callId", (req) => {
    const s = store.get(req.params.id);
    if (!s) return missing(req.params.id);
    if (!s.transcript.some((t) => t.kind === "tool" && t.call.name === "agent" && t.call.id === req.params.callId)) return { status: 404, body: { error: `no subagent ${req.params.callId}` } };
    const count = (v: unknown) => (typeof v === "string" && /^\d+$/.test(v) ? Number(v) : undefined);
    return { body: threadOf(s.transcript, req.params.callId, { tail: count(req.query.tail), before: count(req.query.before) }) };
  });
  api.route("GET", "/sessions/:id/calls/:callId/result", (req) => {
    const s = store.get(req.params.id);
    if (!s) return missing(req.params.id);
    const result = resultOf(SessionStore.detail(s).transcript, req.params.callId);
    return result === null ? { status: 404, body: { error: `no call ${req.params.callId}` } } : { body: { result } };
  });
  // Export a chat (#22): Markdown or JSON, secrets redacted, file contents left out on request.
  api.route("GET", "/sessions/:id/export", (req) => {
    const s = store.get(req.params.id);
    if (!s) return missing(req.params.id);
    const format = req.query.format === "json" ? "json" : req.query.format === "markdown" || req.query.format === undefined ? "markdown" : null;
    if (!format) return bad("format must be markdown or json");
    // A long result the session keeps apart is read back, so the export has every output.
    const full = SessionStore.detail(s).transcript;
    const transcript = s.transcript.map((t) => {
      if (t.kind !== "tool" || t.call.result !== undefined || t.call.resultSize === undefined) return t;
      const result = resultOf(full, t.call.id);
      return result === null ? t : { ...t, call: { ...t.call, result } };
    });
    return { body: exportSession({ id: s.id, title: s.title, createdAt: s.createdAt, updatedAt: s.updatedAt, model: s.model, mode: s.mode, tokens: s.tokens, transcript }, { format, stripFiles: req.query.files === "strip" }) };
  });
  api.route("DELETE", "/sessions/:id", (req) => {
    const s = store.get(req.params.id);
    if (!s) return missing(req.params.id);
    forms.dropSession(s.id);
    runner.stopAll(s.id);
    deleteTranscripts([s.sdkSession ?? "", ...(s.sdkPast ?? [])], claudeHome(), api.projectDir);
    store.delete(s.id);
    attachments.removeSession(s.id);
    return { status: 204 };
  });
  api.route("PUT", "/sessions/:id", (req) => {
    const s = store.get(req.params.id);
    if (!s) return missing(req.params.id);
    const u = (req.body ?? {}) as SessionUpdate;
    if (u.title !== undefined && (typeof u.title !== "string" || !u.title.trim())) return bad("title must be a non-empty string");
    if (u.archived !== undefined && typeof u.archived !== "boolean") return bad("archived must be a boolean");
    if (u.title !== undefined) s.title = u.title.trim().slice(0, 120);
    if (u.archived !== undefined) s.archived = u.archived;
    store.save(s);
    api.events.publish("session.changed", { sessionId: s.id, status: s.status, waitingCause: s.waitingCause });
    return { body: SessionStore.summary(s) };
  });
  // The session's own model (#553): the composer's picker sets it; null goes back to the Settings default. Its next reply runs on it.
  api.route("PUT", "/sessions/:id/model", (req) => {
    const s = store.get(req.params.id);
    if (!s) return missing(req.params.id);
    const parsed = parseSessionModel(req.body);
    if (!parsed.ok) return bad(parsed.error);
    s.choice = parsed.choice;
    store.save(s, { touch: false });
    api.events.publish("session.changed", { sessionId: s.id, status: s.status, waitingCause: s.waitingCause });
    return { body: { choice: s.choice } };
  });
  // Ask or Agent (#20). The agent is told at its next message; a call already running finishes.
  api.route("PUT", "/sessions/:id/mode", (req) => {
    const s = store.get(req.params.id);
    if (!s) return missing(req.params.id);
    const mode = (req.body as { mode?: unknown } | null)?.mode;
    if (!SESSION_MODES.includes(mode as SessionMode)) return bad(`mode must be one of ${SESSION_MODES.join(", ")}`);
    const next = mode === "agent" ? undefined : (mode as SessionMode);
    if (s.mode !== next) {
      s.mode = next;
      s.notes.push(modeNote(mode as SessionMode));
      store.save(s, { touch: false });
      api.events.publish("session.changed", { sessionId: s.id, status: s.status, waitingCause: s.waitingCause });
    }
    return { body: { mode: s.mode ?? "agent" } };
  });
  // The user approves the proposed plan, as proposed or with the steps edited (#21): the session switches to
  // Agent mode and the agent is sent the steps to carry out, ticking them with update_plan.
  api.route("POST", "/sessions/:id/plan/approve", (req) => {
    const s = store.get(req.params.id);
    if (!s) return missing(req.params.id);
    const r = approvePlan(s, (req.body as { steps?: unknown } | null)?.steps);
    if ("error" in r) return r.conflict ? { status: 409, body: { error: r.error } } : bad(r.error);
    store.save(s);
    api.events.publish("session.changed", { sessionId: s.id, status: s.status, waitingCause: s.waitingCause });
    runner.send(s.id, r.message).catch((e) => api.log.warn(`the approved plan in session ${s.id} did not reach the agent`, e));
    return { body: { plan: s.plan } };
  });
  // A dropped or pasted file, saved before the message that carries it is sent.
  api.route("POST", "/sessions/:id/attachments", (req) => {
    if (!store.get(req.params.id)) return missing(req.params.id);
    try {
      const saved = attachments.save(req.params.id, req.body as AttachmentUpload);
      // A part of a file sent in several: taken, the file still coming.
      if (!saved) return { status: 202, body: { received: true } };
      const { path: _path, ...a } = saved;
      return { status: 201, body: a };
    } catch (e) {
      return bad(e instanceof Error ? e.message : String(e));
    }
  });
  // The file itself, for the panel's thumbnails and downloads.
  api.route("GET", "/sessions/:id/attachments/:aid", (req) => {
    const a = attachments.get(req.params.id, req.params.aid);
    if (!a) return { status: 404, body: { error: "no such attachment" } };
    return { headers: { "content-type": a.type, "content-disposition": `inline; filename="${a.name.replace(/"/g, "")}"` }, body: fs.readFileSync(a.path) };
  });
  // Videos in the chat: the size that plays for this account, and a smaller copy of one that does not.
  registerVideoRoutes(api, {
    attachments,
    usage: async () => {
      const token = await account.token();
      if (!token) return null;
      const res = await fetchAccountUsage(settings.gatewayUrl(), token, fetch, AbortSignal.timeout(10_000));
      return res.ok ? ((await res.json()) as AccountUsage) : null;
    },
  });
  api.route("PUT", "/sessions/:id/draft", (req) => {
    const s = store.get(req.params.id);
    if (!s) return missing(req.params.id);
    const draft = (req.body as { draft?: unknown } | undefined)?.draft;
    if (typeof draft !== "string") return bad("body must be { draft: string }");
    s.draft = draft;
    store.save(s);
    return { status: 204 };
  });
  api.route("POST", "/sessions/:id/seen", (req) => {
    const s = store.get(req.params.id);
    if (!s) return missing(req.params.id);
    const id = (req.body as { id?: unknown } | undefined)?.id;
    if (typeof id !== "string" || !id) return bad("body must be { id: string }");
    if (!(s.seen ?? []).includes(id)) {
      s.seen = [...(s.seen ?? []), id];
      store.save(s);
    }
    return { status: 204 };
  });
  // Finished subagents the user takes off the thread list; kept with the session, so a reload keeps them off.
  api.route("POST", "/sessions/:id/dismissed", (req) => {
    const s = store.get(req.params.id);
    if (!s) return missing(req.params.id);
    const ids = (req.body as { ids?: unknown } | undefined)?.ids;
    if (!Array.isArray(ids) || !ids.every((x) => typeof x === "string")) return bad("body must be { ids: string[] }");
    if (SessionStore.dismiss(s, ids as string[]).length) {
      store.save(s);
      api.events.publish("session.changed", { sessionId: s.id, status: s.status, waitingCause: s.waitingCause });
    }
    return { body: { dismissed: s.dismissed ?? [] } };
  });
  /** A message's text and the session files it carries, or why the body is not one. */
  const messageBody = (sessionId: string, body: unknown): { text: string; files: Array<NonNullable<ReturnType<typeof attachments.get>>> } | { error: string } => {
    const b = body as { text?: unknown; attachments?: unknown } | undefined;
    const text = typeof b?.text === "string" ? b.text : "";
    const ids = Array.isArray(b?.attachments) ? b.attachments.filter((x): x is string => typeof x === "string") : [];
    if (!text.trim() && ids.length === 0) return { error: "body must be { text: string, attachments?: string[] } with text or a file" };
    const files = ids.map((a) => attachments.get(sessionId, a));
    if (files.some((f) => !f)) return { error: "an attachment is missing; add the file again" };
    return { text, files: files as Array<NonNullable<(typeof files)[number]>> };
  };
  /** A Stop's side effects beside the runner's: open forms close, and nothing waits on the editor for this session. */
  const stopSide = (id: string) => {
    forms.cancelSession(id);
    busy.endWait();
  };
  // now: true stops a running turn, as Stop does, and sends this message in its place, ahead of the queue.
  api.route("POST", "/sessions/:id/messages", (req) => {
    const s = store.get(req.params.id);
    if (!s) return missing(req.params.id);
    const m = messageBody(s.id, req.body);
    if ("error" in m) return bad(m.error);
    const now = (req.body as { now?: unknown } | undefined)?.now === true;
    const running = s.status === "running" || s.status === "waiting";
    // While the main agent waits only on its subagents, or they run on after its reply, it takes the message at once and they keep working.
    // Otherwise it waits behind the turn, as a queued message does.
    if (running && !now && !runner.mainFree(s.id)) {
      runner.enqueue(s.id, m.text, m.files.map(({ path: _p, ...a }) => a));
      return { status: 202, body: { sessionId: s.id, to: "queue" } };
    }
    if (running && !runner.keepsSubagents(s.id)) stopSide(s.id);
    // The turn runs past this response; its progress is on the event stream.
    runner.sendNow(s.id, m.text, m.files).catch((e) => api.log.warn(`turn in session ${s.id} failed`, e));
    return { status: 202, body: { sessionId: s.id } };
  });
  // A /flow from its form: the flow and the params the form gave.
  api.route("POST", "/sessions/:id/flow", (req) => {
    const s = store.get(req.params.id);
    if (!s) return missing(req.params.id);
    const b = (req.body ?? {}) as { name?: unknown; params?: unknown; text?: unknown };
    if (typeof b.name !== "string" || !b.name.trim()) return bad("body must be { name: string, params?: object, text?: string }");
    if (b.params !== undefined && (typeof b.params !== "object" || b.params === null || Array.isArray(b.params))) return bad("params is an object of the flow's inputs");
    if (b.text !== undefined && typeof b.text !== "string") return bad("text is the message the chat shows");
    // During a turn the runner queues the card's command behind it, as a message queues.
    const request: FlowRunRequest = { name: b.name.trim(), params: (b.params as Record<string, unknown> | undefined) ?? {}, ...(b.text ? { text: b.text as string } : {}) };
    runner.flow(s.id, request).catch((e) => api.log.warn(`flow in session ${s.id} failed`, e));
    return { status: 202, body: { sessionId: s.id } };
  });
  api.route("GET", "/actions", async () => {
    try {
      return { body: { actions: await actionCatalog.list() } };
    } catch (e) {
      return { status: 500, body: { error: e instanceof Error ? e.message : String(e) } };
    }
  });
  api.route("GET", "/actions/:name", async (req) => {
    const parts = splitActionName(req.params.name);
    if (!parts) return bad("name an action as category.method");
    try {
      return { body: await actionCatalog.describe(parts.category, parts.method) };
    } catch (e) {
      return { status: 404, body: { error: e instanceof Error ? e.message : String(e) } };
    }
  });
  // A /action from its form: the action and the args the form gave.
  api.route("POST", "/sessions/:id/action", (req) => {
    const s = store.get(req.params.id);
    if (!s) return missing(req.params.id);
    const b = (req.body ?? {}) as { category?: unknown; method?: unknown; args?: unknown; text?: unknown };
    if (typeof b.category !== "string" || typeof b.method !== "string" || !splitActionName(`${b.category}.${b.method}`)) return bad("body must be { category: string, method: string, args?: object, text?: string }");
    if (b.args !== undefined && (typeof b.args !== "object" || b.args === null || Array.isArray(b.args))) return bad("args is an object of the action's parameters");
    if (b.text !== undefined && typeof b.text !== "string") return bad("text is the message the chat shows");
    // During a turn the runner queues the card's command behind it, as a message queues.
    const request: ActionRunRequest = { category: b.category, method: b.method, args: (b.args as Record<string, unknown> | undefined) ?? {}, ...(b.text ? { text: b.text as string } : {}) };
    runner.action(s.id, request).catch((e) => api.log.warn(`action in session ${s.id} failed`, e));
    return { status: 202, body: { sessionId: s.id } };
  });
  registerQueueRoutes(api, { store, runner, messageBody, stopSide });
  // Edit one of the user's messages. "rewind" (the default) cuts this conversation back to it and sends the
  // new text as a new turn; "fork" leaves this session as it is and continues from the new text in a copy.
  api.route("POST", "/sessions/:id/transcript/:index/edit", async (req) => {
    const s = store.get(req.params.id);
    if (!s) return missing(req.params.id);
    const index = Number(req.params.index);
    const body = (req.body ?? {}) as { text?: unknown; mode?: unknown };
    const text = body.text;
    if (typeof text !== "string" || !text.trim()) return bad("body must be { text: string, mode?: \"rewind\" | \"fork\" } with text");
    if (body.mode !== undefined && body.mode !== "rewind" && body.mode !== "fork") return bad('mode is "rewind" or "fork"');
    const entry = Number.isInteger(index) ? s.transcript[index] : undefined;
    if (!entry || entry.kind !== "user" || entry.parent) return bad(`entry ${req.params.index} is not one of your messages`);
    if (body.mode === "fork") {
      const forked = await runner.forkAt(s.id, index, text);
      return forked ? { status: 201, body: { sessionId: forked } } : bad(`entry ${req.params.index} is not one of your messages`);
    }
    if (s.status === "running" || s.status === "waiting") stopSide(s.id);
    runner.editMessage(s.id, index, text).catch((e) => api.log.warn(`edit in session ${s.id} failed`, e));
    return { status: 202, body: { sessionId: s.id } };
  });
  // Stop one subagent; the turn goes on without it.
  api.route("POST", "/sessions/:id/agents/:callId/stop", (req) => {
    if (!store.get(req.params.id)) return missing(req.params.id);
    return runner.stopSubagent(req.params.id, req.params.callId) ? { status: 204 } : { status: 404, body: { error: `no running subagent ${req.params.callId}` } };
  });
  // Resume a subagent that stopped or failed: it goes on in its kept conversation under a new agent call.
  api.route("POST", "/sessions/:id/agents/:callId/resume", (req) => {
    if (!store.get(req.params.id)) return missing(req.params.id);
    try {
      return { status: 202, body: { callId: runner.resumeSubagent(req.params.id, req.params.callId).callId } };
    } catch (e) {
      return { status: 409, body: { error: e instanceof Error ? e.message : String(e) } };
    }
  });
  // A message written in a subagent's thread. A running subagent reads it at its next step, and nothing
  // stops: not it, not the main agent, not the other subagents. One that has finished cannot read it: it
  // goes to the main agent instead (queued behind a running reply unless now: true), saying whose thread it came from.
  api.route("POST", "/sessions/:id/agents/:callId/messages", async (req) => {
    const s = store.get(req.params.id);
    if (!s) return missing(req.params.id);
    const m = messageBody(s.id, req.body);
    if ("error" in m) return bad(m.error);
    const callId = req.params.callId;
    if (!s.transcript.some((t) => t.kind === "tool" && t.call.id === callId && t.call.name === "agent")) return { status: 404, body: { error: `no subagent ${callId}` } };
    if (runner.canMessage(s, callId)) {
      // A subagent's inbox takes text: files go in as their saved paths, which its tools can read.
      const withFiles = m.files.length
        ? `${m.text}\n\n${m.files.map((f) => `[Attached file] ${f.name} (${f.type}), saved at ${f.path}. Read it with read_file, or import it with ue-mcp.`).join("\n")}`
        : m.text;
      if (await runner.messageSubagent(s.id, callId, withFiles)) return { status: 202, body: { sessionId: s.id, to: "subagent" } };
      // Its turn could not take it after all (it ended meanwhile, or runs in a host from an older Studio): the main agent has it.
    }
    const now = (req.body as { now?: unknown } | undefined)?.now === true;
    const running = s.status === "running" || s.status === "waiting";
    if (running && !now && !runner.mainFree(s.id)) {
      runner.enqueue(s.id, m.text, m.files.map(({ path: _p, ...a }) => a), callId);
      return { status: 202, body: { sessionId: s.id, to: "queue" } };
    }
    if (running && !runner.keepsSubagents(s.id)) stopSide(s.id);
    runner.sendNow(s.id, m.text, m.files, callId).catch((e) => api.log.warn(`turn in session ${s.id} failed`, e));
    return { status: 202, body: { sessionId: s.id, to: "main" } };
  });
  // The user's answer to a command or file change the agent asked to make.
  api.route("POST", "/sessions/:id/approvals/:approvalId", (req) => {
    if (!store.get(req.params.id)) return missing(req.params.id);
    const decision = (req.body as { decision?: unknown } | undefined)?.decision;
    if (decision !== "allow" && decision !== "session" && decision !== "deny") return bad("body must be { decision: allow | session | deny }");
    return runner.answerApproval(req.params.id, req.params.approvalId, decision as ApprovalDecision)
      ? { status: 204 }
      : { status: 404, body: { error: `no approval ${req.params.approvalId} is waiting` } };
  });
  // Compact now and /compact: summarise the conversation to free context; the transcript stays whole.
  api.route("POST", "/sessions/:id/compact", (req) => {
    const s = store.get(req.params.id);
    if (!s) return missing(req.params.id);
    const instructions = (req.body as { instructions?: unknown } | undefined)?.instructions;
    if (instructions !== undefined && typeof instructions !== "string") return bad("body must be { instructions?: string }");
    // During a turn the compaction waits behind it as a queued /compact, which runs when the turn ends.
    if (s.status === "running" || s.status === "waiting") {
      const queued = runner.enqueue(s.id, `/compact ${instructions ?? ""}`.trim(), []);
      return { status: 202, body: { sessionId: s.id, queued } };
    }
    if (!hasConversation(s)) return { status: 409, body: { error: "there is nothing to compact yet" } };
    runner.compact(s.id, instructions ?? "").catch((e) => api.log.warn(`compacting session ${s.id} failed`, e));
    return { status: 202, body: { sessionId: s.id } };
  });
  // Retry on a failed turn: the message it answered goes to the model again.
  api.route("POST", "/sessions/:id/retry", (req) => {
    const s = store.get(req.params.id);
    if (!s) return missing(req.params.id);
    if (s.status === "running" || s.status === "waiting") return { status: 409, body: { error: "a turn is already in progress" } };
    if (!hasConversation(s)) return { status: 409, body: { error: "there is nothing to retry yet; send a message" } };
    runner.retry(s.id).catch((e) => api.log.warn(`retrying session ${s.id} failed`, e));
    return { status: 202, body: { sessionId: s.id } };
  });
  api.route("POST", "/sessions/:id/stop", (req) => {
    if (!store.get(req.params.id)) return missing(req.params.id);
    // With subagents working, Stop ends only the main agent's reply: their forms stay open.
    if (!runner.stopKeepsSubagents(req.params.id)) forms.cancelSession(req.params.id);
    runner.stop(req.params.id);
    // Nothing waits on the editor attaching after a Stop, so the banner stops saying it does.
    busy.endWait();
    return { status: 204 };
  });

  // Asset names in the chat: resolved from disk, opened in the editor on a click.
  const assets = new AssetResolver(api);
  // @-mentions in the composer: assets, actors and files by name (mentions.ts).
  const mentions = new MentionSearch({ host: api, connected: () => api.editors().some((e) => e.connected), busy: () => editorBusy(busy.state()) });
  // A finished call may have created an asset that was missing a moment ago.
  const unwatchAssets = api.events.subscribe((e) => {
    if (/tool\.finished$/.test(e.type)) {
      assets.forgetMissing();
      mentions.forget();
    }
  });
  api.route("POST", "/mentions/search", async (req) => {
    const b = (req.body ?? {}) as { query?: unknown; kinds?: unknown };
    const kinds = b.kinds === undefined ? undefined : Array.isArray(b.kinds) && b.kinds.every((k) => (MENTION_KINDS as readonly unknown[]).includes(k)) ? (b.kinds as MentionKind[]) : null;
    if (typeof b.query !== "string" || kinds === null) return bad(`body must be { query: string, kinds?: (${MENTION_KINDS.join(" | ")})[] }`);
    const answer = await mentions.search(b.query, kinds);
    // A newer search took this one's place: the UI has dropped it already.
    return answer === SUPERSEDED ? { status: 409, body: { error: "superseded by a newer search" } } : { body: answer };
  });
  api.route("POST", "/assets/resolve", async (req) => {
    const b = (req.body ?? {}) as { refs?: unknown; sessionId?: unknown };
    const refs = Array.isArray(b.refs) ? (b.refs as Array<{ token?: unknown; at?: unknown }>) : null;
    if (!refs || !refs.every((r) => r && typeof r.token === "string" && (r.at === undefined || Number.isInteger(r.at)))) {
      return bad("body must be { refs: [{ token: string, at?: integer }], sessionId?: string }");
    }
    const own = typeof b.sessionId === "string" ? store.get(b.sessionId) : null;
    const running = own?.status === "running" || own?.status === "waiting";
    const trace = (name: string, at?: number) => (own ? traceName(own.transcript, name, at, running) : ({ status: "none" } as const));
    return { body: { results: await assets.resolve(refs as AssetRef[], trace) } };
  });
  api.route("POST", "/assets/missed", async (req) => {
    const line = missLine(req.body);
    if (!line) return bad("body must be { name: string, candidates: integer }");
    api.log.warn(line);
    return { status: 204 };
  });
  api.route("POST", "/assets/open", async (req) => {
    const r = await openAsset({
      host: api,
      connected: () => api.editors().some((e) => e.connected),
      busy: () => busy.state(),
      track: async (f) => {
        const id = busy.start({ category: "editor", action: "open_asset", source: "studio" });
        try {
          return await f();
        } finally {
          busy.finish(id);
        }
      },
      resolver: assets,
    }, (req.body as { path?: unknown } | undefined)?.path);
    return r;
  });

  registerChangeRoutes(api, store);
  registerBackupRoutes(api, store);
  registerBlueprintReviewRoutes(api, {
    connected: () => route() !== null,
    // A review reads; the session starts in Ask mode so it cannot change the Blueprint (#20).
    create: (title) => {
      const s = store.create(title);
      s.mode = "ask";
      s.notes.push(modeNote("ask").replace("The user switched this session to", "This session is in"));
      store.save(s);
      return s;
    },
    send: (id, text) => runner.send(id, text),
  });
  registerQuickRoute(api, {
    connected: () => route() !== null,
    create: (title, mode) => {
      const s = store.create(title);
      if (mode !== "agent") {
        s.mode = mode;
        // Told with the first message, as a switch in the composer is.
        s.notes.push(modeNote(mode).replace("The user switched this session to", "This session is in"));
        store.save(s);
      }
      return s;
    },
    send: (id, text) => runner.send(id, text),
    detail: (id) => {
      const s = store.get(id);
      return s ? SessionStore.detail(s) : undefined;
    },
  });

  api.route("GET", "/editor/log", () => ({ body: editorLogTail(api.projectDir) }));
  if (packageDir) registerWindowRoutes(api, { busy, stopSession: (id) => runner.stop(id), window: () => daemonWindowHost(api, packageDir, agentVersion) });

  const notifications = registerNotifications(api, {
    project: projectName(api.projectDir),
    session: (id) => store.get(id) as NotifySession | undefined,
    window: (model) => knownWindow(model),
    // A hub run that changed, read from the daemon's own route, for Playtest needs you and Playtest finished.
    hubRun: async (runId) => {
      const at = offersHub(api) ? endpoint() : null;
      if (!at) return null;
      const r = await fetch(`http://127.0.0.1:${at.port}/v1/hub/runs/${encodeURIComponent(runId)}`, { headers: { authorization: `Bearer ${at.token}` } });
      return r.ok ? ((await r.json()) as RunRecord) : null;
    },
  });
  presence = notifications.notifier.presence;

  runner.recover();
  return {
    runner,
    // The daemon is stopping: the hub, which is the daemon's, stops its own runs.
    shutdown: async () => {},
    dispose: () => {
      notifications.dispose();
      unobserve();
      unwatchAssets();
      unwatchPlugins();
      updates.stop();
      unregisterModel();
      unregisterSteps();
      dialogs.dispose();
      unconfigureHub();
      watch.dispose();
      runner.dispose();
      // A save Windows refused earlier gets one more try before the daemon goes.
      store.flush();
    },
  };
}
