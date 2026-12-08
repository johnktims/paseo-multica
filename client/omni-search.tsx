import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc, useKey } from "./source";
import { Icon, Loading } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Pressable, Text, View, type LayoutChangeEvent, type TextInput as NativeTextInput } from "react-native";
import { TextInput } from "./keyboard";
import { searchRpc } from "../shared/contracts";
import { COLUMN_LABELS } from "./board";

const SEARCH_DELAY_MS = 300;

interface OmniSearchProps {
  theme: PluginTheme;
  query: string;
  onQuery(query: string): void;
  onOpen(issueId: string, identifier: string): void;
  onBarLayout(event: LayoutChangeEvent): void;
  // Each new value focuses the search field (the Search shortcut).
  focusRequest?: number;
}

export function OmniSearch({ theme, query, onQuery, onOpen, onBarLayout, focusRequest }: OmniSearchProps) {
  const qk = useKey();
  const { colors } = theme;
  const search = useRpc(searchRpc);
  const [term, setTerm] = useState(query.trim());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const input = useRef<NativeTextInput>(null);
  useEffect(() => {
    if (focusRequest) input.current?.focus();
  }, [focusRequest]);
  const results = useQuery({
    queryKey: qk("search", term),
    queryFn: () => search({ query: term }),
    enabled: term.length > 0,
    staleTime: 30_000,
  });

  function change(text: string) {
    onQuery(text);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setTerm(text.trim()), SEARCH_DELAY_MS);
  }

  function clear() {
    if (timer.current) clearTimeout(timer.current);
    onQuery("");
    setTerm("");
  }

  return (
    <View style={{ gap: 10 }}>
      <View
        onLayout={onBarLayout}
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          paddingHorizontal: 10,
          borderRadius: 8,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.surface1,
        }}
      >
        <Icon name="Search" size={16} color={colors.foregroundMuted} />
        <TextInput
          ref={input}
          accessibilityLabel="Search all tickets"
          placeholder="Search all tickets"
          placeholderTextColor={colors.foregroundMuted}
          value={query}
          onChangeText={change}
          autoCorrect={false}
          autoCapitalize="none"
          returnKeyType="search"
          style={{ flex: 1, paddingVertical: 10, color: colors.foreground }}
        />
        {query.length > 0 && (
          <Pressable accessibilityRole="button" accessibilityLabel="Clear search" hitSlop={8} onPress={clear}>
            <Icon name="X" size={16} color={colors.foregroundMuted} />
          </Pressable>
        )}
      </View>
      {term.length > 0 && (
        <View style={{ gap: 6 }}>
          {results.isPending && <Loading />}
          {results.error && <Text style={{ color: colors.statusDanger }}>{results.error.message}</Text>}
          {results.data?.length === 0 && <Text style={{ color: colors.foregroundMuted }}>No tickets match.</Text>}
          {results.data?.map((issue) => (
            <Pressable
              key={issue.id}
              accessibilityRole="button"
              accessibilityLabel={`${issue.identifier}: ${issue.title}`}
              onPress={() => onOpen(issue.id, issue.identifier)}
              style={({ pressed }) => ({
                padding: 10,
                borderRadius: 8,
                borderWidth: 1,
                borderColor: colors.border,
                backgroundColor: pressed ? colors.surface2 : colors.surface1,
                gap: 2,
              })}
            >
              <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>
                {issue.identifier} · {COLUMN_LABELS[issue.statusCategory] ?? issue.statusName}
                {issue.matchSource && issue.matchSource !== "title" ? ` · in ${issue.matchSource}` : ""}
              </Text>
              <Text numberOfLines={2} style={{ color: colors.foreground }}>
                {issue.title}
              </Text>
            </Pressable>
          ))}
        </View>
      )}
    </View>
  );
}
