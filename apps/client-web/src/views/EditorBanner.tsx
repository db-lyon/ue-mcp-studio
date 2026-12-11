/**
 * The editor's state above every view: stopping, building or starting for
 * a restart or rebuild, step by step with a timer; busy with a ue-mcp call
 * (its game thread blocked), with a timer and a Stop for the turns waiting
 * on it; or not running, with a Start. The busy state comes from the daemon, which
 * knows the calls in flight without asking the editor, so it shows while the
 * editor cannot answer.
 *
 * `compact` (the top bar, at every width) shows the same state as a chip,
 * a dot and a word or two, whose press opens the full banner under it.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { BusyCall, BusyState, EditorOperation, EditorOperationFailure } from "@ue-mcp-studio/shared";
import { EDITOR_LOG_EMPTY, EDITOR_LOG_POLL_MS, editorBanner, editorChip, editorSteps, stepFailed } from "@ue-mcp-studio/client-core";
import { api } from "../api";
import type { DaemonState } from "../state";

export { BUSY_AFTER_MS, callLabel, failureLine, formatElapsed, operationLine, stepFailed } from "@ue-mcp-studio/client-core";

/** The daemon's busy state, kept current from its events, with the clock offset to its own. */
function useBusy(daemon: DaemonState): { calls: BusyCall[]; operation: EditorOperation | null; failure: EditorOperationFailure | null; now: () => number } {
  const [state, setState] = useState<{ calls: BusyCall[]; operation: EditorOperation | null; failure: EditorOperationFailure | null; offset: number }>({ calls: [], operation: null, failure: null, offset: 0 });
  const [, tick] = useState(0);
  const take = (s: BusyState) => setState({ calls: s.calls, operation: s.operation ?? null, failure: s.failure ?? null, offset: s.now - Date.now() });

  useEffect(() => {
    if (!daemon.streaming) return;
    api.busy().then(take, () => {});
  }, [daemon.streaming]);

  const last = [...daemon.events].reverse().find((e) => e.type === "studio.busy.changed");
  useEffect(() => {
    if (last) take(last.data as unknown as BusyState);
  }, [last?.id]);

  const running = state.calls.length > 0 || !!state.operation;
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => tick((n) => n + 1), 500);
    return () => clearInterval(t);
  }, [running]);

  return { calls: state.calls, operation: state.operation, failure: state.failure, now: () => Date.now() + state.offset };
}

/**
 * Log under a start, restart or rebuild: closed, a toggle; open, the last
 * lines of the editor's own log, read again every two seconds while it is
 * open (#549). Loading until the first read lands.
 */
export function EditorLog() {
  const [open, setOpen] = useState(false);
  const [log, setLog] = useState<{ lines: string[] } | { error: string } | null>(null);
  const pre = useRef<HTMLPreElement>(null);
  useEffect(() => {
    if (!open) return;
    let live = true;
    const read = () => api.editorLog().then((r) => live && setLog({ lines: r.lines }), (e: Error) => live && setLog({ error: e.message }));
    void read();
    const t = setInterval(read, EDITOR_LOG_POLL_MS);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [open]);
  useEffect(() => {
    if (pre.current) pre.current.scrollTop = pre.current.scrollHeight;
  }, [log]);
  return (
    <div className="editor-log">
      <button className="editor-log-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        <svg className="editor-log-chevron" width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3.5 2l3 3-3 3" /></svg>
        Log
      </button>
      {open && (
        log === null ? <div className="dim small" role="status">Loading</div>
        : "error" in log ? <div className="small bad" role="alert">{log.error}</div>
        : log.lines.length === 0 ? <div className="dim small">{EDITOR_LOG_EMPTY}</div>
        : <pre ref={pre} className="editor-log-lines mono" aria-label="Editor log">{log.lines.join("\n")}</pre>
      )}
    </div>
  );
}

/**
 * `compact` is the top bar's chip, at every width: it stays in its place
 * from the moment the editor's state is known, Editor ready while idle, so a
 * busy call changes its words and never moves the page (#547). Without
 * `compact`, the full banner under the bar, which only the not-running state
 * with its Start takes: busy and operations show in the chip.
 */
export function EditorBanner({ daemon, compact = false }: { daemon: DaemonState; compact?: boolean }) {
  const { calls, operation, failure, now } = useBusy(daemon);
  const [stopping, setStopping] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", outside);
    return () => document.removeEventListener("mousedown", outside);
  }, [open]);

  /** The banner, or in compact form a chip that opens it. */
  const frame = (chip: string, tone: "warn" | "busy", banner: ReactNode) => {
    if (!compact) return banner;
    return (
      <span ref={box} className="editor-chip-wrap">
        <button className={`chip editor-chip ${tone}`} aria-expanded={open} onClick={() => setOpen(!open)}>{chip}</button>
        {open && <div className="editor-pop">{banner}</div>}
      </span>
    );
  };

  const editor = daemon.health?.editors[0];
  const seen = { streaming: daemon.streaming, healthKnown: !!daemon.health, connected: !!editor?.connected };
  const state = editorBanner({ calls, operation, failure, offset: 0 }, { now: now(), ...seen });
  if (compact && !state) {
    const idle = editorChip(null, seen);
    return idle ? <span className="editor-chip-wrap"><span className="chip editor-chip ok" role="status">{idle.words}</span></span> : null;
  }
  if (!state) return null;
  if (!compact && state.kind !== "off") return null;
  if (state.kind === "operation") {
    return frame(state.chip, "busy",
      <div className="banner warn editor-banner" role="status">
        <span className="spinner small" aria-hidden />
        <span className="editor-banner-text">
          <strong>{state.title}:</strong> {state.step}
          <span className="mono elapsed">{state.elapsed}</span>
        </span>
        <EditorLog />
      </div>,
    );
  }
  if (state.kind === "busy") {
    const stop = () => {
      setStopping(true);
      api.stopBusy().then(() => setError(null), (e: Error) => setError(e.message)).finally(() => setStopping(false));
    };
    return frame(state.chip, "busy",
      <div className="banner warn editor-banner" role="status">
        <span className="editor-banner-text">
          <strong>{state.stopped ? "Stopped." : "Editor busy:"}</strong>{" "}
          {state.stopped ? `The editor is finishing ${state.call}.` : state.call}
          {state.more > 0 && <span className="dim"> and {state.more} more</span>}
          {state.client && <span className="dim"> from {state.client}</span>}
          <span className="mono elapsed">{state.elapsed}</span>
        </span>
        {state.stoppable && <button disabled={stopping} onClick={stop}>{stopping ? "Stopping" : "Stop"}</button>}
        {error && <span className="dim">{error}</span>}
      </div>,
    );
  }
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
  return frame(starting ? "Starting" : state.chip, "warn",
    <div className="banner warn editor-banner" role="status">
      <span className="editor-banner-text">
        <strong>{state.title}</strong>
        {state.failure && !error && <span className="dim"> {state.failure.reason}</span>}
        {error && <span className="dim"> {error}</span>}
      </span>
      <button className="primary" disabled={starting} onClick={start}>{starting ? "Starting" : "Start"}</button>
    </div>,
  );
}
