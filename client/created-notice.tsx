// "Created OPS-12 on Build box" with Open, for a ticket made on a host the navigation doesn't show
// (issue #190): the screen stays where it is, and the notice says where the ticket went. Kept in the
// session store, drawn by ChatHost on every screen, gone after a while or when dismissed.
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useEffect } from "react";
import { Pressable, Text, View } from "react-native";
import { parseSourceKey } from "./source-key";
import type { Source } from "./source-key";
import { useStored } from "./use-stored";
import { font, iconSize, radii, space, weight } from "./tokens";
import { paletteOf } from "./palette";
import { writeDraft } from "./drafts";

const KEY = "created-notice";
const SHOWN_MS = 15_000;

export interface CreatedNotice {
  identifier: string;
  issueId: string;
  // The target's source key and its label ("Build box · Operations").
  source: string;
  where: string;
  at: number;
}

export function showCreatedNotice(notice: Omit<CreatedNotice, "at">) {
  writeDraft(KEY, { ...notice, at: Date.now() } satisfies CreatedNotice);
}

export function CreatedNoticeRow({ theme, compact, onOpen }: { theme: PluginTheme; compact: boolean; onOpen(source: Source, issueId: string): void }) {
  const colors = paletteOf(theme);
  const [notice, setNotice] = useStored<CreatedNotice>(KEY);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), Math.max(1000, notice.at + SHOWN_MS - Date.now()));
    return () => clearTimeout(timer);
  }, [notice?.at]);
  if (!notice) return null;
  const source = parseSourceKey(notice.source);
  return (
    <View pointerEvents="box-none" style={{ position: "absolute", left: space[3], right: space[3], bottom: space[3], alignItems: compact ? "stretch" : "center", zIndex: 30 }}>
      <View
        accessibilityRole="alert"
        accessibilityLabel={`Created ${notice.identifier} on ${notice.where}`}
        style={{ flexDirection: "row", alignItems: "center", gap: space[3], paddingHorizontal: space[3], paddingVertical: space[2], borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.popover, ...colors.popoverShadow }}
      >
        <Text style={{ ...font.body, color: colors.text, flexShrink: 1 }}>{`Created ${notice.identifier} on ${notice.where}.`}</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Open ${notice.identifier}`}
          hitSlop={8}
          onPress={() => {
            setNotice(null);
            onOpen(source, notice.issueId);
          }}
        >
          <Text style={{ ...font.body, color: colors.link, fontWeight: weight.semibold }}>Open</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Dismiss" hitSlop={8} onPress={() => setNotice(null)}>
          <Icon name="X" size={iconSize.sm} color={colors.textMuted} />
        </Pressable>
      </View>
    </View>
  );
}
