/**
 * The editor's state above every screen: stopping, building or starting for a
 * restart or rebuild, step by step with a timer; busy with a ue-mcp call, with
 * a timer and Stop for the turns waiting on it; or not running, with Start.
 * EditorChip is the narrow top bar's form: a dot and a word or two whose
 * press opens the full banner under the bar.
 */
import { useBack } from "../../back";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Animated, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions, type ScrollViewInstance } from "react-native";
import { EDITOR_LOG_EMPTY, EDITOR_LOG_POLL_MS, editorBanner, editorChip, editorSteps, stepFailed, type EditorBannerState } from "@ue-mcp-studio/client-core";
import { Button, T, font, useInsets, useTheme } from "../../ui";
import { Spinner } from "../../ui/Spinner";
import { monoFont, warnBanner } from "../../ui/type";
import { useProjectNav } from "../../nav";
import { useBusy, useHealth } from "./state";

/** The banner's state, its Start and Stop, and their errors. */
/** The shell's daemon state, when it keeps one: its health and whether its stream is up. */
export type ShellDaemon = { health: { editors?: Array<{ connected?: boolean }> } | null; streaming: boolean };

function useEditorBanner(daemon?: ShellDaemon) {
  const { api, project } = useProjectNav();
  const { busy, now } = useBusy();
  const read = useHealth(!daemon);
  const health = daemon ? { raw: daemon.health as Record<string, unknown> | null, editors: (daemon.health?.editors ?? []) as Array<{ connected?: boolean }> } : read;
  const [stopping, setStopping] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const seen = { streaming: daemon ? daemon.streaming : project.live === "live", healthKnown: !!health.raw, connected: !!health.editors[0]?.connected };
  const state = editorBanner(busy, { now: now(), ...seen });
  const chip = editorChip(state, seen);
  const stop = () => {
    setStopping(true);
    api.stopBusy().then(() => setError(null), (e: Error) => setError(e.message)).finally(() => setStopping(false));
  };
  const start = () => {
    setStarting(true);
    setError(null);
    api.editor("start").then(
      (r) => {
        const failed = editorSteps(r).find(stepFailed);
        if (failed) setError(failed.result ?? "The editor did not start.");
      },
      (e: Error) => setError(e.message),
    ).finally(() => setStarting(false));
  };
  return { state, chip, stopping, starting, error, stop, start };
}

type Banner = ReturnType<typeof useEditorBanner>;

/** The banner itself: `.banner.warn.editor-banner`. */
function BannerView({ b, still }: { b: Banner & { state: EditorBannerState }; still?: boolean }) {
  const t = useTheme();
  const { state } = b;
  const warn = warnBanner(t);
  const text = { ...font(t, "sans", 400, t.base.size), lineHeight: t.base.lineHeight, color: warn.color };
  const strong = font(t, "sans", 700, t.base.size);
  const dim = { color: t.c.dim };
  const elapsed = (v: string) => <Text style={[monoFont(t), { fontVariant: ["tabular-nums"] }, Platform.OS === "web" ? ({ marginLeft: 10 } as object) : null]}>{Platform.OS === "web" ? v : `  ${v}`}</Text>;
  let body: ReactNode;
  let action: ReactNode = null;
  if (state.kind === "operation") {
    body = (
      <Text style={text}>
        <Text style={strong}>{state.title}:</Text> {state.step}
        {elapsed(state.elapsed)}
      </Text>
    );
  } else if (state.kind === "busy") {
    body = (
      <Text style={text}>
        <Text style={strong}>{state.stopped ? "Stopped." : "Editor busy:"}</Text> {state.stopped ? `The editor is finishing ${state.call}.` : state.call}
        {state.more > 0 ? <Text style={dim}> and {state.more} more</Text> : null}
        {state.client ? <Text style={dim}> from {state.client}</Text> : null}
        {elapsed(state.elapsed)}
      </Text>
    );
    if (state.stoppable) action = <Button title={b.stopping ? "Stopping" : "Stop"} disabled={b.stopping} onPress={b.stop} />;
  } else {
    body = (
      <Text style={text}>
        <Text style={strong}>{state.title}</Text>
        {state.failure && !b.error ? <Text style={dim}> {state.failure.reason}</Text> : null}
        {b.error ? <Text style={dim}> {b.error}</Text> : null}
      </Text>
    );
    action = <Button variant="primary" title={b.starting ? "Starting" : "Start"} disabled={b.starting} onPress={b.start} />;
  }
  return (
    <View testID="editor-banner" accessibilityRole="summary" accessibilityLiveRegion="polite" style={[s.banner, warn.box]}>
      {state.kind === "operation" ? <Spinner small still={still} /> : null}
      <View style={s.text}>{body}</View>
      {action}
      {state.kind === "busy" && b.error ? <T tone="dim">{b.error}</T> : null}
      {state.kind === "operation" ? <EditorLog /> : null}
    </View>
  );
}

/**
 * Log under a start, restart or rebuild (`.editor-log`): closed, a toggle;
 * open, the last lines of the editor's own log, read again every two seconds
 * while open (#549). Loading until the first read lands.
 */
export function EditorLog() {
  const t = useTheme();
  const { api } = useProjectNav();
  const [open, setOpen] = useState(false);
  const [log, setLog] = useState<{ lines: string[] } | { error: string } | null>(null);
  const scroll = useRef<ScrollViewInstance>(null);
  useEffect(() => {
    if (!open) return;
    let live = true;
    const read = () => api.editorLog().then((r) => live && setLog({ lines: r.lines }), (e: Error) => live && setLog({ error: e.message }));
    void read();
    const timer = setInterval(read, EDITOR_LOG_POLL_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [open, api]);
  return (
    <View style={{ flexBasis: "100%", flexGrow: 1, minWidth: 0, gap: 6 }}>
      <Pressable accessibilityRole="button" accessibilityLabel="Log" accessibilityState={{ expanded: open }} onPress={() => setOpen(!open)} style={{ alignSelf: "flex-start", minHeight: 44, flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Text style={[font(t, "sans", 500, 12, 1.4), { color: t.c.muted, transform: [{ rotate: open ? "90deg" : "0deg" }] }]}>{"›"}</Text>
        <Text style={[font(t, "sans", 500, 12, 1.4), { color: t.c.muted }]}>Log</Text>
      </Pressable>
      {!open ? null : log === null ? (
        <T tone="dim" accessibilityRole="text">Loading</T>
      ) : "error" in log ? (
        <T tone="bad">{log.error}</T>
      ) : log.lines.length === 0 ? (
        <T tone="dim">{EDITOR_LOG_EMPTY}</T>
      ) : (
        <ScrollView ref={scroll} accessibilityLabel="Editor log" onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: false })} style={{ maxHeight: 240, borderWidth: 1, borderColor: t.c.line, borderRadius: t.radius, backgroundColor: t.c.bg }} contentContainerStyle={{ paddingVertical: 8, paddingHorizontal: 10 }}>
          <Text selectable style={[monoFont(t), { fontSize: 11, lineHeight: 16, color: t.c.muted }]}>{log.lines.join("\n")}</Text>
        </ScrollView>
      )}
    </View>
  );
}

/** The full banner, for a layout wide enough to show it under the top bar. */
export function EditorBanner({ daemon }: { daemon?: ShellDaemon } = {}) {
  const b = useEditorBanner(daemon);
  if (!b.state) return null;
  return <BannerView b={b as Banner & { state: EditorBannerState }} />;
}

/** The busy chip's dot pulses, as the web client's does. */
function Pulse({ color, animate }: { color: string; animate: boolean }) {
  const o = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (!animate) return;
    const loop = Animated.loop(Animated.sequence([Animated.timing(o, { toValue: 0.35, duration: 600, useNativeDriver: true }), Animated.timing(o, { toValue: 1, duration: 600, useNativeDriver: true })]));
    loop.start();
    return () => loop.stop();
  }, [o, animate]);
  return <Animated.View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: color, opacity: o }} />;
}

/**
 * The narrow top bar's chip, and the banner it opens under the bar. `top`
 * is where the bar ends on screen; the banner opens 4 points below it, 6 in
 * from each side. `animate` off holds the busy dot still.
 */
export function EditorChip({ top, above = false, animate = true, daemon }: { top?: number; /** The chip sits low on screen (the drawer's foot): the banner opens above it. */ above?: boolean; animate?: boolean; daemon?: ShellDaemon }) {
  const t = useTheme();
  const b = useEditorBanner(daemon);
  const insets = useInsets();
  const win = useWindowDimensions();
  const [open, setOpen] = useState(false);
  useBack(open ? () => setOpen(false) : null, { overlay: true });
  const [below, setBelow] = useState(top ?? 53);
  const chip = useRef<{ measureInWindow: (cb: (x: number, y: number, w: number, h: number) => void) => void } | null>(null);
  const state = b.state;
  useEffect(() => {
    if (!state) setOpen(false);
  }, [state]);
  const wordsFont = t.editor ? font(t, "sans", 400, 11, 1.4) : { ...font(t, "mono", 500, 10.5, 1.4), letterSpacing: 0.63, textTransform: "uppercase" as const };
  if (!state) {
    // Idle: the chip keeps its place as Editor ready, so the next busy call changes its words and moves nothing (#547).
    if (!b.chip) return null;
    return (
      <View style={s.wrap}>
        <View testID="editor-chip" accessibilityRole="text" accessibilityLabel="Editor state" accessibilityValue={{ text: b.chip.words }} style={[s.chip, { borderRadius: t.editor ? 4 : 999, borderColor: t.c.lineStrong }]}>
          <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: t.c.ok }} />
          <Text numberOfLines={1} style={[wordsFont, { color: t.c.muted }]}>{b.chip.words}</Text>
        </View>
      </View>
    );
  }
  const tone = state.kind === "off" ? "warn" : "busy";
  const words = state.kind === "off" ? (b.starting ? "Starting" : state.chip) : state.chip;
  const press = () => {
    if (above) chip.current?.measureInWindow((_x, y) => setBelow(win.height - y + 6.5));
    else if (top === undefined) chip.current?.measureInWindow((_x, y, _w, h) => setBelow(y + h + 6.5));
    setOpen(!open);
  };
  return (
    <View style={s.wrap}>
      <Pressable
        ref={chip as never}
        testID="editor-chip"
        accessibilityRole="button"
        accessibilityLabel="Editor state"
        accessibilityValue={{ text: words }}
        accessibilityState={{ expanded: open }}
        onPress={press}
        style={[s.chip, { borderRadius: t.editor ? 4 : 999, borderColor: tone === "warn" ? t.c.warnPill.replace(/[\d.]+\)$/, "0.4)") : t.c.lineStrong }]}
      >
        {tone === "busy" ? <Pulse color={t.c.warn} animate={animate} /> : <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: t.c.warn }} />}
        <Text numberOfLines={1} style={[wordsFont, { color: tone === "warn" ? t.c.warnText : t.c.muted }]}>
          {words}
        </Text>
      </Pressable>
      {/* Edge to edge as the app is, so the chip's window position is the popover's. */}
      <Modal visible={open} transparent animationType="none" onRequestClose={() => setOpen(false)} statusBarTranslucent navigationBarTranslucent>
        <Pressable accessibilityLabel="Close the editor state" style={StyleSheet.absoluteFill} onPress={() => setOpen(false)} />
        <View testID="editor-pop" style={[s.pop, above
          ? { bottom: below, left: 6 + insets.left, right: 6 + insets.right, maxHeight: Math.max(120, win.height - below - insets.top - 6), backgroundColor: t.c.panel }
          : { top: below, left: 6 + insets.left, right: 6 + insets.right, maxHeight: Math.max(120, win.height - below - insets.bottom - 6), backgroundColor: t.c.panel }]}>
          <BannerView b={b as Banner & { state: EditorBannerState }} still={!animate} />
        </View>
      </Modal>
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { flexDirection: "row", flexShrink: 0 },
  // A minimum width from Editor ready to Editor busy 0:12, so the words change and the bar does not move (`.chip.editor-chip`).
  chip: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingVertical: 3, paddingHorizontal: 9, borderWidth: 1, borderRadius: 999, minHeight: 44, minWidth: 147, backgroundColor: "transparent" },
  pop: { position: "absolute", left: 6, right: 6, borderRadius: 8, boxShadow: "0px 12px 32px rgba(0, 0, 0, 0.45)" } as object,
  banner: { flexDirection: "row", alignItems: "center", gap: 10, flexWrap: "wrap", paddingVertical: 9, paddingHorizontal: 12, borderWidth: 1, borderRadius: 8 },
  text: { flexGrow: 1, flexShrink: 1, flexBasis: 220, minWidth: 0 },
});
