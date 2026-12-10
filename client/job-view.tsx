import type { PluginTheme } from "@getpaseo/plugin";
import { openExternalUrl } from "@getpaseo/plugin/client";
import { useRpc, useKey } from "./source";
import { Loading } from "@getpaseo/plugin/client/ui";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import { jobStepsRpc, stepLogRpc } from "../shared/contracts";
import { font, mono, radii, space, weight } from "./tokens";
import { paletteOf } from "./palette";

const MONO = Platform.select({ ios: "Menlo", android: "monospace", default: 'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", "DejaVu Sans Mono", monospace' });

type Check = { name: string; result: "passed" | "skipped" | "failed" | "pending"; url: string | null; jobId: number | null };

function resultColor(theme: PluginTheme, result: string | null): string {
  const colors = paletteOf(theme);
  if (result === "success" || result === "passed") return colors.success;
  if (result === "failure" || result === "failed" || result === "cancelled" || result === "timed_out") return colors.danger;
  if (result === "skipped") return colors.textMuted;
  return colors.warning;
}

function duration(seconds: number | null): string {
  if (seconds === null) return "";
  return seconds >= 60 ? `${Math.floor(seconds / 60)}m ${seconds % 60}s` : `${seconds}s`;
}

function LogLine({ theme, text }: { theme: PluginTheme; text: string }) {
  const colors = paletteOf(theme);
  const marker = /^##\[(group|error|warning|command)\](.*)$/.exec(text);
  const kind = marker?.[1];
  const body = marker ? marker[2] : text;
  const color = kind === "error" ? colors.danger : kind === "warning" ? colors.warningText : kind === "command" ? colors.textMuted : colors.text;
  return (
    <Text selectable style={{ color, fontFamily: MONO, ...mono.small, fontWeight: kind === "group" ? weight.semibold : weight.regular }}>
      {body || " "}
    </Text>
  );
}

function StepLog({ theme, repo, jobId, step }: { theme: PluginTheme; repo: string; jobId: number; step: number }) {
  const qk = useKey();
  const colors = paletteOf(theme);
  const getLog = useRpc(stepLogRpc);
  const log = useInfiniteQuery({
    queryKey: qk("step-log", repo, jobId, step),
    queryFn: ({ pageParam }) => getLog({ repo, jobId, step, before: pageParam }),
    initialPageParam: null as number | null,
    getNextPageParam: (page) => (page.start > 0 ? page.start : undefined),
  });
  if (log.isPending) return <Loading />;
  if (log.error) return <Text style={{ color: colors.danger, ...font.caption }}>{log.error.message}</Text>;
  const pages = [...log.data.pages].reverse();
  const total = log.data.pages[0]?.total ?? 0;
  return (
    <View style={{ gap: space[1], padding: space[2], borderRadius: radii.md, backgroundColor: colors.code }}>
      {log.hasNextPage && (
        <Pressable accessibilityRole="button" disabled={log.isFetchingNextPage} onPress={() => void log.fetchNextPage()}>
          <Text style={{ color: colors.link, ...font.caption }}>
            {log.isFetchingNextPage ? "Loading…" : `Show earlier lines (${pages[0]?.start ?? 0} more)`}
          </Text>
        </Pressable>
      )}
      {total === 0 && <Text style={{ color: colors.textMuted, ...font.caption }}>No log lines for this step.</Text>}
      {pages.flatMap((page) => page.lines).map((line, index) => (
        <LogLine key={index} theme={theme} text={line} />
      ))}
    </View>
  );
}

function JobSteps({ theme, repo, jobId }: { theme: PluginTheme; repo: string; jobId: number }) {
  const qk = useKey();
  const colors = paletteOf(theme);
  const getSteps = useRpc(jobStepsRpc);
  const job = useQuery({ queryKey: qk("job-steps", repo, jobId), queryFn: () => getSteps({ repo, jobId }) });
  const [openStep, setOpenStep] = useState<number | null>(null);
  if (job.isPending) return <Loading />;
  if (job.error) return <Text style={{ color: colors.danger, ...font.caption }}>{job.error.message}</Text>;
  if (job.data.steps.length === 0) return <Text style={{ color: colors.textMuted, ...font.caption }}>This job has no steps (it may have been skipped).</Text>;
  return (
    <View style={{ gap: space[0.5], paddingLeft: 18 }}>
      {job.data.steps.map((step) => {
        const open = openStep === step.number;
        return (
          <View key={step.number} style={{ gap: space[1] }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${open ? "Hide" : "Show"} log for step ${step.name}`}
              onPress={() => setOpenStep(open ? null : step.number)}
              style={{ flexDirection: "row", alignItems: "center", gap: space[2], paddingVertical: space[1] }}
            >
              <Text style={{ ...font.body, color: resultColor(theme, step.conclusion ?? step.status) }}>●</Text>
              <Text numberOfLines={1} style={{ flex: 1, color: colors.text, ...font.label }}>
                {step.name}
              </Text>
              <Text style={{ color: colors.textMuted, ...font.caption }}>{duration(step.seconds)}</Text>
              <Text style={{ ...font.body, color: colors.textMuted }}>{open ? "▾" : "▸"}</Text>
            </Pressable>
            {open && <StepLog theme={theme} repo={repo} jobId={jobId} step={step.number} />}
          </View>
        );
      })}
    </View>
  );
}

export function CheckRow({ theme, repo, check }: { theme: PluginTheme; repo: string; check: Check }) {
  const colors = paletteOf(theme);
  const [open, setOpen] = useState(false);
  const expandable = check.jobId !== null;
  return (
    <View style={{ gap: space[1] }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space[2] }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={expandable ? `${open ? "Hide" : "Show"} steps for ${check.name}` : `Open ${check.name}`}
          disabled={!expandable && !check.url}
          onPress={() => (expandable ? setOpen(!open) : check.url && void openExternalUrl(check.url))}
          style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: space[2], paddingVertical: space[1] }}
        >
          <Text style={{ ...font.body, color: resultColor(theme, check.result) }}>●</Text>
          <Text numberOfLines={2} style={{ ...font.body, flex: 1, color: colors.text }}>
            {check.name}
          </Text>
          <Text style={{ color: colors.textMuted, ...font.caption }}>{check.result}</Text>
          {expandable && <Text style={{ ...font.body, color: colors.textMuted }}>{open ? "▾" : "▸"}</Text>}
        </Pressable>
        {check.url && (
          <Pressable accessibilityRole="link" accessibilityLabel={`Open ${check.name} on GitHub`} hitSlop={8} onPress={() => void openExternalUrl(check.url!)}>
            <Text style={{ ...font.body, color: colors.link }}>↗</Text>
          </Pressable>
        )}
      </View>
      {open && check.jobId !== null && <JobSteps theme={theme} repo={repo} jobId={check.jobId} />}
    </View>
  );
}
