import { useSettings } from "@getpaseo/plugin/client";
import { SettingsAction, SettingsCard, SettingsInput, SettingsSection, SettingsSwitch } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Text } from "react-native";
import { commandSettings, DEFAULT_COMMAND_CHIPS } from "../shared/contracts";
import { updateCommandPrefs, useCommandPrefs } from "./command-prefs";
import { font } from "./tokens";

const CHIP_SLOTS = 5;

// Settings → Plugins → Multica → Commands: whether this host runs commands from tickets (stored on
// the host), and this device's quick chips.
export function CommandSettings() {
  const settings = useSettings(commandSettings);
  const { prefs, ready } = useCommandPrefs();
  // Remounts the chip inputs after a reset (they only take an initial value).
  const [generation, setGeneration] = useState(0);
  if (settings.status === "loading") return null;
  if (settings.status === "error") return <Text style={{ ...font.body }}>{settings.error}</Text>;
  const host = settings.status === "ready" ? settings : null;
  const slots = Array.from({ length: CHIP_SLOTS }, (_, index) => prefs.chips[index] ?? "");
  const saveChip = (index: number, value: string) =>
    updateCommandPrefs((current) => {
      const next = Array.from({ length: CHIP_SLOTS }, (_, i) => current.chips[i] ?? "");
      next[index] = value.trim();
      return { ...current, chips: next.filter(Boolean) };
    });
  return (
    <>
      <SettingsSection title="Running commands">
        <SettingsCard>
          <SettingsSwitch
            testID="multica-allow-commands"
            label="Allow running commands from tickets"
            hint="A ticket whose agent ran on this host gets a Run a command box. Commands run on this host as the user that runs the Paseo daemon, in the run's directory. Applies to everyone who can reach this host's plugin."
            value={host?.values.allow ?? true}
            disabled={!host || settings.saving}
            error={settings.saveError ?? (settings.status === "invalid" ? settings.error : undefined)}
            onValueChange={(allow) => host && void host.save({ ...host.values, allow }, host.revision)}
          />
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title="Quick commands">
        <SettingsCard>
          {ready &&
            slots.map((chip, index) => (
              <SettingsInput
                key={`${generation}-${index}`}
                testID={`multica-command-chip-${index}`}
                label={`Chip ${index + 1}`}
                initialValue={chip}
                placeholder="A command"
                onChangeText={(value) => saveChip(index, value)}
              />
            ))}
          <SettingsAction
            testID="multica-command-chips-reset"
            label="Defaults"
            hint="Chips fill the command box; you still press Run. Stored on this device, like the command history."
            actionLabel="Reset"
            onPress={() => {
              updateCommandPrefs((current) => ({ ...current, chips: DEFAULT_COMMAND_CHIPS }));
              setGeneration((value) => value + 1);
            }}
          />
          <SettingsAction
            testID="multica-command-history-clear"
            label="Command history"
            hint={`${prefs.history.length} remembered on this device.`}
            actionLabel="Clear"
            disabled={prefs.history.length === 0}
            onPress={() => updateCommandPrefs((current) => ({ ...current, history: [] }))}
          />
        </SettingsCard>
      </SettingsSection>
    </>
  );
}
