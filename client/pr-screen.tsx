import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { openExternalUrl, useRpc } from "@getpaseo/plugin/client";
import { Loading, Markdown } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { prDetailRpc } from "../shared/contracts";
import { formatTime } from "./format";
import { ActionPanel } from "./pr-actions";
import { DiffFiles } from "./pr-diff";
import { availablePanels, TITLES, type PanelKind } from "./pr-panels";
import { ChecksBadge, prStateLabel } from "./ticket-prs";

type Tab = "files" | "checks" | "conversation";

export function PrScreen({ theme, layout, params }: PluginScreenProps) {
  const { colors } = theme;
  const repo = params.repo ?? "";
  const number = Number(params.number);
  const issueId = params.issueId ?? null;
  const getDetail = useRpc(prDetailRpc);
  const detail = useQuery({ queryKey: ["multica", "pr", repo, number], queryFn: () => getDetail({ repo, number }), enabled: Boolean(repo && number) });
  const [tab, setTab] = useState<Tab>("files");
  const [panel, setPanel] = useState<PanelKind | null>(null);
  const [selectedLine, setSelectedLine] = useState<{ path: string; line: number } | null>(null);
  const pad = layout.compact ? 12 : 24;

  if (!detail.data) {
    return (
      <View style={{ flex: 1, padding: pad, gap: 12, backgroundColor: colors.surface0 }}>
        {detail.error ? <Text style={{ color: colors.statusDanger }}>{detail.error.message}</Text> : <Loading />}
      </View>
    );
  }

  const { summary, files, checks, conversation, body, truncated } = detail.data;
  const state = prStateLabel(summary);

  function TabButton({ value, label }: { value: Tab; label: string }) {
    const selected = tab === value;
    return (
      <Pressable
        accessibilityRole="tab"
        accessibilityState={{ selected }}
        onPress={() => setTab(value)}
        style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 6, backgroundColor: selected ? colors.surface2 : "transparent" }}
      >
        <Text style={{ color: selected ? colors.foreground : colors.foregroundMuted }}>{label}</Text>
      </Pressable>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface0 }}>
      <View style={{ gap: 8, paddingHorizontal: pad, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.border }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>
            {summary.repo}#{summary.number} · {state.label}
            {summary.reviewDecision ? ` · ${summary.reviewDecision.toLowerCase().replace(/_/g, " ")}` : ""}
          </Text>
          <View style={{ flex: 1 }} />
          <Pressable accessibilityRole="link" onPress={() => void openExternalUrl(summary.url)}>
            <Text style={{ color: colors.accent, fontSize: 12 }}>GitHub ↗</Text>
          </Pressable>
        </View>
        <Text numberOfLines={2} style={{ color: colors.foreground, fontSize: 16, fontWeight: "600" }}>
          {summary.title}
        </Text>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <Text style={{ color: colors.statusSuccess, fontSize: 12 }}>+{summary.additions}</Text>
          <Text style={{ color: colors.statusDanger, fontSize: 12 }}>−{summary.deletions}</Text>
          <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>{summary.changedFiles} files</Text>
          <ChecksBadge theme={theme} checks={summary.checks} />
          {summary.autoMergeOn && <Text style={{ color: colors.accent, fontSize: 12 }}>auto-merge on</Text>}
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
          {availablePanels(summary, issueId !== null).map((kind) => (
            <Pressable
              key={kind}
              accessibilityRole="button"
              onPress={() => setPanel(panel === kind ? null : kind)}
              style={{
                paddingHorizontal: 10,
                paddingVertical: 6,
                borderRadius: 6,
                borderWidth: 1,
                borderColor: panel === kind ? colors.accent : colors.border,
                backgroundColor: panel === kind ? colors.surface2 : colors.surface1,
              }}
            >
              <Text style={{ color: kind === "admin_merge" ? colors.statusWarning : colors.foreground }}>{TITLES[kind]}</Text>
            </Pressable>
          ))}
        </ScrollView>
        {panel && (
          <ActionPanel
            key={`${panel}:${selectedLine?.path}:${selectedLine?.line}`}
            theme={theme}
            pr={summary}
            kind={panel}
            inline={selectedLine}
            issueId={issueId}
            onClose={() => setPanel(null)}
          />
        )}
        <View style={{ flexDirection: "row", gap: 4 }}>
          <TabButton value="files" label={`Files ${files.length}`} />
          <TabButton value="checks" label={`Checks ${checks.length}`} />
          <TabButton value="conversation" label={`Conversation ${conversation.length}`} />
        </View>
      </View>
      <ScrollView
        refreshControl={<RefreshControl refreshing={detail.isRefetching} onRefresh={() => void detail.refetch()} tintColor={colors.foregroundMuted} />}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: pad, gap: 12 }}
      >
        {tab === "files" && (
          <>
            {selectedLine ? (
              <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>
                Line {selectedLine.line} of {selectedLine.path.split("/").pop()} selected. Comment or Tell the agent will point at it.
              </Text>
            ) : (
              <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>Tap a line to comment on it.</Text>
            )}
            <DiffFiles
              theme={theme}
              files={files}
              selected={selectedLine}
              onSelectLine={(path, line) => {
                const same = selectedLine?.path === path && selectedLine.line === line;
                setSelectedLine(same ? null : { path, line });
                if (!same && panel !== "agent") setPanel("comment");
              }}
            />
            {truncated && <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>This diff is long. Some lines are only on GitHub.</Text>}
          </>
        )}
        {tab === "checks" &&
          checks.map((check, index) => (
            <Pressable
              key={`${check.name}-${index}`}
              accessibilityRole={check.url ? "link" : undefined}
              disabled={!check.url}
              onPress={() => check.url && void openExternalUrl(check.url)}
              style={{ flexDirection: "row", gap: 8, alignItems: "center" }}
            >
              <Text style={{ color: check.result === "passed" ? colors.statusSuccess : check.result === "failed" ? colors.statusDanger : colors.statusWarning }}>●</Text>
              <Text style={{ flex: 1, color: colors.foreground }}>{check.name}</Text>
              <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>{check.result}</Text>
            </Pressable>
          ))}
        {tab === "conversation" && (
          <>
            {body ? (
              <View style={{ padding: 10, borderRadius: 8, backgroundColor: colors.surface1 }}>
                <Markdown>{body}</Markdown>
              </View>
            ) : null}
            {conversation.map((entry, index) => (
              <View key={index} style={{ padding: 10, borderRadius: 8, backgroundColor: colors.surface1, gap: 4 }}>
                <Text style={{ color: colors.foreground, fontWeight: "600" }}>
                  {entry.author}
                  <Text style={{ color: colors.foregroundMuted, fontWeight: "400" }}>
                    {" "}
                    · {entry.kind.replace(/_/g, " ")} · {formatTime(entry.at)}
                  </Text>
                </Text>
                {entry.body ? <Markdown>{entry.body}</Markdown> : null}
              </View>
            ))}
          </>
        )}
      </ScrollView>
    </View>
  );
}
