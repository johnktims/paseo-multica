// Settings -> Plugins -> Multica -> Appearance. Stored on this device only.
import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { SettingsCard, SettingsSection, SettingsSwitch } from "@getpaseo/plugin/client/ui";
import { setMulticaTheme, useAppearance } from "./appearance";

export function AppearanceSettings(_props: Pick<PluginSurfaceProps, "theme">) {
  const { multicaTheme, ready } = useAppearance();
  return (
    <SettingsSection title="Appearance">
      <SettingsCard>
        <SettingsSwitch
          testID="multica-theme"
          label="Multica theme"
          hint="Use Multica's colours inside these screens. Turn off to follow your Paseo theme."
          value={multicaTheme}
          disabled={!ready}
          onValueChange={setMulticaTheme}
        />
      </SettingsCard>
    </SettingsSection>
  );
}
