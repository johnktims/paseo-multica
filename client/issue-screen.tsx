import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { useRef } from "react";
import { ScrollView, Text, View } from "react-native";
import { IssueDetail } from "./issue-detail";
import { scrollToView } from "./scroll";

export function IssueScreen({ theme, layout, params }: PluginScreenProps) {
  const scrollRef = useRef<ScrollView>(null);
  const contentRef = useRef<View>(null);
  return (
    <ScrollView
      ref={scrollRef}
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
      style={{ flex: 1, backgroundColor: theme.colors.surface0 }}
      contentContainerStyle={{ padding: layout.compact ? 12 : 24 }}
    >
      <View ref={contentRef} style={{ gap: 12 }}>
      {params.issueId ? (
        <IssueDetail
          theme={theme}
          issueId={params.issueId}
          onRevealComposer={() => scrollRef.current?.scrollToEnd({ animated: true })}
          onScrollToView={(target) => scrollToView(scrollRef, contentRef, target)}
        />
      ) : (
        <Text style={{ color: theme.colors.statusDanger }}>No ticket selected.</Text>
      )}
      </View>
    </ScrollView>
  );
}
