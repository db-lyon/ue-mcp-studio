/**
 * Per-turn review in the chat: the turn card listing what a turn changed,
 * grouped by type, each with a one-line summary and Keep or Revert, and Keep
 * all and Revert all; each item's diff (text for config and source; for a package, Unreal's
 * own diff records with before and after values and, where the change is a
 * visual one, a picture of each version; the engine records are the whole diff, so blueprint(diff)'s
 * structural summary is not repeated under them), a button that opens Unreal's own diff in the editor; and the
 * session's checkpoint timeline with Restore to here and Undo.
 */
import { useContext, useEffect, useState } from "react";
import {
  REVIEW_GROUPS,
  unifiedLines,
  type CheckpointChange,
  type RestoreOutcome,
  type ReviewItem,
  type ReviewStatus,
  type TimelineMark,
  type TurnReview,
} from "@ue-mcp-studio/shared";
import { fileName, markKind, nativeTitle, nativeUnavailable, outcomeNote, pictureSides, reviewOpenTarget, type PictureSide } from "@ue-mcp-studio/client-core";
import { api } from "../api";
import { onRemotePage } from "../connection";
import { openInEditor } from "./AssetLink";
import { AssetDiffView } from "./AssetDiff";
import { AssetTile } from "./AssetTile";
import { DiffView } from "./Diff";
import { SessionIdContext } from "./attachments";
import { engineParts } from "./breakable";

const STATUS: Record<ReviewItem["status"], string> = { added: "Added", modified: "Modified", deleted: "Deleted" };

export { outcomeNote };

/** The chevron after an item's name: down while its diff is closed, up while it is open. */
const Chevron = () => (
  <svg className="review-chevron" width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M2 3.5l3 3 3-3" />
  </svg>
);

/**
 * A file name that wraps only between its parts, its last two parts held
 * together with the chevron, so "uasset" is never alone on a line.
 */
const FileName = ({ name }: { name: string }) => {
  const parts = engineParts(name);
  const head = parts.slice(0, -2);
  return (
    <span className="review-item-file">
      {head.map((p, i) => [p, <wbr key={i} />])}
      <span className="review-item-ext">{parts.slice(-2).join("")}<Chevron /></span>
    </span>
  );
};

type Verb = "Reverting" | "Keeping" | "Undoing";

/**
 * A turn's changes, with Keep or Revert per item. Each item is one block: its
 * name (which opens its diff), status, Open in Unreal diff, and its state with
 * Keep or Revert on one line, then its summary and path. On a phone the name
 * and the controls share the first line, the status and Open in Unreal diff the
 * second. A turn that changed one file opens that file's diff at once.
 */
export function TurnReviewCard({ review: saved }: { review: TurnReview }) {
  const sessionId = useContext(SessionIdContext);
  const [review, setReview] = useState(saved);
  useEffect(() => setReview(saved), [saved]);
  const [open, setOpen] = useState<string | null>(saved.items.length === 1 ? saved.items[0].path : null);
  /** The call in flight and the items it acts on, said on those items in place of their controls. */
  const [busy, setBusy] = useState<{ verb: Verb; paths: string[] } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  /** What a failed call said: under its item when it acted on one, else under the card. */
  const [error, setError] = useState<{ text: string; path?: string } | null>(null);
  /** What opening Unreal's view of an item did, shown under that item. */
  const [opened, setOpened] = useState<{ path: string; text: string; bad?: boolean } | null>(null);
  /** A conflict whose Revert anyway waits for its second click. */
  const [confirming, setConfirming] = useState<string | null>(null);

  const run = (verb: Verb, paths: string[], call: () => Promise<{ review: TurnReview; outcome?: RestoreOutcome }>) => {
    if (!sessionId) return;
    setBusy({ verb, paths });
    setError(null);
    setNote(null);
    call().then((r) => {
      setReview(r.review);
      setNote(r.outcome ? outcomeNote(r.outcome) : null);
    }, (e: Error) => setError({ text: e.message, ...(paths.length === 1 ? { path: paths[0] } : {}) })).finally(() => {
      setBusy(null);
      setConfirming(null);
    });
  };
  const keep = (paths: string[]) => run("Keeping", paths, async () => api.reviewKeep(sessionId!, review.id, paths));
  const openNative = (path: string) => {
    if (!sessionId) return;
    setOpened(null);
    api.reviewNativeDiff(sessionId, review.id, path).then(
      (r) => setOpened({ path, text: r.opened === "editor" ? "Opened in Unreal, in its asset editor." : r.opened === "external" ? "Opened in your text diff tool." : `Unreal's diff window is open${r.windowTitle ? ` (${r.windowTitle})` : ""}.` }),
      (e: Error) => setOpened({ path, text: e.message, bad: true }),
    );
  };
  /** Open the item itself: an asset in Unreal, a source or config file in its editor. A refusal is said under the item. */
  const openItem = (it: ReviewItem) => {
    const target = reviewOpenTarget(it, onRemotePage());
    if (!target) return;
    setOpened(null);
    const said = (text: string | null) => text && setOpened({ path: it.path, text, bad: true });
    if (target.kind === "asset") void openInEditor(target.path).then(said);
    else api.openFile(target.path).then(() => undefined, (e: Error) => said(e.message));
  };
  const revert = (paths: string[], force = false) => run("Reverting", paths, () => api.reviewRevert(sessionId!, review.id, paths, force));
  const undo = (path: string) => run("Undoing", [path], () => api.reviewUndo(sessionId!, review.id, path));

  const open_ = review.items.filter((i) => i.state !== "reverted");
  const reverted = review.items.length - open_.length;
  const pending = review.items.filter((i) => i.state === "pending");
  return (
    <div className="card review-card" role="group" aria-label="Changes in this turn">
      <div className="review-head">
        <span className="review-title">
          <span className="eyebrow">Changes in this turn</span>
          <span className="review-count dim small">{review.items.length === 1 ? "1 file" : `${review.items.length} files`}{reverted ? `, ${reverted} reverted` : ""}</span>
        </span>
        {pending.length > 0 && (
          <button className="review-keep-all" disabled={!!busy || !sessionId} onClick={() => keep(pending.map((i) => i.path))}>Keep all</button>
        )}
        {open_.length > 0 && (
          <button className="review-revert-all" disabled={!!busy || !sessionId} onClick={() => revert(open_.map((i) => i.path))}>Revert all</button>
        )}
      </div>
      {REVIEW_GROUPS.map(({ group, label }) => {
        const items = review.items.filter((i) => i.group === group);
        if (items.length === 0) return null;
        return (
          <div key={group} className="review-group">
            <div className="review-group-label small dim">{label}</div>
            <ul className="review-items">
              {items.map((it) => {
                const acting = busy?.paths.includes(it.path) ? busy.verb : null;
                const failed = error?.path === it.path ? error.text : null;
                return (
                  <li key={it.path} className={`review-item state-${it.state}${open === it.path ? " open" : ""}${acting ? " acting" : ""}${failed ? " failed" : ""}`} data-path={it.path}>
                    <button className="review-item-name" aria-expanded={open === it.path} onClick={() => setOpen(open === it.path ? null : it.path)} title={it.path}>
                      <FileName name={fileName(it.path)} />
                    </button>
                    <span className="review-item-tags">
                      <span className={`pill small review-status ${it.status}`}>{STATUS[it.status]}</span>
                      {it.state === "kept" && <span className="pill small ok">Kept</span>}
                      {it.state === "reverted" && <span className="pill small">Reverted</span>}
                      {it.untracked && <span className="pill small warn" title="Written outside the agent's calls">Outside the agent</span>}
                    </span>
                    {/* Greyed out where Unreal has no view, but a press opens the item, which says why in words. */}
                    <button
                      className={`ghost small-button review-native${it.native?.available ? "" : " is-waiting"}`}
                      aria-disabled={it.native?.available ? undefined : true}
                      title={nativeTitle(it)}
                      onClick={() => (it.native?.available ? openNative(it.path) : setOpen(it.path))}
                    >
                      Open in Unreal diff
                    </button>
                    <span className="review-actions">
                      {acting ? (
                        <span className="review-acting small" role="status">{acting}</span>
                      ) : it.state === "reverted" ? (
                        it.undo && <button className="small-button" disabled={!!busy} onClick={() => undo(it.path)}>Undo revert</button>
                      ) : (
                        <>
                          {reviewOpenTarget(it, onRemotePage()) && <button className="small-button" onClick={() => openItem(it)}>Open</button>}
                          {it.state === "pending" && <button className="small-button review-keep" disabled={!!busy} onClick={() => keep([it.path])}>Keep</button>}
                          {!it.conflict && <button className="small-button review-revert" disabled={!!busy} onClick={() => revert([it.path])}>Revert</button>}
                        </>
                      )}
                    </span>
                    <div className="review-item-path dim small mono">{it.path.split("/").map((p, i, all) => (i < all.length - 1 ? [`${p}/`, <wbr key={i} />] : p))}</div>
                    {opened?.path === it.path && <div className={`review-opened small ${opened.bad ? "bad" : "dim"}`} role="status">{opened.text}</div>}
                    {failed && <div className="review-failed banner bad small" role="alert">{failed}</div>}
                    {it.conflict && it.state !== "reverted" && (
                      <div className="banner warn small review-conflict" role="alert">
                        This file was changed outside the agent, so Revert left it alone.
                        {confirming === it.path ? (
                          <>
                            <button className="danger-button small-button" disabled={!!busy} onClick={() => revert([it.path], true)}>Revert and lose those changes</button>
                            <button className="ghost small-button" onClick={() => setConfirming(null)}>Keep those changes</button>
                          </>
                        ) : (
                          <button className="small-button" disabled={!!busy} onClick={() => setConfirming(it.path)}>Revert anyway</button>
                        )}
                      </div>
                    )}
                    {open === it.path && sessionId && <div className="review-item-diff"><ItemDiff sessionId={sessionId} reviewId={review.id} item={it} /></div>}
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
      {review.dirty && review.dirty.length > 0 && (
        <div className="small dim">Unsaved in the editor, so not recorded: {review.dirty.join(", ")}</div>
      )}
      {note && <div className="banner warn small">{note}</div>}
      {error && !error.path && <div className="banner bad small" role="alert">{error.text}</div>}
    </div>
  );
}

/** An item's diff, read when it is opened. */
export function ItemDiff({ sessionId, reviewId, item }: { sessionId: string; reviewId: string; item: ReviewItem }) {
  const [diff, setDiff] = useState<{ change: CheckpointChange; before?: string; after?: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    api.reviewDiff(sessionId, reviewId, item.path).then((d) => live && setDiff(d), (e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [sessionId, reviewId, item.path]);
  if (error) return <div className="banner bad small" role="alert">Could not read the diff: {error}</div>;
  if (!diff) return <div className="dim small">Reading the diff.</div>;
  const c = diff.change;
  const name = fileName(item.path);
  // A failed diff's reason is already the banner; the native view's reason would repeat it.
  const why = c.assetDiff?.state !== "error" ? nativeUnavailable(item) : null;
  const native = why ? <div className="dim small review-native-note">{why}</div> : null;
  if (c.assetDiff) {
    return (
      <div className="review-diff">
        <AssetDiffView
          diff={c.assetDiff}
          name={name}
          asset={item.asset}
          status={item.status}
          nativeNote={native}
        />
      </div>
    );
  }
  return (
    <div className="review-diff">
      {native}
      {c.diff !== undefined && <DiffView lines={unifiedLines(c.diff)} label={`Diff of ${item.path}`} />}
      {c.blueprintDiff && <BlueprintDiff diff={c.blueprintDiff} />}
      {item.visual && <CapturedPictures name={name} item={item} before={diff.before} after={diff.after} />}
      {c.diff === undefined && !c.blueprintDiff && !item.visual && (
        <div className="dim small">{item.summary ?? (c.large ? "A large file: no diff is kept for it." : "Not a text file, so there is no line diff.")}</div>
      )}
    </div>
  );
}

/**
 * The pictures a review recorded before engine diffs captured after the turn,
 * by the same rule as an engine diff's (pictureSides): both sides of a change
 * or none, a new asset's one picture as New. With none, the asset's tile.
 */
function CapturedPictures({ name, item, before, after }: { name: string; item: ReviewItem; before?: string; after?: string }) {
  const [failed, setFailed] = useState<Partial<Record<PictureSide, boolean>>>({});
  const files: Record<PictureSide, string | undefined> = { before, after };
  const shown = pictureSides({ visual: true, status: item.status, before: !!before && !failed.before, after: !!after && !failed.after });
  if (shown.length === 0) {
    return <AssetTile fileName={name} path={item.asset} status={item.status} note="No picture was captured for this asset." />;
  }
  return (
    <div className="review-pictures">
      {shown.map(({ side, label }) => (
        <figure key={side}>
          <img src={api.reviewImageUrl(files[side]!)} alt={`${name} ${side} the turn`} onError={() => setFailed((f) => ({ ...f, [side]: true }))} />
          <figcaption className="small dim">{label}</figcaption>
        </figure>
      ))}
    </div>
  );
}

/** blueprint(diff)'s answer as nested lines: each key, and its value or its children. */
export function BlueprintDiff({ diff }: { diff: Record<string, unknown> }) {
  const lines: Array<{ depth: number; text: string }> = [];
  const walk = (v: unknown, depth: number, key?: string) => {
    if (lines.length > 400) return;
    const head = key === undefined ? "" : `${key}: `;
    if (v === null || typeof v !== "object") {
      lines.push({ depth, text: `${head}${String(v)}` });
      return;
    }
    const entries = Array.isArray(v) ? v.map((x, i) => [String(i + 1), x] as const) : Object.entries(v as Record<string, unknown>);
    if (key !== undefined) lines.push({ depth, text: key });
    if (entries.length === 0) lines.push({ depth: depth + 1, text: "none" });
    for (const [k, x] of entries) walk(x, key === undefined ? depth : depth + 1, k);
  };
  walk(diff, 0);
  return (
    <ul className="blueprint-diff small mono" aria-label="Blueprint diff">
      {lines.map((l, i) => <li key={i} style={{ paddingLeft: `${l.depth}em` }}>{l.text}</li>)}
    </ul>
  );
}

const when = (iso: string): string => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
};

/**
 * The session's switch and its checkpoint timeline, newest first. Restore to
 * here puts every recorded file back to that point; every restore is a mark of
 * its own with Undo.
 */
export function ReviewPanel({ sessionId, review, timeline, onChanged }: {
  sessionId: string;
  /** The session's switch, null for the Settings default. */
  review: boolean | null;
  timeline: TimelineMark[];
  onChanged: () => void;
}) {
  const [status, setStatus] = useState<ReviewStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [note, setNote] = useState<{ text: string; retry?: () => void } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api.reviewStatus().then(setStatus, (e: Error) => setError(e.message));
  }, []);
  const on = typeof review === "boolean" ? review : !!status?.default;

  const run = (call: () => Promise<{ outcome?: RestoreOutcome }>, retry?: () => void) => {
    setBusy(true);
    setError(null);
    setNote(null);
    call().then((r) => {
      const text = r.outcome ? outcomeNote(r.outcome) : null;
      setNote(text ? { text, ...(r.outcome?.conflicts.length && retry ? { retry } : {}) } : null);
      onChanged();
    }, (e: Error) => setError(e.message)).finally(() => {
      setBusy(false);
      setConfirming(null);
    });
  };
  const restore = (m: TimelineMark, force = false) => run(() => api.timelineRestore(sessionId, m.checkpoint, force), force ? undefined : () => restore(m, true));
  const undo = (m: TimelineMark) => run(() => api.timelineUndo(sessionId, m.checkpoint));
  const toggle = (next: boolean) => run(async () => {
    await api.setSessionReview(sessionId, next === status?.default ? null : next);
    return {};
  });

  const marks = [...timeline].reverse();
  return (
    <div className="review-panel stack">
      <label className="row toggle">
        <input type="checkbox" checked={on} disabled={busy || !status} onChange={(e) => toggle(e.target.checked)} />
        <span>Review this session's turns <span className="dim small">A checkpoint before and after each turn, and a card to keep or revert the files it changed.{review === null ? " Following Settings." : ""}</span></span>
      </label>
      {note && (
        <div className="banner warn small">
          {note.text}
          {note.retry && <button className="small-button" disabled={busy} onClick={note.retry}>Restore those too</button>}
        </div>
      )}
      {error && <div className="banner bad small">{error}</div>}
      {marks.length === 0 ? (
        <p className="dim small">No checkpoints in this session yet.</p>
      ) : (
        <ol className="timeline" aria-label="Checkpoint timeline">
          {marks.map((m) => (
            <li key={`${m.kind}-${m.checkpoint}`} className={`timeline-mark ${m.kind} ${m.undone ? "undone" : ""}`}>
              <span className="timeline-dot" aria-hidden="true" />
              <span className="timeline-label">{m.label}</span>
              <span className="dim small">{markKind(m)} {when(m.at)}</span>
              <span className="spacer" />
              {m.kind === "restore" ? (
                !m.undone && m.undo && <button className="ghost small-button" disabled={busy} onClick={() => undo(m)}>Undo</button>
              ) : confirming === m.checkpoint ? (
                <>
                  <button className="primary small-button" disabled={busy} onClick={() => restore(m)}>Restore every file</button>
                  <button className="ghost small-button" onClick={() => setConfirming(null)}>Cancel</button>
                </>
              ) : (
                <button className="small-button" disabled={busy} onClick={() => setConfirming(m.checkpoint)}>Restore to here</button>
              )}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
