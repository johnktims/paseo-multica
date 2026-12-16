import type { PluginOpenScreenInput, PluginScreenProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useMemo, useRef } from "react";
import { KeyboardAvoidingView, Modal, PanResponder, Platform, Pressable, SafeAreaView, Text, View } from "react-native";
import { IssueScreen } from "./issue-screen";
import { paletteOf } from "./palette";
import { issueScreenTitle } from "./screen-title";
import { font, heights, iconSize, space } from "./tokens";

// Paseo's openScreen switches the phone out of the sidebar and pushes a route. A native modal
// keeps the actual drawer underneath, including its mounted list and scroll position.
export function SidebarTicket({ onClose, ...screen }: PluginScreenProps & { onClose(): void; openScreen(input: PluginOpenScreenInput): void }) {
  const colors = paletteOf(screen.theme);
  const close = useRef(onClose);
  close.current = onClose;
  const edgeBack = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponderCapture: (_, gesture) =>
      gesture.x0 <= 24 && gesture.dx > 12 && gesture.dx > Math.abs(gesture.dy) * 2,
    onPanResponderRelease: (_, gesture) => {
      if (gesture.dx >= 55) close.current();
    },
  }), []);

  return (
    <Modal visible presentationStyle="fullScreen" animationType="none" onRequestClose={onClose}>
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.page }}>
        <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
          <View {...edgeBack.panHandlers} testID="multica-sidebar-ticket" style={{ flex: 1 }}>
            <View style={{ minHeight: heights.tap, flexDirection: "row", alignItems: "center", borderBottomWidth: 1, borderBottomColor: colors.divider }}>
              <Pressable accessibilityRole="button" accessibilityLabel="Back to Inbox" onPress={onClose}
                style={{ width: heights.tap, height: heights.tap, justifyContent: "center", alignItems: "center" }}>
                <Icon name="ArrowLeft" size={iconSize.md} color={colors.text} />
              </Pressable>
              <Text numberOfLines={1} style={{ ...font.body, flex: 1, color: colors.text, marginRight: space[3] }}>
                {issueScreenTitle(screen.params, { moved: false, inboxList: false })}
              </Text>
            </View>
            <IssueScreen {...screen} />
          </View>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </Modal>
  );
}
