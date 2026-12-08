import { MERGED } from "./fixed-colors";
import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc, useKey } from "./source";
import { useQuery } from "@tanstack/react-query";
import { Pressable, Text, View } from "react-native";
import { ticketPrsRpc, type PrSummary } from "../shared/contracts";

export function prStateLabel(pr: PrSummary): { label: string; tone: "open" | "draft" | "merged" | "closed" | "unknown" } {
  if (pr.error) return { label: "unavailable", tone: "unknown" };
  if (pr.state === "MERGED") return { label: "merged", tone: "merged" };
  if (pr.state === "CLOSED") return { label: "closed", tone: "closed" };
  return pr.isDraft ? { label: "draft", tone: "draft" } : { label: "open", tone: "open" };
}

export function ChecksBadge({ theme, checks }: { theme: PluginTheme; checks: PrSummary["checks"] }) {
  const { colors } = theme;
  if (checks.passed + checks.skipped + checks.failed + checks.pending === 0) return null;
  const color = checks.failed > 0 ? colors.statusDanger : checks.pending > 0 ? colors.statusWarning : colors.statusSuccess;
  const lead = checks.failed > 0 ? `${checks.failed} failing` : checks.pending > 0 ? `${checks.pending} running` : `${checks.passed} passed`;
  return (
    <Text style={{ color, fontSize: 12 }}>
      ● {lead}
      {checks.skipped > 0 ? <Text style={{ color: colors.foregroundMuted }}>{` · ${checks.skipped} skipped`}</Text> : null}
    </Text>
  );
}

export function TicketPrs({ theme, issueId, onOpenPr }: { theme: PluginTheme; issueId: string; onOpenPr(repo: string, number: number): void }) {
  const qk = useKey();
  const { colors } = theme;
  const getPrs = useRpc(ticketPrsRpc);
  const prs = useQuery({ queryKey: qk("ticket-prs", issueId), queryFn: () => getPrs({ issueId }), staleTime: 60_000 });
  if (!prs.data?.length) return null;
  const toneColor = { open: colors.statusSuccess, draft: colors.foregroundMuted, merged: MERGED, closed: colors.statusDanger, unknown: colors.foregroundMuted };
  return (
    <View style={{ gap: 6 }}>
      <Text style={{ color: colors.foreground, fontWeight: "600" }}>Pull requests ({prs.data.length})</Text>
      {prs.data.map((pr) => {
        const state = prStateLabel(pr);
        return (
          <Pressable
            key={`${pr.repo}#${pr.number}`}
            accessibilityRole="button"
            accessibilityLabel={`Open pull request ${pr.repo} number ${pr.number}`}
            onPress={() => onOpenPr(pr.repo, pr.number)}
            style={({ pressed }) => ({
              padding: 10,
              borderRadius: 8,
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: pressed ? colors.surface2 : colors.surface1,
              gap: 3,
            })}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Text style={{ color: toneColor[state.tone], fontSize: 12, fontWeight: "600" }}>{state.label}</Text>
              <Text numberOfLines={1} style={{ flex: 1, color: colors.foregroundMuted, fontSize: 12 }}>
                {pr.repo.split("/")[1]}#{pr.number}
              </Text>
              <Text style={{ color: colors.statusSuccess, fontSize: 12 }}>+{pr.additions}</Text>
              <Text style={{ color: colors.statusDanger, fontSize: 12 }}>−{pr.deletions}</Text>
            </View>
            <Text numberOfLines={2} style={{ color: colors.foreground }}>
              {pr.title}
            </Text>
            <ChecksBadge theme={theme} checks={pr.checks} />
          </Pressable>
        );
      })}
    </View>
  );
}
