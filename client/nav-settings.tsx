import { useSettings } from "@getpaseo/plugin/client";
import { SettingsCard, SettingsSection, SettingsSwitch } from "@getpaseo/plugin/client/ui";
import { Text } from "react-native";
import { navSettings } from "../shared/contracts";

// Settings → Plugins → Multica → Navigation. Stored on this device only.
export function NavSettings() {
  const settings = useSettings(navSettings);
  if (settings.status === "loading") return null;
  if (settings.status === "error") return <Text>{settings.error}</Text>;
  const ready = settings.status === "ready" ? settings : null;
  const show = ready?.values.showHostButtons ?? true;
  return (
    <SettingsSection title="Navigation">
      <SettingsCard>
        <SettingsSwitch
          testID="multica-show-host-buttons"
          label="Show host buttons"
          hint="A button per Paseo host at the top of the Multica navigation, to show one host's Multica or several at once. Off: Multica shows the host selected in Paseo. Applies to this device."
          value={show}
          disabled={!ready || settings.saving}
          error={settings.saveError ?? (settings.status === "invalid" ? settings.error : undefined)}
          onValueChange={(value) => ready && void ready.save({ ...ready.values, showHostButtons: value }, ready.revision)}
        />
      </SettingsCard>
    </SettingsSection>
  );
}
