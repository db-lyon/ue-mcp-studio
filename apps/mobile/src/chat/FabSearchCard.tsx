import { Linking, View } from "react-native";
import { fabFilters, type FabSearch } from "@ue-mcp-studio/client-core";
import { Button, T, Spacer, useTheme } from "../ui";

/**
 * Search on Fab (#25): the query and filters the agent suggested, and a link
 * to fab.com's own search page in the phone's browser. Fab offers no search
 * interface for clients and its terms forbid reading listings, so the card
 * shows no listing, price or picture, and nothing in it can buy or download.
 */
export function FabSearchCard({ search }: { search: FabSearch }) {
  const t = useTheme();
  const filters = fabFilters(search);
  return (
    <View accessibilityLabel="Search on Fab" style={{ marginVertical: 6, paddingVertical: 8, paddingHorizontal: 12, borderWidth: 1, borderColor: t.c.line, borderRadius: 8, backgroundColor: t.c.panel2, gap: 6 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 32 }}>
        <T weight={600}>Search on Fab</T>
        <T numberOfLines={1} style={{ flexShrink: 1 }}>{search.query ? `"${search.query}"` : "every listing"}</T>
        <Spacer />
        <Button title="Open on fab.com" label="Open on fab.com" variant="primary" size="small" onPress={() => void Linking.openURL(search.url).catch(() => undefined)} />
      </View>
      {filters.length > 0 ? (
        <View accessibilityLabel="Filters" style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {filters.map((f) => (
            <View key={f} style={{ borderWidth: 1, borderColor: t.c.line, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 }}>
              <T size={12} tone="muted">{f}</T>
            </View>
          ))}
        </View>
      ) : null}
      <T size={12} tone="dim">Opens Fab's own search page in your browser. Studio shows no listings from Fab.</T>
    </View>
  );
}
