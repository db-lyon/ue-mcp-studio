import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { HubRecordsContext, type HubRecords } from "./chat/HubRecordLink";
import type { StudioTheme } from "@ue-mcp-studio/shared";
import { api } from "./api";
import { applyTheme } from "./theme";
import { useDaemon, type DaemonState } from "./state";
import { openDocs } from "./native";
import { useUpdateCount } from "./views/Updates";
import { UpdateRunner } from "./views/UpdateOverlay";
import { FeedbackDialog } from "./views/Feedback";
import { ShortcutsDialog } from "./views/Shortcuts";
import { FileViewerProvider } from "./chat/FileViewer";
import { ChatView } from "./views/Chat";
import { ChangesView } from "./views/Changes";
import { LiveButton, LiveProvider } from "./chat/PieLive";
import { SettingsHub } from "./views/SettingsHub";
import { sectionOf, type SettingsSection } from "./views/settings/sections";
import { VcsChip } from "./chat/VcsChip";
import { EditorBanner } from "./views/EditorBanner";
import { DialogBanner } from "./views/DialogBanner";
import { PendingDisruptions } from "./views/PendingDisruptions";
import { VersionNotice } from "./views/VersionNotice";
import { RemoteApprovalBanner } from "./views/remote/approvals";
import { RemoteLock } from "./views/remote/RemoteLock";
import { DockToggle } from "./views/DockToggle";
import { NavDrawer } from "./views/NavDrawer";
import { HubView } from "./views/hub/Hub";
import { useExperiments, useHubOverview } from "./views/hub/state";
import { NARROW, useMedia } from "./layout";
import { pushLocation, readLocation, writeLocation } from "./location";
import { useSessionFocus } from "./focus";
import { useNotifications, usePresence, useWebPush } from "./notify";
import { replaceStaleWindow } from "./window-version";
import { RefusalPending, RefusedScreen, useRefusal } from "./views/Refused";
import { ErrorBoundary } from "./views/ErrorBoundary";
import { onRemotePage } from "./connection";
import { hubPath, projectListUrl, viewportAllowed, type HubRoute } from "@ue-mcp-studio/client-core";
import { parseTestId } from "ue-mcp/hub";
import { LeaseBar, useLease } from "./held";
import { BarProjectSwitch } from "./views/ProjectSwitch";
import { Slot } from "./extensions/Slot";

const NO_CTX = {};

const TABS = ["Chat", "Changes", "Playtests", "Settings"] as const;
// Playtests shows only with the Playtest Hub experiment on.
const WITHOUT_PLAYTESTS: readonly (typeof TABS)[number][] = TABS.filter((t) => t !== "Playtests");
type Tab = (typeof TABS)[number];

/** Studio, or the one screen that says it needs a newer ue-mcp. */
export function App() {
  const daemon = useDaemon();
  const [attempt, setAttempt] = useState(0);
  const refusal = useRefusal(daemon.health, attempt);
  /** Open Studio anyway: the check never answered, and the user chose not to wait for it. */
  const [skipCheck, setSkipCheck] = useState(false);
  const check = () => {
    setAttempt((n) => n + 1);
    daemon.refresh();
  };
  const switchProject = onRemotePage() ? () => window.location.assign(projectListUrl(window.location.origin)) : undefined;
  useEffect(() => {
    api.settings().then((s) => void applyTheme(s.theme), () => void applyTheme("ue-mcp"));
  }, []);
  // The PIN lock sits outside the loading gate: a locked computer holds the first requests
  // until the PIN is in, so the lock screen must show before Studio has loaded anything.
  return (
    <>
      {refusal === undefined && !skipCheck ? (
        <RefusalPending key={attempt} onCheck={check} onOpen={() => setSkipCheck(true)} onSwitch={switchProject} />
      ) : refusal ? (
        <RefusedScreen refusal={refusal} onCheck={check} onSwitch={switchProject} />
      ) : (
        <Studio daemon={daemon} />
      )}
      <RemoteLock />
    </>
  );
}

function Studio({ daemon }: { daemon: DaemonState }) {
  // Where the panel was, from the URL's hash: a reload, or ue-mcp back on a new port, lands there.
  // A paired browser names the open project in the drawer and switches to the relay's list of every project.
  const remote = onRemotePage();
  const [tab, setTab] = useState<Tab>(() => readLocation().tab);
  // null: the section list, which only a narrow panel shows on its own.
  const [section, setSection] = useState<SettingsSection | null>(() => sectionOf(readLocation().section));
  // The live viewport (LiveProvider), for a paired browser only: Studio on the computer shows none.
  const liveAllowed = viewportAllowed(onRemotePage());
  const settingsFromChat = useCallback((s: SettingsSection) => { setSection(s); setTab("Settings"); }, []);
  useEffect(() => writeLocation({ tab, section: tab === "Settings" ? section : null }), [tab, section]);
  // Studio's window moves the panel by its hash when it is asked to open somewhere (the UE-MCP app's Update).
  useEffect(() => {
    const follow = () => {
      const at = readLocation();
      setTab(at.tab);
      if (at.tab === "Settings") setSection(sectionOf(at.section));
    };
    window.addEventListener("hashchange", follow);
    return () => window.removeEventListener("hashchange", follow);
  }, []);
  // The editor's quick ask started a session: show it, from any tab.
  useSessionFocus(daemon.events, (session) => {
    writeLocation({ tab: "Chat", session });
    setTab("Chat");
  }, (to) => {
    // No model is connected: the quick ask points at the model picker.
    const next = sectionOf(to);
    if (next) setSection(next);
    setTab("Settings");
  });
  const [feedback, setFeedback] = useState(false);
  const [shortcuts, setShortcuts] = useState(false);
  const narrow = useMedia(NARROW);
  const [drawer, setDrawer] = useState(false);
  const [projectName, setProjectName] = useState<string | null>(null);
  useEffect(() => {
    if (remote) api.about().then((a) => setProjectName(a.name ?? null), () => undefined);
  }, [remote]);
  const switchProject = () => window.location.assign(projectListUrl(window.location.origin));
  useEffect(() => {
    if (!narrow) setDrawer(false);
  }, [narrow]);
  // A wide panel always has a section open, General first, as the rail lists it; a narrow one starts on the section list.
  useEffect(() => {
    if (tab === "Settings" && section === null && !narrow) setSection("general");
  }, [tab, section, narrow]);
  /** A request for the chat to show a session, or its list (null); `n` tells requests apart. */
  const [chatNav, setChatNav] = useState<{ session: string | null; n: number }>({ session: null, n: 0 });
  const openChat = (session: string | null) => {
    writeLocation({ tab: "Chat", session });
    setTab("Chat");
    setChatNav((c) => ({ session, n: c.n + 1 }));
  };
  const newSession = () => void api.newSession().then((d) => openChat(d.id), () => openChat(null));
  // The Playtest Hub experiment: the tab shows, draws the hub, and counts the manual checks waiting for a verdict.
  const experiments = useExperiments(daemon.events);
  const hubOn = experiments?.playtestHub === true;
  const hub = useHubOverview(daemon, hubOn);
  const shownTabs = hubOn ? TABS : WITHOUT_PLAYTESTS;
  const openHub = useCallback((route: HubRoute) => {
    pushLocation({ tab: "Playtests", sub: hubPath(route) || null });
    setTab("Playtests");
  }, []);
  // Notifications on this device; clicking one opens its session, or a hub run on its arrangement.
  useNotifications(daemon.events, (t) => {
    if (t.sessionId) return openChat(t.sessionId);
    if (!t.runId || !hubOn) return;
    const run = hub.overview?.recent.find((r) => r.runId === t.runId);
    const ref = run ? parseTestId(run.test) : null;
    openHub(ref ? { screen: "arrangement", id: ref.arrangement, run: t.runId } : { screen: "runs" });
  });
  usePresence();
  useWebPush();
  const updates = useUpdateCount();
  // While the hub is on, a #/playtests link (in a reply, a tool result, a card) opens that screen on the Playtests tab.
  const hubRecords = useMemo<HubRecords | null>(() => (hubOn ? { open: openHub } : null), [hubOn, openHub]);
  const playtestsWaiting = hubOn ? (hub.overview?.recent ?? []).filter((r) => r.state === "awaiting_verdict").length : 0;
  // While the Playtest Hub holds the editor: the bar that says so, with Release the editor.
  const lease = useLease(daemon);
  // The chat stays mounted once shown, parked while another tab is up, so coming back to it
  // finds the same session, scroll position and composer draft (#40).
  const chatShown = useRef(tab === "Chat");
  if (tab === "Chat") chatShown.current = true;

  useEffect(() => {
    replaceStaleWindow().catch(() => undefined);
  }, []);

  // The bar's Live button while PIE runs, naming the hub's test that plays when there is one.
  const playingCheck = hubOn ? hub.overview?.queue.running[0]?.title ?? null : null;
  const live = <LiveButton check={playingCheck} />;

  // The bar's tools: in the bar when wide, at the foot of the drawer when narrow, never both.
  // Live stays in the bar when narrow, where it can be seen.
  const tools = (
    <div className="bar-tools">
      <Slot name="toolbar.action" ctx={NO_CTX} />
      <DockToggle />
      {!narrow && live}
      <button className="ghost docs-link" onClick={() => setFeedback(true)} title="Report a problem or suggest an idea">Feedback</button>
      <button className="ghost docs-link" onClick={() => void openDocs()} title="The ue-mcp documentation">Docs</button>
      <button className="ghost docs-link" onClick={() => setShortcuts(true)} title="The editor's and the chat's keyboard shortcuts">Shortcuts</button>
      <VcsChip events={daemon.events.filter((e) => e.type === "studio.session.changed")} />
    </div>
  );

  const studio = (
    <FileViewerProvider>
      <div className="app">
        <header className="bar">
          {narrow ? (
            <>
              <button className="ghost bar-menu-button" aria-label="Open navigation" aria-expanded={drawer} onClick={() => setDrawer(true)}>
                <MenuGlyph />
                {updates > 0 && <span className="tab-dot" />}
              </button>
              <span className="bar-title">{tab}</span>
              <span className="spacer" />
              {live}
              <EditorBanner daemon={daemon} compact />
            </>
          ) : (
            <>
              <span className="brand">
                <span className="mark" />
                <span className="name">ue-mcp</span>
                <span className="product">Studio</span>
              </span>
              <nav>
                {shownTabs.map((t) => (
                  <button key={t} className={t === tab ? "tab active" : "tab"} onClick={() => setTab(t)}>
                    {t}
                    {t === "Settings" && updates > 0 && <span className="tab-dot" title={`${updates} ${updates === 1 ? "update" : "updates"} available`} />}
                    {t === "Playtests" && playtestsWaiting > 0 && <span className="tab-count warn" aria-label={`${playtestsWaiting} need you`} title={`${playtestsWaiting} waiting for your verdict`}>{playtestsWaiting}</span>}
                  </button>
                ))}
              </nav>
              <span className="spacer" />
              {/* A paired browser at full width: the open project and the way to every other one, where the drawer has them when narrow. */}
              {remote && <BarProjectSwitch name={projectName} onSwitch={switchProject} />}
              {tools}
              <EditorBanner daemon={daemon} compact />
            </>
          )}
        </header>
        {narrow && (
          <NavDrawer
            open={drawer}
            onClose={() => setDrawer(false)}
            tab={tab}
            session={tab === "Chat" ? readLocation().session : null}
            updates={updates}
            playtestsWaiting={playtestsWaiting}
            showPlaytests={hubOn}
            onTab={setTab}
            onSession={openChat}
            onNewSession={newSession}
            project={remote ? { name: projectName, onSwitch: switchProject } : undefined}
          >
            {tools}
          </NavDrawer>
        )}
        {/* While the connection overlay is up it says the same thing; the banner is for a stream that is up but health failing. */}
        {daemon.error && daemon.streaming && (
          <div className="banner bad banner-actions" role="alert">
            <span className="banner-text">Daemon unreachable: {daemon.error}</span>
            <button className="small-button" onClick={() => daemon.refresh()}>Retry</button>
          </div>
        )}
        <DialogBanner daemon={daemon} />
        <LeaseBar lease={lease} />
        <PendingDisruptions daemon={daemon} />
        <VersionNotice daemon={daemon} />
        <RemoteApprovalBanner onOpenAsk={(o) => { if (o.tab === "Settings") setSection(o.section ?? "general"); setTab(o.tab); }} />
        {!narrow && <EditorBanner daemon={daemon} />}
        <div className="stage">
          {chatShown.current && (
            <main className={tab === "Chat" ? "view-chat" : "view-chat parked"} aria-hidden={tab !== "Chat" || undefined}>
              <ErrorBoundary what="Chat">
                <ChatView daemon={daemon} nav={chatNav} active={tab === "Chat"} onSettings={settingsFromChat} />
              </ErrorBoundary>
            </main>
          )}
          {tab !== "Chat" && (
            <main className={`view-${tab.toLowerCase()}${tab === "Playtests" && hubOn ? " hub-host" : ""}`}>
              <ErrorBoundary what={tab} resetKey={tab}>
                {tab === "Playtests" && (hubOn
                  ? <HubView data={hub} narrow={narrow} />
                  // Before the setting has been read, nothing; with the hub off, the way to turn it on.
                  : experiments === null ? null
                  : <div className="hub-off muted"><p>The Playtest Hub is an experiment. Turn it on in Settings, Experiments.</p><button className="small-button" onClick={() => { setSection("experiments"); setTab("Settings"); }}>Open Experiments</button></div>)}
                {tab === "Changes" && <ChangesView events={daemon.events.filter((e) => e.type === "studio.tool.finished" || e.type === "studio.changes.changed")} onSession={openChat} />}
                {tab === "Settings" && <SettingsHub daemon={daemon} section={section} onSection={setSection} onTheme={(t: StudioTheme) => void applyTheme(t)} updates={updates} narrow={narrow} />}
              </ErrorBoundary>
            </main>
          )}
        </div>
        <UpdateRunner streaming={daemon.streaming} events={daemon.events} />
        {feedback && <FeedbackDialog onClose={() => setFeedback(false)} />}
        {shortcuts && <ShortcutsDialog onClose={() => setShortcuts(false)} />}
      </div>
    </FileViewerProvider>
  );
  const withHeld = <HubRecordsContext.Provider value={hubRecords}>{studio}</HubRecordsContext.Provider>;
  return liveAllowed ? <LiveProvider daemon={daemon} onSettings={settingsFromChat}>{withHeld}</LiveProvider> : withHeld;
}

function MenuGlyph() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
      <path d="M3 5h12M3 9h12M3 13h12" />
    </svg>
  );
}
