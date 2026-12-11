/**
 * The shortcuts sheet (client-web views/Shortcuts.tsx, #541), from the
 * drawer's Shortcuts: the editor's Ask Studio keys and the chat's, from
 * client-core's SHORTCUTS, for the computer the phone is paired with.
 */
import { Modal, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from "react-native";
import { SHORTCUTS } from "@ue-mcp-studio/client-core";
import { useBack } from "../back";
import { Button, font, T, useSheetInsets, useTheme } from "../ui";

export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  const t = useTheme();
  const insets = useSheetInsets();
  const { height } = useWindowDimensions();
  const cardMax = Math.max(200, height - insets.top - insets.bottom - 16);
  useBack(onClose, { overlay: true });
  return (
    <Modal visible transparent animationType="none" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <Pressable accessibilityLabel="Close" onPress={onClose} style={[StyleSheet.absoluteFill, { backgroundColor: "rgba(0, 0, 0, 0.55)" }]} />
      <View pointerEvents="box-none" style={{ flex: 1, paddingTop: 8 + insets.top, paddingBottom: 8 + insets.bottom, paddingLeft: 8 + insets.left, paddingRight: 8 + insets.right, alignItems: "center", justifyContent: "center" }}>
        <View accessibilityViewIsModal accessibilityLabel="Shortcuts" style={{ width: "100%", maxWidth: 560, maxHeight: cardMax, borderWidth: 1, borderColor: t.c.line, borderRadius: 10, backgroundColor: t.c.panel }}>
          <ScrollView style={{ flexGrow: 0, flexShrink: 1 }} contentContainerStyle={{ gap: 14, padding: 16 }}>
            <T style={[font(t, "sans", 600, 15, 1.2), { color: t.c.text }]}>Shortcuts</T>
            {SHORTCUTS.map((g) => (
              <View key={g.title} accessibilityLabel={g.title} style={{ gap: 8 }}>
                <T style={[font(t, "sans", 600, 12, 1.3), { color: t.c.muted }]}>{g.title}</T>
                {g.items.map((s) => (
                  <View key={s.keys} style={{ gap: 2 }}>
                    <View style={{ alignSelf: "flex-start", paddingHorizontal: 6, paddingVertical: 1, borderWidth: 1, borderBottomWidth: 2, borderColor: t.c.lineStrong, borderRadius: 4, backgroundColor: t.c.panel2 }}>
                      <T style={[font(t, "mono", 500, 11.5, 1.5), { color: t.c.text }]}>{s.keys}</T>
                    </View>
                    <T style={[font(t, "sans", 400, 13, 1.45), { color: t.c.text }]}>{s.does}</T>
                  </View>
                ))}
                {g.note ? <T style={[font(t, "sans", 400, 12, 1.45), { color: t.c.dim }]}>{g.note}</T> : null}
              </View>
            ))}
            <View style={{ flexDirection: "row", justifyContent: "flex-end" }}>
              <Button variant="primary" title="Done" onPress={onClose} />
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}
