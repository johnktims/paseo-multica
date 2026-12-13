// Settings → Plugins → Multica → Plugin version (issue #189): every connected host, the version of
// the plugin it runs, and Update (one host) or Update all hosts, each running Paseo's own updater on
// that host. Plus the quiet one-line notice shown where a mismatch is noticed (the other settings
// tabs, the inbox's "needs a plugin update" notes), never a banner on every screen.
import type { PluginTheme } from "@getpaseo/plugin";
import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { SettingsCard, SettingsSection } from "@getpaseo/plugin/client/ui";
import { Text, View } from "react-native";
import { MANUAL_UPDATE_COMMAND } from "../shared/plugin-update";
import { Fade, Spinner } from "./motion-views";
import { paletteOf, type Palette } from "./palette";
import { reloadApp, useHostVersions } from "./plugin-update-data";
import { noticeText, updatableHosts, type HostRow, type RowKind } from "./plugin-update-model";
import { Button } from "./pr-ui";
import { font, space } from "./tokens";

function statusColor(colors: Palette, kind: RowKind): string {
  switch (kind) {
    case "available":
    case "reload":
      return colors.link;
    case "updated":
      return colors.success;
    case "failed":
    case "check-failed":
      return colors.danger;
    default:
      return colors.textMuted;
  }
}

function HostVersionRow({ theme, compact, row, last, onUpdate }: { theme: PluginTheme; compact: boolean; row: HostRow; last: boolean; onUpdate(): void }) {
  const colors = paletteOf(theme);
  const action =
    row.kind === "reload" ? (
      <Button theme={theme} label="Reload" accessibilityLabel={`Reload to finish updating ${row.name}`} tall={compact} onPress={reloadApp} />
    ) : row.canUpdate ? (
      <Button theme={theme} label={row.kind === "failed" ? "Try again" : "Update"} accessibilityLabel={`Update ${row.name}`} tall={compact} onPress={onUpdate} />
    ) : null;
  return (
    <View
      testID={`multica-plugin-version-${row.hostId}`}
      accessibilityLabel={`${row.name}: ${row.text}`}
      style={{
        flexDirection: compact ? "column" : "row",
        alignItems: compact ? "stretch" : "center",
        gap: compact ? space[2] : space[3],
        paddingVertical: space[3],
        paddingHorizontal: space[4],
        borderBottomWidth: last ? 0 : 1,
        borderBottomColor: colors.divider,
      }}
    >
      <View style={compact ? { gap: space[0.5] } : { flexGrow: 1, flexShrink: 0, flexBasis: 240, gap: space[0.5] }}>
        <Text style={{ color: colors.text, ...font.body }}>{row.name}</Text>
        {row.version ? <Text style={{ color: colors.textMuted, ...font.caption }}>{row.version}</Text> : null}
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space[2], flexShrink: 1, justifyContent: compact ? "space-between" : "flex-end", ...(compact ? {} : { maxWidth: "70%" }) }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: space[1.5], flexShrink: 1, minWidth: 0 }}>
          {row.kind === "updating" || row.kind === "loading" ? <Spinner color={colors.textMuted} size={12} testID={`multica-plugin-version-spinner-${row.hostId}`} /> : null}
          <Fade key={row.kind} show appear style={{ flexShrink: 1, minWidth: 0 }}>
            <Text testID={`multica-plugin-version-status-${row.hostId}`} style={{ color: statusColor(colors, row.kind), ...font.label, flexShrink: 1 }}>
              {row.text}
            </Text>
          </Fade>
        </View>
        {action}
      </View>
    </View>
  );
}

export function PluginVersionSettings({ theme, layout }: PluginSurfaceProps) {
  const colors = paletteOf(theme);
  const compact = layout.compact;
  const { rows, update, recheck, checking } = useHostVersions({ check: true });
  const ready = updatableHosts(rows);
  return (
    <SettingsSection title="Plugin version" testID="multica-plugin-version">
      <Text style={{ color: colors.textMuted, ...font.caption, paddingBottom: space[2] }}>
        Each Paseo host runs its own copy of this plugin. Update runs Paseo's updater on that host ({MANUAL_UPDATE_COMMAND}); hosts update in parallel and each reports its own result.
      </Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space[2], paddingBottom: space[2] }}>
        <Button theme={theme} tone="primary" label="Update all hosts" accessibilityLabel="Update all hosts" disabled={ready.length === 0} tall={compact} onPress={() => update(ready)} />
        <Button theme={theme} label={checking ? "Checking…" : "Check again"} accessibilityLabel="Check every host for updates again" tall={compact} disabled={checking} onPress={recheck} />
      </View>
      <SettingsCard>
        {rows.length ? (
          rows.map((row, index) => <HostVersionRow key={row.hostId} theme={theme} compact={compact} row={row} last={index === rows.length - 1} onUpdate={() => update([row.hostId])} />)
        ) : (
          <Text style={{ color: colors.textMuted, ...font.body, padding: space[4] }}>No Paseo hosts.</Text>
        )}
      </SettingsCard>
    </SettingsSection>
  );
}

// One quiet line when some host has an update, is updating, failed or needs a reload, with the button
// that acts on it. Nothing otherwise.
export function UpdateNotice({ theme, compact, testID = "multica-update-notice" }: { theme: PluginTheme; compact: boolean; testID?: string }) {
  const colors = paletteOf(theme);
  const { rows, update } = useHostVersions({ check: true });
  const notice = noticeText(rows);
  if (!notice) return null;
  return (
    <View testID={testID} style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: space[2], paddingBottom: space[2] }}>
      <Text style={{ color: colors.textMuted, ...font.caption, flexShrink: 1 }}>{notice.text}</Text>
      {notice.action === "update" && notice.hostIds.length ? (
        <Button theme={theme} small={!compact} tall={compact} label={notice.hostIds.length > 1 ? "Update all hosts" : "Update"} accessibilityLabel={notice.hostIds.length > 1 ? "Update all hosts" : `Update ${rows.find((row) => row.hostId === notice.hostIds[0])?.name ?? "the host"}`} onPress={() => update(notice.hostIds)} />
      ) : notice.action === "reload" ? (
        <Button theme={theme} small={!compact} tall={compact} label="Reload" accessibilityLabel="Reload to finish the update" onPress={reloadApp} />
      ) : null}
    </View>
  );
}

// Under an inbox note that a host "needs a plugin update": the button when that host can be updated
// from here, else how to do it by hand (a host on a plugin from before #189 can't be).
export function HostUpdateHint({ theme, compact, hostIds }: { theme: PluginTheme; compact: boolean; hostIds: readonly string[] }) {
  const colors = paletteOf(theme);
  const { rows, update } = useHostVersions({ check: true });
  const shown = rows.filter((row) => hostIds.includes(row.hostId));
  if (!shown.length) return null;
  return (
    <View style={{ alignItems: "center", gap: space[1], paddingBottom: space[2] }}>
      {shown.map((row) =>
        row.canUpdate ? (
          <Button key={row.hostId} theme={theme} small={!compact} tall={compact} label={`Update ${row.name}`} accessibilityLabel={`Update ${row.name}`} onPress={() => update([row.hostId])} />
        ) : row.kind === "updating" || row.kind === "updated" || row.kind === "failed" || row.kind === "reload" ? (
          <Text key={row.hostId} style={{ color: statusColor(colors, row.kind), ...font.caption, textAlign: "center" }}>
            {row.name}: {row.text}
          </Text>
        ) : row.kind === "manual" || row.kind === "cannot" ? (
          <Text key={row.hostId} style={{ color: colors.textMuted, ...font.caption, textAlign: "center" }}>
            Update {row.name} by hand: {MANUAL_UPDATE_COMMAND}
          </Text>
        ) : null,
      )}
    </View>
  );
}
