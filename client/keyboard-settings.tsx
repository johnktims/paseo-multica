import { useSettings } from "@getpaseo/plugin/client";
import { SettingsCard, SettingsRow, SettingsSection, SettingsSelect } from "@getpaseo/plugin/client/ui";
import { Text } from "react-native";
import { keyboardSettings } from "../shared/contracts";
import { SEND_KEY_OPTIONS, resolveSendKey, type SendKeySetting } from "./composer-keys";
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
        <SettingsSelect<SendKeySetting>
          testID="multica-send-key"
          label="Send messages with"
          hint="Ticket comments and replies, chats, PR comments and new tickets. Follow Paseo: Enter sends and Shift+Enter types a new line, as in Paseo (a plugin cannot read a key you changed there). Cmd/Ctrl+Enter: Enter types a new line. Cmd/Ctrl+Enter sends either way. Wide layouts with a hardware keyboard; on a phone Return types a new line and Send sends. This device only."
          value={ready ? resolveSendKey(ready.values) : "paseo"}
          options={SEND_KEY_OPTIONS}
          disabled={!ready || settings.saving}
          error={settings.saveError ?? (settings.status === "invalid" ? settings.error : undefined)}
          onValueChange={(value) => ready && void ready.save({ sendKey: value }, ready.revision)}
        />
        <SettingsRow
          label="Shortcuts"
          hint={
            shortcuts
              ? "Press ? on a Multica screen to see them all. Change them in Settings → Shortcuts, under multica."
              : "Keyboard shortcuts need a newer Paseo app (after 0.19.2). This one sends with Mod+Enter, and with Enter unless set to Cmd/Ctrl+Enter above."
          }
        />
      </SettingsCard>
    </SettingsSection>
  );
}
