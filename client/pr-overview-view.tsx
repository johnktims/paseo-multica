// The overview card at the top of a pull request's Conversation tab (issue #152): one row per fact
// that needs the reader, worst first, each opening the tab that shows more.
import { usePlaceRef } from "./kept-scroll";
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { Pressable, Text, View } from "react-native";
import type { PrPage } from "../shared/contracts";
import { overview, type OverviewItem, type OverviewTab, type OverviewTone } from "./pr-overview";
import { paletteOf } from "./palette";
import { font, iconSize, radii, space, weight } from "./tokens";

export function PrOverview({ theme, page, onTab }: { theme: PluginTheme; page: PrPage; onTab(tab: OverviewTab): void }) {
  const colors = paletteOf(theme);
  const items = overview(page);
  const placeRef = usePlaceRef();
  if (items.length === 0) return null;
  const tint: Record<OverviewTone, string> = { problem: colors.danger, waiting: colors.warning, ok: colors.success };
  const row = (item: OverviewItem) => {
    const body = (
      <>
        <Icon name={item.tone === "ok" ? "CircleCheck" : "CircleAlert"} size={iconSize.md} color={tint[item.tone]} />
        <View style={{ flex: 1 }}>
          <Text style={{ ...font.body, color: colors.text, fontWeight: item.tone === "ok" ? weight.regular : weight.semibold }}>{item.text}</Text>
          {item.detail ? <Text style={{ color: colors.textMuted, ...font.caption }}>{item.detail}</Text> : null}
        </View>
        {item.tab ? <Icon name="ChevronRight" size={iconSize.sm} color={colors.textMuted} /> : null}
      </>
    );
    const style = { flexDirection: "row", alignItems: "center", gap: space[2], minHeight: 28 } as const;
    return item.tab ? (
      <Pressable key={item.id} accessibilityRole="button" accessibilityLabel={`${item.text}. Show ${item.tab}`} onPress={() => onTab(item.tab!)} style={style}>
        {body}
      </Pressable>
    ) : (
      <View key={item.id} accessibilityLabel={item.text} style={style}>
        {body}
      </View>
    );
  };
  return (
    <View ref={placeRef("overview") as never} collapsable={false} accessibilityLabel="Pull request overview" style={{ padding: space[3], gap: space[1], borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface }}>
      {items.map(row)}
    </View>
  );
}
