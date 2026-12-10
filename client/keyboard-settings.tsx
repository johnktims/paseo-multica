import { useSettings } from "@getpaseo/plugin/client";
import { SettingsCard, SettingsRow, SettingsSection, SettingsSwitch } from "@getpaseo/plugin/client/ui";
import { Text } from "react-native";
import { keyboardSettings } from "../shared/contracts";
import { shortcutSupport } from "./shortcut-runtime";
import { font } from "./tokens";

// Settings → Plugins → Multica → Keyboard. Stored on this device only.
export function KeyboardSettings() {
  const settings = useSettings(keyboardSettings);
  if (settings.status === "loading") return null;
  if (settings.status === "error") return <Text style={{ ...font.body }}>{settings.error}</Text>;
  const ready = settings.status === "ready" ? settings : null;
  const shortcuts = shortcutSupport().actions;
  return (
    <SettingsSection title="Keyboard">
      <SettingsCard>
        <SettingsSwitch
          testID="multica-enter-sends"
          label="Enter sends (Shift+Enter for a new line)"
          hint="In every Multica comment box: ticket comments and replies, the PR quick comment, review summaries, line comments and new tickets. Mod+Enter (Cmd on a Mac, Ctrl elsewhere) sends either way. Hardware keyboards on wide layouts only; a phone's return key always types a new line. Applies to this device."
          value={ready?.values.enterSends ?? false}
          disabled={!ready || settings.saving}
          error={settings.saveError ?? (settings.status === "invalid" ? settings.error : undefined)}
          onValueChange={(value) => ready && void ready.save({ ...ready.values, enterSends: value }, ready.revision)}
        />
        <SettingsRow
          label="Shortcuts"
          hint={
            shortcuts
              ? "Press ? on a Multica screen to see them all. Change them in Settings → Shortcuts, under multica."
              : "Keyboard shortcuts need a newer Paseo app (after 0.19.2). This one keeps Mod+Enter to send."
          }
        />
      </SettingsCard>
    </SettingsSection>
  );
}
