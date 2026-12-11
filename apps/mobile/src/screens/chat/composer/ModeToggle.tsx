/**
 * Agent or Ask in the composer row (#20), as on the web (client-web
 * chat/ModeToggle.tsx at its narrow tier): one pill naming the mode now, a
 * press switches to the other. Shows the mode the daemon reports; a switch in
 * flight shows dimmed until the session reads back.
 */
import { useState } from "react";
import { Pressable, Text } from "react-native";
import { SESSION_MODE_HELP, SESSION_MODE_NAME, type SessionMode } from "@ue-mcp-studio/shared";
import { font, useTheme } from "../../../ui";
import { useProjectNav } from "../../../nav";

export function ModeToggle({ sessionId, mode }: { sessionId: string; mode: SessionMode }) {
  const t = useTheme();
  const { api } = useProjectNav();
  const [pending, setPending] = useState<SessionMode | null>(null);
  const other: SessionMode = mode === "ask" ? "agent" : "ask";
  const flip = () => {
    if (pending) return;
    setPending(other);
    api.setSessionMode(sessionId, other).then(() => setPending(null), () => setPending(null));
  };
  const ask = (pending ?? mode) === "ask";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Session mode: ${SESSION_MODE_NAME[mode]}. Switch to ${SESSION_MODE_NAME[other]}`}
      accessibilityHint={SESSION_MODE_HELP[other]}
      accessibilityState={{ busy: !!pending }}
      disabled={!!pending}
      onPress={flip}
      style={({ pressed }) => ({
        height: 44, borderRadius: 22, paddingHorizontal: 14, justifyContent: "center", marginRight: 6, flexShrink: 0,
        backgroundColor: ask ? t.c.accentWash : t.c.panel3, borderWidth: 1, borderColor: ask ? t.c.accentLine : "transparent",
        opacity: pending ? 0.6 : pressed ? 0.8 : 1,
      })}
    >
      <Text style={{ ...font(t, "sans", ask ? 600 : 500, 14, 1.2), color: t.c.text }}>{SESSION_MODE_NAME[pending ?? mode]}</Text>
    </Pressable>
  );
}
