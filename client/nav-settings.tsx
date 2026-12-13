import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { useHosts, useSettings } from "@getpaseo/plugin/client";
import { SettingsCard, SettingsRow, SettingsSection, SettingsSwitch } from "@getpaseo/plugin/client/ui";
import { Pressable, Text, View } from "react-native";
import { navSettings } from "../shared/contracts";
import { HOST_COLOR_KEYS, HOST_COLOR_LABELS, hostColors, isHostColorKey, type HostColorKey } from "./host-color";
import { font, radii, space } from "./tokens";
import { paletteOf } from "./palette";

// Settings → Plugins → Multica → Navigation. Stored on this device only.
export function NavSettings({ theme }: Pick<PluginSurfaceProps, "theme">) {
  const settings = useSettings(navSettings);
  const hosts = useHosts();
  if (settings.status === "loading") return null;
  if (settings.status === "error") return <Text style={{ ...font.body }}>{settings.error}</Text>;
  const ready = settings.status === "ready" ? settings : null;
  const show = ready?.values.showHostButtons ?? true;
  const overrides = ready?.values.hostColors ?? {};
  const error = settings.saveError ?? (settings.status === "invalid" ? settings.error : undefined);
  const effective = hostColors(hosts.map((host) => host.serverId), overrides);
  const colors = paletteOf(theme);
  const choose = (hostId: string, key: HostColorKey | null) => {
    if (!ready) return;
    const next = { ...ready.values.hostColors };
    if (key) next[hostId] = key;
    else delete next[hostId];
    void ready.save({ ...ready.values, hostColors: next }, ready.revision);
  };
  const swatch = (label: string, selected: boolean, onPress: () => void, fill: string | null) => (
    <Pressable
      key={label}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected, disabled: !ready || settings.saving }}
      disabled={!ready || settings.saving}
      onPress={onPress}
      hitSlop={4}
      style={{ minWidth: 28, height: 28, paddingHorizontal: fill ? 0 : space[2], borderRadius: radii.full, alignItems: "center", justifyContent: "center", borderWidth: selected ? 2 : 1, borderColor: selected ? colors.text : colors.border, backgroundColor: colors.surface }}
    >
      {fill ? <View style={{ width: 16, height: 16, borderRadius: radii.lg, backgroundColor: fill }} /> : <Text style={{ color: colors.text, ...font.caption }}>{label}</Text>}
    </Pressable>
  );
  return (
    <>
      <SettingsSection title="Navigation">
        <SettingsCard>
          <SettingsSwitch
            testID="multica-show-host-buttons"
            label="Show host buttons"
            hint="A button per Paseo host at the top of the Multica navigation, to show one host's Multica or several at once. Off: Multica shows the host selected in Paseo. Applies to this device."
            value={show}
            disabled={!ready || settings.saving}
            error={error}
            onValueChange={(value) => ready && void ready.save({ ...ready.values, showHostButtons: value }, ready.revision)}
          />
          <SettingsSwitch
            testID="multica-split-inbox"
            label="Split the inbox into Needs me and Updates"
            hint="Count only unread Needs me tickets on this device. Phone notifications are set separately on each host."
            value={ready?.values.splitInbox ?? true}
            disabled={!ready || settings.saving}
            onValueChange={(value) => ready && void ready.save({ ...ready.values, splitInbox: value }, ready.revision)}
          />
          <SettingsSwitch
            testID="multica-show-paseo"
            label="Show Paseo workspaces"
            hint="A Paseo section in the Multica navigation: the workspaces of the hosts that are on, with their agents and terminals, and a button to open a terminal in a workspace. Applies to this device."
            value={ready?.values.showPaseo ?? true}
            disabled={!ready || settings.saving}
            onValueChange={(value) => ready && void ready.save({ ...ready.values, showPaseo: value }, ready.revision)}
          />
          <SettingsSwitch
            testID="multica-open-links-in-plugin"
            label="Open pull requests and tickets in Multica"
            hint="Pull requests and tickets named in a description, comment or chat message get a chip under the text that opens them here instead of the browser. Long-press a chip for the browser. Off: no chips, and links open the browser as before. Applies to this device."
            value={ready?.values.openLinksInPlugin ?? true}
            disabled={!ready || settings.saving}
            onValueChange={(value) => ready && void ready.save({ ...ready.values, openLinksInPlugin: value }, ready.revision)}
          />
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title="Tickets">
        <SettingsCard>
          <SettingsSwitch
            testID="multica-open-at-latest"
            label="Open tickets at the latest update"
            hint="A ticket opens scrolled to its newest comment or the run in progress, instead of the top. A comment you open from the inbox or a notification still comes first. Applies to this device."
            value={ready?.values.openAtLatest ?? true}
            disabled={!ready || settings.saving}
            onValueChange={(value) => ready && void ready.save({ ...ready.values, openAtLatest: value }, ready.revision)}
          />
        </SettingsCard>
      </SettingsSection>
      {hosts.length > 1 ? (
        <SettingsSection title="Host colours">
          <SettingsCard>
            {hosts.map((host) => {
              const own = overrides[host.serverId];
              const chosen = isHostColorKey(own) ? own : null;
              return (
                <SettingsRow key={host.serverId} testID={`multica-host-color-${host.serverId}`} label={host.label} hint={chosen ? undefined : `Automatic: ${HOST_COLOR_LABELS[effective.get(host.serverId) ?? "accent"]}`}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: space[1.5], flexWrap: "wrap" }}>
                    {swatch("Auto", chosen === null, () => choose(host.serverId, null), null)}
                    {HOST_COLOR_KEYS.map((key) => swatch(`${HOST_COLOR_LABELS[key]} for ${host.label}`, chosen === key, () => choose(host.serverId, key), colors.host[key]))}
                  </View>
                </SettingsRow>
              );
            })}
          </SettingsCard>
        </SettingsSection>
      ) : null}
    </>
  );
}
