/**
 * The sign-in plans' usage (#676) on the phone: the lines in the context
 * meter's details and the warning above the composer, as the web draws them
 * (apps/client-web/src/chat/PlanUsage.tsx), from client-core's words.
 */
import { useEffect, useState } from "react";
import { View } from "react-native";
import { KEY_SPEND_COPY, PLAN_COPY, keySpendDays, keySpendLine, planName, planReadAt, planUnverifiedLine, planWindowLine, routeIsKey, windowLevel, type PlanUsageAnswer, type PlanWarning } from "@ue-mcp-studio/client-core";
import { T, labelFont, useTheme } from "../../../ui";
import { small } from "../../../chat/styles";
import { IconButton } from "./ContextMeter";

/** Read when the chat opens and each time a turn ends; null until the first read lands, so nothing is shown as known before it is. */
export function usePlanUsage(busy: boolean, read: (() => Promise<PlanUsageAnswer>) | undefined): PlanUsageAnswer | null {
  const [answer, setAnswer] = useState<PlanUsageAnswer | null>(null);
  useEffect(() => {
    // An older daemon has no plan-usage route: nothing is shown, as before.
    if (busy || typeof read !== "function") return;
    let live = true;
    Promise.resolve()
      .then(read)
      .then((a) => live && a && Array.isArray(a.plans) && setAnswer(a), () => {});
    return () => {
      live = false;
    };
  }, [busy, read]);
  return answer;
}

/** The plans' lines in the context meter's details. */
export function PlanUsageSection({ answer, route }: { answer: PlanUsageAnswer | null; route?: string | null }) {
  const t = useTheme();
  if (!answer) return null;
  const now = answer.now;
  const unverified = answer.unverified ?? [];
  const tone = (level: "ok" | "warn" | "danger") => (level === "danger" ? t.c.badText : level === "warn" ? t.c.warnText : t.c.text);
  return (
    <View accessibilityLabel={PLAN_COPY.heading} style={{ marginTop: 12, paddingTop: 10, borderTopWidth: 1, borderTopColor: t.c.line, gap: 4 }}>
      <T style={labelFont(t)}>{PLAN_COPY.heading}</T>
      {answer.plans.length === 0 && unverified.length === 0 ?<T style={[small(t), { color: t.c.dim }]}>{routeIsKey(route) ? PLAN_COPY.apiKey : PLAN_COPY.none}</T> : null}
      {answer.plans.map((p) => (
        <View key={p.signIn} style={{ gap: 2, marginTop: 4 }}>
          <T style={small(t)}>
            {`${planName(p.signIn)} `}
            <T style={[small(t), { color: t.c.dim }]}>{planReadAt(p.at, now)}</T>
          </T>
          {p.windows.map((w) => (
            <T key={w.kind} style={[small(t), { color: tone(windowLevel(w, now)) }]}>{planWindowLine(w, now)}</T>
          ))}
        </View>
      ))}
      {unverified.map((u) => (
        <T key={u.signIn} style={[small(t), { color: t.c.dim, marginTop: 4 }]}>{planUnverifiedLine(u, now)}</T>
      ))}
      <KeySpendSection answer={answer} route={route} />
    </View>
  );
}

/** Each API key's and endpoint's last seven days (#676), as the web draws them: the provider's counts, its reported cost, and apart from it an estimate. */
export function KeySpendSection({ answer, route }: { answer: PlanUsageAnswer; route?: string | null }) {
  const t = useTheme();
  const days = keySpendDays(answer.keys, answer.now);
  // An older daemon sends no keys; a sign-in route with no key spend has nothing to say here.
  if (!answer.keys || (days.length === 0 && !routeIsKey(route))) return null;
  return (
    <View accessibilityLabel={KEY_SPEND_COPY.heading} style={{ marginTop: 12, paddingTop: 10, borderTopWidth: 1, borderTopColor: t.c.line, gap: 4 }}>
      <T style={labelFont(t)}>{KEY_SPEND_COPY.heading}</T>
      {days.length === 0 ? <T style={[small(t), { color: t.c.dim }]}>{KEY_SPEND_COPY.none}</T> : null}
      {days.map((g) => (
        <View key={g.day} style={{ gap: 2, marginTop: 4 }}>
          <T style={small(t)}>{g.label}</T>
          {g.rows.map((k) => (
            <T key={k.key} style={small(t)}>{keySpendLine(k)}</T>
          ))}
        </View>
      ))}
      {days.length > 0 ? <T style={[small(t), { color: t.c.dim, marginTop: 4 }]}>{KEY_SPEND_COPY.note}</T> : null}
    </View>
  );
}

/** Above the composer once a plan's limit is 80 % used or more. Dismissed until the next threshold. */
export function PlanWarningBar({ warning, onDismiss }: { warning: PlanWarning; onDismiss: () => void }) {
  const t = useTheme();
  return (
    <View
      accessibilityRole="summary"
      accessibilityLiveRegion="polite"
      style={{ flexDirection: "row", alignItems: "center", gap: 10, marginHorizontal: 10, marginBottom: 6, paddingVertical: 6, paddingRight: 8, paddingLeft: 12, borderWidth: 1, borderColor: t.c.lineStrong, borderLeftWidth: 3, borderLeftColor: warning.level === "danger" ? t.c.bad : t.c.warn, borderRadius: t.radius, backgroundColor: t.c.panel2 }}
    >
      <T style={{ flex: 1, minWidth: 0, fontSize: 12.5, lineHeight: 12.5 * (t.editor ? 1.5 : 1.55), color: t.c.text }}>{warning.text}</T>
      <IconButton label="Dismiss" glyph={"×"} onPress={onDismiss} />
    </View>
  );
}
