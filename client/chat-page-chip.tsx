// The page behind the chat as the composer's context (issue #156), as Multica's composer offers it: a
// chip above the message box, "LUM-1 · title", with an x that takes it off. It is always visible
// while it will be sent, never attached on its own again after you remove it (or after it went with a
// message), and one tap on "Add LUM-1" puts it back.
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { Pressable, Text, View } from "react-native";
import { chipText, type ChatPage } from "../shared/chat-page";
import { font, heights, iconSize, radii, space, weight } from "./tokens";
import { paletteOf } from "./palette";

export function PageChip({ theme, page, attached, onRemove, onAdd }: { theme: PluginTheme; page: ChatPage; attached: boolean; onRemove(): void; onAdd(): void }) {
  const colors = paletteOf(theme);
  const what = page.kind === "pr" ? "pull request" : "ticket";
  if (!attached) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Add ${page.label} to this message`}
        onPress={onAdd}
        hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
        style={({ pressed }) => ({ alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: space[1], height: heights.chip, paddingHorizontal: space[2], borderRadius: radii.full, backgroundColor: pressed ? colors.pressed : "transparent" })}
      >
        <Icon name="Plus" size={iconSize.sm} color={colors.textMuted} />
        <Text numberOfLines={1} style={{ color: colors.textMuted, ...font.caption, fontWeight: weight.medium }}>{`Add ${page.label}`}</Text>
      </Pressable>
    );
  }
  return (
    <View accessibilityLabel={`${page.label} will go with your message (${what}): ${page.title}`} style={{ alignSelf: "flex-start", maxWidth: "100%", flexDirection: "row", alignItems: "center", gap: space[1.5], height: heights.chip, paddingLeft: space[2], paddingRight: space[0.5], borderRadius: radii.full, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.control }}>
      <Icon name={page.kind === "pr" ? "GitPullRequest" : "Scan"} size={iconSize.sm} color={colors.textMuted} />
      <Text numberOfLines={1} style={{ flexShrink: 1, color: colors.text, ...font.caption, fontWeight: weight.medium }}>
        {chipText(page)}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Remove ${page.label} from this message`}
        onPress={onRemove}
        hitSlop={10}
        style={({ pressed }) => ({ width: 22, height: 22, borderRadius: radii.full, alignItems: "center", justifyContent: "center", backgroundColor: pressed ? colors.pressed : "transparent" })}
      >
        <Icon name="X" size={iconSize.xs} color={colors.textMuted} />
      </Pressable>
    </View>
  );
}
