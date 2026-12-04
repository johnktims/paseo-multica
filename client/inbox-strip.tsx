import type { PluginTheme } from "@getpaseo/plugin";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { InboxQueueEntry } from "../shared/contracts";
import { waitedFor } from "./format";

export type InboxMove = { action: "done" } | { action: "snooze"; until: "3h" | "tomorrow" | "1w" };

const SNOOZES: { until: "3h" | "tomorrow" | "1w"; label: string }[] = [
  { until: "3h", label: "3 hours" },
  { until: "tomorrow", label: "Tomorrow 9:00" },
  { until: "1w", label: "1 week" },
];

export function InboxStrip({ theme, entry, onMove }: { theme: PluginTheme; entry: InboxQueueEntry; onMove(move: InboxMove): void }) {
  const { colors } = theme;
  const [snoozing, setSnoozing] = useState(false);
  const chip = (label: string, onPress: () => void, accessibilityLabel: string) => (
    <Pressable
      key={label}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      style={{ paddingHorizontal: 10, paddingVertical: 5, borderRadius: 6, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface1 }}
    >
      <Text style={{ color: colors.foreground, fontSize: 13 }}>{label}</Text>
    </Pressable>
  );
  return (
    <View style={{ gap: 6 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Text numberOfLines={1} style={{ flex: 1, color: entry.fromAgent ? colors.accent : colors.foregroundMuted, fontSize: 12 }}>
          {entry.from} replied {waitedFor(entry.at)} ago
        </Text>
        {chip("Done", () => onMove({ action: "done" }), "Done with this ticket for now")}
        {chip(snoozing ? "Cancel" : "Snooze", () => setSnoozing(!snoozing), snoozing ? "Cancel snooze" : "Snooze this ticket")}
      </View>
      {snoozing && (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, justifyContent: "flex-end" }}>
          {SNOOZES.map((option) => chip(option.label, () => onMove({ action: "snooze", until: option.until }), `Snooze for ${option.label}`))}
        </View>
      )}
    </View>
  );
}
