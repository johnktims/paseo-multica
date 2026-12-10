// What every Multica screen does with keys: the `nav` scope (so G I, C, ? and the rest work
// anywhere on the screen), the shortcuts sheet on ? and Jump to next on
// Shift+N. On an app without shortcuts it only passes the layout down.
import type { PluginTheme } from "@getpaseo/plugin";
import { useToast } from "@getpaseo/plugin/client/ui";
import { useState, type ReactNode } from "react";
import { ScrollView, Text, View } from "react-native";
import { Modal } from "./modal";
import { useJumpToNext } from "./rapid-view";
import { CompactKeysContext, KeyHint, shortcutSupport, useShortcut, useShortcutScope } from "./shortcut-runtime";
import { shortcutsByGroup } from "./shortcuts";
import { font, space, weight } from "./tokens";
import { paletteOf } from "./palette";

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
  const rapid = useJumpToNext();
  const toast = useToast();
  useShortcutScope("nav");
  useShortcut("shortcuts.help", () => setOpen(true));
  useShortcut("rapid.toggle", () => {
    if (!rapid.ready) return false;
    rapid.set(!rapid.on);
    toast.show(rapid.on ? "Jump to next is off." : "Jump to next is on.");
  });
  return <ShortcutsSheet theme={theme} open={open} onOpenChange={setOpen} />;
}

// Every shortcut by group, with the keys this device uses (the user's own from Settings → Shortcuts).
export function ShortcutsSheet({ theme, open, onOpenChange }: { theme: PluginTheme; open: boolean; onOpenChange(open: boolean): void }) {
  const colors = paletteOf(theme);
  const groups = shortcutsByGroup();
  return (
    <Modal title="Multica shortcuts" open={open} onOpenChange={onOpenChange}>
      <Modal.Content>
        <CompactKeysContext.Provider value={false}>
          <ScrollView style={{ maxHeight: 560 }} contentContainerStyle={{ gap: space[4], paddingBottom: space[2] }}>
            {groups.map(({ group, items }) => {
              const rows = items.map((item) => ({ id: item.id, title: item.title }));
              if (rows.length === 0) return null;
              return (
                <View key={group} accessibilityLabel={`${group} shortcuts`} style={{ gap: space[1] }}>
                  <Text style={{ color: colors.textMuted, ...font.micro, fontWeight: weight.semibold, letterSpacing: 0.5 }}>{group.toUpperCase()}</Text>
                  {rows.map((row) => (
                    <View key={row.id} style={{ flexDirection: "row", alignItems: "center", gap: space[3], minHeight: 28 }}>
                      <Text style={{ flex: 1, color: colors.text, ...font.label }}>{row.title}</Text>
                      <KeyHint action={row.id} />
                    </View>
                  ))}
                </View>
              );
            })}
            <Text style={{ color: colors.textMuted, ...font.caption }}>Change any of them in Settings → Shortcuts. Press ? again for Paseo's own shortcuts.</Text>
          </ScrollView>
        </CompactKeysContext.Provider>
      </Modal.Content>
    </Modal>
  );
}
