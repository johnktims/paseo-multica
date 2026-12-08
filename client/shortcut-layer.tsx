// What every Multica screen does with keys: the `nav` scope (so G I, C, ? and the rest work
// anywhere on the screen), the shortcuts sheet on ?, host switching on G 1…9 and Jump to next on
// Shift+N. On an app without shortcuts it only passes the layout down.
import type { PluginTheme } from "@getpaseo/plugin";
import { useToast } from "@getpaseo/plugin/client/ui";
import { useState, type ReactNode } from "react";
import { ScrollView, Text, View } from "react-native";
import { useShownHosts } from "./hosts";
import { Modal } from "./modal";
import { useJumpToNext } from "./rapid-view";
import { CompactKeysContext, hostShortcutId, KeyHint, shortcutSupport, useShortcut, useShortcutScope } from "./shortcut-runtime";
import { HOST_SHORTCUT_COUNT, shortcutsByGroup } from "./shortcuts";

export function ShortcutLayer({ theme, compact, children }: { theme: PluginTheme; compact: boolean; children: ReactNode }) {
  return (
    <CompactKeysContext.Provider value={compact}>
      {children}
      {shortcutSupport().actions ? <ScreenKeys theme={theme} /> : null}
    </CompactKeysContext.Provider>
  );
}

function ScreenKeys({ theme }: { theme: PluginTheme }) {
  const [open, setOpen] = useState(false);
  const hosts = useShownHosts();
  const rapid = useJumpToNext();
  const toast = useToast();
  useShortcutScope("nav");
  useShortcut("shortcuts.help", () => setOpen(true));
  useShortcut("rapid.toggle", () => {
    if (!rapid.ready) return false;
    rapid.set(!rapid.on);
    toast.show(rapid.on ? "Jump to next is off." : "Jump to next is on.");
  });
  // G 1…9: turn that host on or off, as tapping its button does. Off with the host buttons hidden.
  for (let index = 0; index < HOST_SHORTCUT_COUNT; index += 1) {
    // eslint-disable-next-line react-hooks/rules-of-hooks -- a fixed number of calls
    useShortcut(hostShortcutId(index)!, () => {
      const button = hosts.buttons[index];
      if (!hosts.showButtons || !button) return false;
      if (!button.usable) toast.error(button.reason ?? `${button.label} is unavailable.`);
      else if (!hosts.toggle(button.id)) toast.show("At least one host stays on.");
    });
  }
  return <ShortcutsSheet theme={theme} open={open} onOpenChange={setOpen} />;
}

// Every shortcut by group, with the keys this device uses (the user's own from Settings → Shortcuts).
export function ShortcutsSheet({ theme, open, onOpenChange }: { theme: PluginTheme; open: boolean; onOpenChange(open: boolean): void }) {
  const { colors } = theme;
  const hosts = useShownHosts();
  const groups = shortcutsByGroup();
  return (
    <Modal title="Multica shortcuts" open={open} onOpenChange={onOpenChange}>
      <Modal.Content>
        <CompactKeysContext.Provider value={false}>
          <ScrollView style={{ maxHeight: 560 }} contentContainerStyle={{ gap: 16, paddingBottom: 8 }}>
            {groups.map(({ group, items }) => {
              // Hosts: one row per host button, named.
              const rows =
                group === "Hosts"
                  ? hosts.showButtons
                    ? hosts.buttons.slice(0, HOST_SHORTCUT_COUNT).map((button, index) => ({ id: hostShortcutId(index)!, title: `Turn ${button.label} on or off` }))
                    : []
                  : items.map((item) => ({ id: item.id, title: item.title }));
              if (rows.length === 0) return null;
              return (
                <View key={group} accessibilityLabel={`${group} shortcuts`} style={{ gap: 4 }}>
                  <Text style={{ color: colors.foregroundMuted, fontSize: 11, fontWeight: "600", letterSpacing: 0.5 }}>{group.toUpperCase()}</Text>
                  {rows.map((row) => (
                    <View key={row.id} style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 28 }}>
                      <Text style={{ flex: 1, color: colors.foreground, fontSize: 13 }}>{row.title}</Text>
                      <KeyHint action={row.id} />
                    </View>
                  ))}
                </View>
              );
            })}
            <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>Change any of them in Settings → Shortcuts. Press ? again for Paseo's own shortcuts.</Text>
          </ScrollView>
        </CompactKeysContext.Provider>
      </Modal.Content>
    </Modal>
  );
}
