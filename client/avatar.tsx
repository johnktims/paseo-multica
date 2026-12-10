// The one avatar: a round mark with the emoji an agent has, else a bot for an agent, else initials.
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { Text, View } from "react-native";
import { initials } from "./activity";
import { weight } from "./tokens";

export function Avatar({
  theme,
  name,
  emoji = null,
  agent = false,
  size = 16,
  dim = false,
}: {
  theme: PluginTheme;
  name: string | null | undefined;
  emoji?: string | null;
  agent?: boolean;
  size?: number;
  dim?: boolean;
}) {
  const { colors } = theme;
  const mark = emoji || (agent ? null : initials(name));
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: colors.surface2,
        borderWidth: 1,
        borderColor: colors.border,
        opacity: dim ? 0.5 : 1,
      }}
    >
      {mark === null ? (
        <Icon name="Bot" size={Math.round(size * 0.6)} color={colors.foregroundMuted} />
      ) : (
        <Text numberOfLines={1} style={{ color: emoji ? colors.foreground : colors.foregroundMuted, fontSize: Math.round(size * (emoji ? 0.55 : 0.42)), fontWeight: weight.semibold, lineHeight: Math.round(size * 0.9) }}>
          {mark}
        </Text>
      )}
    </View>
  );
}
