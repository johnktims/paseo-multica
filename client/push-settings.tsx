import { useSettings } from "@getpaseo/plugin/client";
import { SettingsCard, SettingsSection, SettingsSelect } from "@getpaseo/plugin/client/ui";
import { Text } from "react-native";
import { PUSH_MODES, pushSettings, type PushMode } from "../shared/contracts";

// Settings → Plugins → Multica: which new inbox items reach your phone. Stored on the host,
// since the host's watcher sends the pushes.
export function PushSettings() {
  const settings = useSettings(pushSettings);
  if (settings.status === "loading") return null;
  if (settings.status === "error") return <Text>{settings.error}</Text>;
  const ready = settings.status === "ready" ? settings : null;
  return (
    <SettingsSection title="Phone notifications">
      <SettingsCard>
        <SettingsSelect
          label="Notify me about new inbox items"
          hint="Sent while you're away from Paseo. If you're using Paseo on another device, it shows there instead."
          value={ready?.values.mode ?? "action_required"}
          options={PUSH_MODES.map(({ value, label }) => ({ value, label }))}
          disabled={!ready || settings.saving}
          error={settings.saveError ?? (settings.status === "invalid" ? settings.error : undefined)}
          onValueChange={(mode) => {
            if (ready) void ready.save({ ...ready.values, mode: mode as PushMode }, ready.revision);
          }}
        />
      </SettingsCard>
    </SettingsSection>
  );
}
