import type { PluginOpenScreenInput, PluginScreenProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useMemo, useRef } from "react";
import { KeyboardAvoidingView, Modal, PanResponder, Platform, Pressable, SafeAreaView, Text, TextInput, View, type PanResponderInstance } from "react-native";
import { IssueScreen } from "./issue-screen";
import { closeTopLayer } from "./layers";
import { SidebarReaderShown, type ShownTicket } from "./open-on";
import { paletteOf } from "./palette";
import type { PaseoNavInput } from "./paseo-nav";
import { PrScreen } from "./pr-screen";
import { issueScreenTitle } from "./screen-title";
import type { ReaderEntry } from "./reader-stack";
import { font, heights, iconSize, space } from "./tokens";
import { claimsPanelSwipe, claimsPanelSwipeFirst, finishesPanelSwipe, staysSideways, type PanelDirection } from "./panel-swipe";

// While text is being edited the drag is the text's (moving the caret, selecting): no switch.
function editingText(): boolean {
  const state = (TextInput as unknown as { State?: { currentlyFocusedInput?(): unknown; currentlyFocusedField?(): unknown } }).State;
  return Boolean(state?.currentlyFocusedInput?.() ?? state?.currentlyFocusedField?.());
}

// A swipe between the sidebar's Inbox and the ticket it opened (client/panel-swipe.ts); `onSwitch`
// runs once the swipe has gone far enough and stayed sideways. One recognizer wins: once claimed it
// keeps the touch, and a cancelled or drifting drag does nothing.
export function usePanelSwipe(direction: PanelDirection, onSwitch: () => void): PanResponderInstance {
  const latest = useRef(onSwitch);
  latest.current = onSwitch;
  const drifted = useRef(false);
  return useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponderCapture: (_, gesture) => !editingText() && claimsPanelSwipeFirst(direction, gesture),
    onMoveShouldSetPanResponder: (_, gesture) => !editingText() && claimsPanelSwipe(direction, gesture),
    onPanResponderGrant: () => {
      drifted.current = false;
    },
    onPanResponderMove: (_, gesture) => {
      if (!staysSideways(gesture.dx, gesture.dy)) drifted.current = true;
    },
    onPanResponderTerminationRequest: () => false,
    onPanResponderTerminate: () => {
      drifted.current = true;
    },
    onPanResponderRelease: (_, gesture) => {
      if (finishesPanelSwipe(direction, gesture, drifted.current)) latest.current();
    },
  }), [direction]);
}

type ReaderProps = Pick<PluginScreenProps, "theme" | "layout" | "host"> & {
  stack: readonly ReaderEntry[];
  paseo: PaseoNavInput;
  onBack(): void;
  onClose(): void;
  // The ticket an entry shows after an in-place advance inside it.
  onShown(index: number, ticket: ShownTicket): void;
  openScreen(input: PluginOpenScreenInput): void;
  // What the reader goes back to at the bottom of its stack: the Inbox, or its Search (SWE-2523).
  origin?: "Inbox" | "Search";
};

// An Inbox ticket's screen title is "Inbox"; the reader names the ticket itself, so Back to it is not
// mistaken for Back to the Inbox. After Next or Previous inside the entry, the ticket it shows now.
const entryName = (entry: ReaderEntry) =>
  entry.screenId === "pr"
    ? `${(entry.params.repo ?? "").split("/").pop()}#${entry.params.number ?? ""}`
    : entry.shown?.identifier ?? entry.params.identifier ?? "the ticket";
const entryTitle = (entry: ReaderEntry) => {
  if (entry.screenId === "pr") return entryName(entry);
  const identifier = entry.shown?.identifier ?? entry.params.identifier;
  if (!identifier) return entryName(entry);
  const title = entry.shown ? entry.shown.title : entry.params.title;
  return issueScreenTitle({ identifier, title }, { moved: false, inboxList: false });
};

// Paseo's openScreen switches the phone out of the sidebar and pushes a route. A native modal
// keeps the actual drawer underneath, including its mounted list and scroll position. It holds a
// small stack: the ticket, and a pull request or followed ticket link on top of it. Each entry stays
// mounted beneath the one on top, so going back finds its place and its draft.
export function SidebarTicket({ stack, paseo, onBack, onClose, onShown, origin = "Inbox", ...screen }: ReaderProps) {
  const shown = useRef(onShown);
  shown.current = onShown;
  // One stable reporter per depth, so a report doesn't re-run when the stack changes.
  const reporters = useRef<((ticket: ShownTicket) => void)[]>([]);
  const reporter = (index: number) => (reporters.current[index] ??= (ticket) => shown.current(index, ticket));
  const colors = paletteOf(screen.theme);
  // A swipe right, from the edge or anywhere nothing else takes it, goes back one: to the ticket
  // beneath, or from the ticket to the Inbox. A swipe left there brings the ticket back.
  const swipeBack = usePanelSwipe(1, onBack);
  const top = stack[stack.length - 1];
  const below = stack[stack.length - 2];
  const backLabel = below ? `Back to ${entryName(below)}` : `Back to ${origin}`;

  return (
    // Escape and Android's Back reach this modal even while a picker or the chat sheet is open on
    // top of it; then they are that layer's, and only it closes.
    <Modal visible presentationStyle="fullScreen" animationType="none" onRequestClose={() => { if (!closeTopLayer()) onBack(); }}>
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.page }}>
        <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
          <View {...swipeBack.panHandlers} testID="multica-sidebar-ticket" style={{ flex: 1 }}>
            <View style={{ minHeight: heights.tap, flexDirection: "row", alignItems: "center", borderBottomWidth: 1, borderBottomColor: colors.divider }}>
              <Pressable accessibilityRole="button" accessibilityLabel={backLabel} onPress={onBack}
                style={{ width: heights.tap, height: heights.tap, justifyContent: "center", alignItems: "center" }}>
                <Icon name="ArrowLeft" size={iconSize.md} color={colors.text} />
              </Pressable>
              <Text testID="multica-sidebar-ticket-title" numberOfLines={1} style={{ ...font.body, flex: 1, color: colors.text, marginRight: space[3] }}>
                {top ? entryTitle(top) : ""}
              </Text>
              {below ? (
                <Pressable accessibilityRole="button" accessibilityLabel={`Back to ${origin}`} onPress={onClose}
                  style={{ minWidth: heights.tap, height: heights.tap, paddingHorizontal: space[2], justifyContent: "center", alignItems: "center" }}>
                  <Icon name={origin === "Search" ? "Search" : "Inbox"} size={iconSize.md} color={colors.textMuted} />
                </Pressable>
              ) : null}
            </View>
            {stack.map((entry, index) => (
              <View key={index} style={index === stack.length - 1 ? { flex: 1 } : { display: "none" }}
                accessibilityElementsHidden={index !== stack.length - 1} importantForAccessibility={index === stack.length - 1 ? "auto" : "no-hide-descendants"}>
                <SidebarReaderShown.Provider value={entry.screenId === "issue" ? reporter(index) : null}>
                  {entry.screenId === "pr"
                    ? <PrScreen {...screen} params={entry.params} />
                    : <IssueScreen {...screen} params={entry.params} paseo={paseo} />}
                </SidebarReaderShown.Provider>
              </View>
            ))}
          </View>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </Modal>
  );
}
