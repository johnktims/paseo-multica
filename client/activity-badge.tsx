import type { PluginTheme } from "@getpaseo/plugin";
import { Text, View } from "react-native";
import { activityText, type Activity } from "./activity";
import { Avatar } from "./avatar";
import { useStale } from "./host-down";
import { Beam, Shimmer } from "./motion-views";
import { font, radii, space, weight } from "./tokens";
import { paletteOf } from "./palette";

// How each state is drawn: its colour, and whether it is strong (working, waiting on you).
function stateStyle(theme: PluginTheme, state: Activity["state"]): { color: string; strong: boolean; ring: string | null } {
  const colors = paletteOf(theme);
  switch (state) {
    case "running":
      return { color: colors.working, strong: true, ring: colors.working };
    case "waiting":
      return { color: colors.warningText, strong: true, ring: colors.waiting };
    case "queued":
      return { color: colors.textMuted, strong: false, ring: null };
    default:
      return { color: colors.textMuted, strong: false, ring: null };
  }
}

// Agent avatar plus "Working" with a light passing over it (Multica's board card: 11 px, muted, the
// shimmer every 2.5 s), "Waiting on you" (warning colour, still: Multica has no such state, and a
// question shouldn't flicker for attention) or a muted, still "Queued". The compact form puts a
// working agent's avatar in Multica's beam ring. Renders nothing when idle, or when the row's host
// can't be reached.
export function ActivityBadge({ theme, activity, showName = false, compact = false }: { theme: PluginTheme; activity: Activity | null | undefined; showName?: boolean; compact?: boolean }) {
  const colors = paletteOf(theme);
  // A row from a host that can't be reached: its activity is no longer known to be true.
  const stale = useStale();
  if (!activity || stale) return null;
  const running = activity.state === "running";
  const look = stateStyle(theme, activity.state);
  const text = activityText(activity.state);
  const who = activity.agentName ? `${activity.agentName} ` : "";
  // The compact form (inbox rows, phone) is the avatar alone, except that waiting on you is spelled out.
  const showText = !compact || activity.state === "waiting";
  return (
    <View
      accessible
      accessibilityLabel={`${who}${text.toLowerCase()}`}
      style={{ flexDirection: "row", alignItems: "center", gap: space[1], flexShrink: 0 }}
    >
      {activity.agentName && compact && look.ring ? (
        <Beam theme={theme} testID="activity-ring" active={running} radius={radii.full} fill={colors.page} rest={look.ring}>
          <View style={{ padding: 1 }}>
            <Avatar theme={theme} name={activity.agentName} emoji={activity.agentEmoji} size={14} />
          </View>
        </Beam>
      ) : (
        activity.agentName && <Avatar theme={theme} name={activity.agentName} emoji={activity.agentEmoji} size={16} dim={!look.strong} />
      )}
      {showName && activity.agentName && (
        <Text numberOfLines={1} style={{ color: look.strong ? colors.text : colors.textMuted, ...font.caption, maxWidth: 120 }}>
          {activity.agentName}
        </Text>
      )}
      {running && showText ? (
        <Shimmer testID="working-shimmer" text={text} style={font.micro} color={colors.textMuted} highlight={colors.text} />
      ) : showText ? (
        <Text style={{ color: look.color, ...font.caption, fontWeight: look.strong ? weight.semibold : weight.regular }}>{text}</Text>
      ) : null}
    </View>
  );
}
