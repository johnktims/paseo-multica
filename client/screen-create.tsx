import type { PluginTheme } from "@getpaseo/plugin";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useShownHosts } from "./hosts";
import { paletteOf } from "./palette";
import { SourceProvider, sourceKey, type Source } from "./source";
import { font, space } from "./tokens";
import { Modal } from "./modal";
import { CreateTicketDialog } from "./create-ticket";
import { closeNewIssue, openNewIssue, useNewIssueOpen } from "./new-issue-draft";
import { HostPip } from "./host-tag";
import { parseSourceKey } from "./source-key";

// The navigation and standalone Inbox screens share the same host picker, form and draft.
export function useScreenCreate(theme: PluginTheme, compact: boolean, onCreated: (source: Source, issueId: string) => void) {
  const colors = paletteOf(theme);
  const hosts = useShownHosts();
  // Kept outside the component, so a rotation that redraws this screen in the other layout finds the
  // form open (new-issue-draft.ts).
  const creatingOpen = useNewIssueOpen<{ source: string }>("screen");
  const creating: Source | null = creatingOpen ? parseSourceKey(creatingOpen.meta.source) : null;
  const setCreating = (next: Source | null) => (next ? openNewIssue("screen", `screen:${sourceKey(next)}`, { source: sourceKey(next) }) : closeNewIssue("screen"));
  const [choosingHost, setChoosingHost] = useState(false);
  function newIssue() {
    if (hosts.multi) setChoosingHost(true);
    else setCreating(hosts.shown[0]);
  }

  const dialogs = (
    <>
      <Modal title="New issue on which host?" open={choosingHost} onOpenChange={(open) => !open && setChoosingHost(false)}>
        <Modal.Content>
          {hosts.shown.map((source) => (
            <Pressable
              key={source.hostId}
              accessibilityRole="button"
              accessibilityLabel={`New issue on ${hosts.label(source.hostId)}`}
              onPress={() => {
                setChoosingHost(false);
                setCreating(source);
              }}
              style={{ paddingVertical: space[3], paddingHorizontal: space[1], borderBottomWidth: 1, borderBottomColor: colors.divider }}
            >
              <View style={{ flexDirection: "row", alignItems: "center", gap: space[2] }}>
                <HostPip color={hosts.tint(source.hostId, theme)} size={8} />
                <Text style={{ color: colors.text, ...font.body }}>{hosts.label(source.hostId)}</Text>
              </View>
            </Pressable>
          ))}
        </Modal.Content>
      </Modal>
      {creating && (
        <SourceProvider source={creating}>
          <CreateTicketDialog
            theme={theme}
            compact={compact}
            open
            slot={creatingOpen?.slot ?? ""}
            restored={creatingOpen?.restored ?? false}
            project={null}
            onClose={() => setCreating(null)}
            onCreated={(issueId) => onCreated(creating, issueId)}
          />
        </SourceProvider>
      )}
    </>
  );
  return { newIssue, dialogs };
}
