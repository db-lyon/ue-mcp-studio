import { useState } from "react";
import { SESSION_MODES, SESSION_MODE_HELP, SESSION_MODE_NAME, nextMode, type SessionMode } from "@ue-mcp-studio/shared";
import { api } from "../api";
import { atMost, useBarTier } from "./barTier";

/**
 * Agent or Ask, in the composer bar (#20): Ask makes the session read only,
 * enforced by Studio and by ue-mcp. Shows the mode the daemon reports; a
 * switch in flight shows as pending until the session reads back.
 */
export function ModeToggle({ sessionId, mode }: { sessionId: string; mode: SessionMode }) {
  const tier = useBarTier();
  const [pending, setPending] = useState<SessionMode | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pick = (m: SessionMode) => {
    if (m === mode || pending) return;
    setPending(m);
    setError(null);
    api.setSessionMode(sessionId, m).then(
      () => setPending(null),
      (e: Error) => {
        setPending(null);
        setError(e.message);
      },
    );
  };
  // Below the full bar, one button, the mode now, that moves to the next one: early enough that the
  // utilities never fold at a width where a narrower bar would show them.
  if (atMost("compact", tier)) {
    const other = nextMode(mode);
    return (
      <button type="button" className={`mode-toggle mode-option on${pending ? " pending" : ""}`} disabled={!!pending} aria-label={`Session mode: ${SESSION_MODE_NAME[mode]}. Switch to ${SESSION_MODE_NAME[other]}`} title={error ?? `${SESSION_MODE_HELP[mode]} Click for ${SESSION_MODE_NAME[other]}.`} onClick={() => pick(other)}>
        {SESSION_MODE_NAME[pending ?? mode]}
      </button>
    );
  }
  return (
    <div className="mode-toggle" role="radiogroup" aria-label="Session mode" title={error ?? SESSION_MODE_HELP[mode]}>
      {SESSION_MODES.map((m) => (
        <button
          key={m}
          type="button"
          role="radio"
          aria-checked={mode === m}
          className={`mode-option${mode === m ? " on" : ""}${pending === m ? " pending" : ""}`}
          disabled={!!pending}
          title={SESSION_MODE_HELP[m]}
          onClick={() => pick(m)}
        >
          {SESSION_MODE_NAME[m]}
        </button>
      ))}
    </div>
  );
}
