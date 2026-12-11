import { useEffect, useState } from "react";
import { PLAN_COPY, planName, planReadAt, planWindowLine, routeIsKey, windowLevel, type PlanUsageAnswer, type PlanWarning } from "@ue-mcp-studio/client-core";
import { api } from "../api";

/**
 * The sign-in plans' usage (#676), read when the chat opens and each time a
 * turn ends, the moments a reply may have brought a new reading. Null until
 * the first read lands, so nothing is shown as known before it is.
 */
export function usePlanUsage(busy: boolean, read?: () => Promise<PlanUsageAnswer>): PlanUsageAnswer | null {
  const [answer, setAnswer] = useState<PlanUsageAnswer | null>(null);
  useEffect(() => {
    const get = read ?? api.planUsage;
    // An older daemon has no plan-usage route: nothing is shown, as before.
    if (busy || typeof get !== "function") return;
    let live = true;
    Promise.resolve()
      .then(get)
      .then((a) => live && a && Array.isArray(a.plans) && setAnswer(a), () => {});
    return () => {
      live = false;
    };
  }, [busy, read]);
  return answer;
}

/** The plans' lines in the context meter's details: one block per signed-in plan, each window with its share and reset. */
export function PlanUsageSection({ answer, route }: { answer: PlanUsageAnswer | null; route?: string | null }) {
  if (!answer) return null;
  const now = answer.now;
  return (
    <section className="plan-usage" aria-label={PLAN_COPY.heading}>
      <div className="context-pop-head totals-head"><span className="eyebrow">{PLAN_COPY.heading}</span></div>
      {answer.plans.length === 0 && <p className="dim small">{routeIsKey(route) ? PLAN_COPY.apiKey : PLAN_COPY.none}</p>}
      {answer.plans.map((p) => (
        <div key={p.signIn} className="plan-usage-plan">
          <p className="small plan-usage-name">{planName(p.signIn)} <span className="dim">{planReadAt(p.at, now)}</span></p>
          <ul className="plan-usage-lines">
            {p.windows.map((w) => (
              <li key={w.kind} className={`small level-${windowLevel(w, now)}`}>{planWindowLine(w, now)}</li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

/** Above the composer once a plan's limit is 80 % used or more: what is used and when it resets. Dismissed until the next threshold. */
export function PlanWarningBar({ warning, onDismiss }: { warning: PlanWarning; onDismiss: () => void }) {
  return (
    <div className={`context-warning plan-warning level-${warning.level === "danger" ? "high" : "warn"}`} role="status">
      <span className="context-warning-text">{warning.text}</span>
      <button className="icon-button" aria-label="Dismiss" title="Dismiss" onClick={onDismiss}>{"×"}</button>
    </div>
  );
}
