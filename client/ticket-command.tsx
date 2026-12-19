// "Run a command" on a ticket (issue #62): type a command, the ticket's host runs it in the ticket's
// run directory and the output streams in below. Not interactive. Shown only when the host allows
// it (Settings → Commands) and the server found the run directory on that host; when the directory
// is gone or the run was on another machine, one line says so instead. The text comes only from
// what the user types or picks from their own history and chips (stored on this device); nothing
// on the ticket fills it in or starts a run.
import type { PluginTheme } from "@getpaseo/plugin";
import * as sdkUi from "@getpaseo/plugin/client/ui";
import { Icon, useToast } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { useStoredState } from "./use-stored";
import { FlatList, Pressable, ScrollView, Text, View, type NativeSyntheticEvent, type TextInput as NativeTextInput, type TextInputKeyPressEventData } from "react-native";
import { COMMAND_HISTORY_MAX, COMMAND_MAX_LENGTH, ticketWorkDirRpc } from "../shared/contracts";
import { exitSummary, formatCountdown, outputLines, rememberCommand, shortDir, type CommandRun } from "./command-model";
import { useCommandPrefs, updateCommandPrefs } from "./command-prefs";
import { isRunning, keepRunning, startCommand, stopCommand, useCommandRuns } from "./command-runs";
import { TextInput } from "./keyboard";
import { MONO } from "./pr-ui";
import { sourceKey, useKey, useRpc, useSource } from "./source";
import { useNow } from "./use-now";
import { font, iconSize, mono, radii, space, weight } from "./tokens";
import { paletteOf } from "./palette";

// What the server calls "no run has a directory": nothing to say then.
const NO_RUN = "No run of this ticket has a working directory";
const LINE_HEIGHT = 17;
const copyText = (sdkUi as unknown as { copyText?: (text: string) => Promise<void> }).copyText;

export function TicketCommand({ theme, compact, issueId, identifier, focusRequest }: { theme: PluginTheme; compact: boolean; issueId: string; identifier: string; focusRequest?: number }) {
  const colors = paletteOf(theme);
  const qk = useKey();
  const getDir = useRpc(ticketWorkDirRpc);
  // The same query as the Paseo block's (ticket-workspaces.tsx).
  const dir = useQuery({ queryKey: qk("workdir", issueId), queryFn: () => getDir({ issueId }), staleTime: 30_000 });
  const data = dir.data;
  if (!data || data.commands !== true) return null;
  if (!data.path) {
    if (!data.reason || data.reason === NO_RUN) return null;
    return (
      <Text accessibilityLabel="Commands unavailable" style={{ color: colors.textMuted, ...font.label }}>
        Run a command: {data.reason.charAt(0).toLowerCase() + data.reason.slice(1)}.
      </Text>
    );
  }
  return <Prompt theme={theme} compact={compact} issueId={issueId} identifier={identifier} dir={data.path} focusRequest={focusRequest} />;
}

function Prompt({ theme, compact, issueId, identifier, dir, focusRequest }: { theme: PluginTheme; compact: boolean; issueId: string; identifier: string; dir: string; focusRequest?: number }) {
  const colors = paletteOf(theme);
  const source = useSource();
  const toast = useToast();
  const runs = useCommandRuns(source, issueId);
  const { prefs } = useCommandPrefs();
  const last = runs[runs.length - 1];
  const running = isRunning(last);
  // What is typed is kept outside the component (a rotation redraws the ticket, issue #187).
  const [text, setText] = useStoredState(`ticket-command:${sourceKey(source)}:${issueId}`, "");
  const [open, setOpen] = useState(runs.length > 0 || text.length > 0);
  const [shownId, setShownId] = useState<string | null>(null);
  const recall = useRef(-1);
  const inputRef = useRef<NativeTextInput>(null);
  const shown = runs.find((run) => run.id === shownId) ?? last;

  useEffect(() => {
    if (!focusRequest) return;
    setOpen(true);
    setTimeout(() => inputRef.current?.focus(), 50);
  }, [focusRequest]);

  const run = () => {
    const command = text.trim();
    if (!command || running) return;
    updateCommandPrefs((current) => ({ ...current, history: rememberCommand(current.history, command, COMMAND_HISTORY_MAX) }));
    startCommand(source, issueId, identifier, command);
    setShownId(null);
    setText("");
    recall.current = -1;
  };

  // Up and down on a hardware keyboard walk this device's history.
  const onKeyPress = (event: NativeSyntheticEvent<TextInputKeyPressEventData>) => {
    const key = event.nativeEvent.key;
    if (key !== "ArrowUp" && key !== "ArrowDown") return;
    const history = prefs.history;
    if (history.length === 0) return;
    const next = key === "ArrowUp" ? Math.min(recall.current + 1, history.length - 1) : recall.current - 1;
    (event as unknown as { preventDefault?: () => void }).preventDefault?.();
    recall.current = Math.max(next, -1);
    setText(recall.current >= 0 ? history[recall.current]! : "");
  };

  return (
    <View style={{ borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={open ? "Hide Run a command" : "Show Run a command"}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        style={{ flexDirection: "row", alignItems: "center", gap: space[2], padding: space[3] }}
      >
        <Icon name="SquareTerminal" size={iconSize.md} color={colors.text} />
        <Text style={{ ...font.body, color: colors.text, fontWeight: weight.semibold }}>Run a command</Text>
        <Text numberOfLines={1} style={{ flex: 1, color: colors.textMuted, fontFamily: MONO, ...mono.base }}>
          in {shortDir(dir)}
        </Text>
        {running && !open ? <Text style={{ color: colors.warningText, ...font.caption }}>Running</Text> : null}
        <Icon name={open ? "ChevronUp" : "ChevronDown"} size={iconSize.md} color={colors.textMuted} />
      </Pressable>
      {open && (
        <View style={{ paddingHorizontal: space[3], paddingBottom: space[3], gap: space[2] }}>
          <Text selectable style={{ color: colors.textMuted, ...font.caption }}>
            Runs on this ticket's host as the Paseo daemon's user, in <Text style={{ fontFamily: MONO }}>{dir}</Text>. Not interactive: no input, stops after 2 minutes unless you keep it running.
          </Text>
          <View style={{ flexDirection: "row", gap: space[2], alignItems: "center" }}>
            <View style={{ flex: 1, flexDirection: "row", alignItems: "center", borderWidth: 1, borderColor: colors.border, borderRadius: radii.lg, paddingHorizontal: space[2], backgroundColor: colors.surface }}>
              <Text style={{ color: colors.textMuted, fontFamily: MONO, ...mono.base }}>$ </Text>
              <TextInput
                ref={inputRef}
                accessibilityLabel="Command"
                value={text}
                onChangeText={(value) => {
                  setText(value);
                  recall.current = -1;
                }}
                onSubmitEditing={run}
                onKeyPress={onKeyPress}
                blurOnSubmit={false}
                maxLength={COMMAND_MAX_LENGTH}
                autoCapitalize="none"
                autoCorrect={false}
                spellCheck={false}
                returnKeyType="go"
                placeholder="git status"
                placeholderTextColor={colors.textMuted}
                style={{ flex: 1, minWidth: 0, color: colors.text, fontFamily: MONO, ...mono.base, paddingVertical: compact ? space[2.5] : space[1.5] }}
              />
            </View>
            <Button theme={theme} label="Run" accessibilityLabel="Run command" primary disabled={running || !text.trim()} onPress={run} />
          </View>
          {prefs.chips.length > 0 && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space[1.5] }} keyboardShouldPersistTaps="handled">
              {prefs.chips.map((chip) => (
                <Pressable
                  key={chip}
                  accessibilityRole="button"
                  accessibilityLabel={`Use ${chip}`}
                  onPress={() => {
                    setText(chip);
                    inputRef.current?.focus();
                  }}
                  style={({ pressed }) => ({ borderRadius: radii.xl, borderWidth: 1, borderColor: colors.border, paddingHorizontal: space[2], paddingVertical: space[0.5], backgroundColor: pressed ? colors.pressed : "transparent" })}
                >
                  <Text style={{ color: colors.text, fontFamily: MONO, ...mono.base }}>{chip}</Text>
                </Pressable>
              ))}
            </ScrollView>
          )}
          {shown && (
            <RunView
              theme={theme}
              compact={compact}
              run={shown}
              live={shown === last && running}
              onStop={() => void stopCommand(source, issueId).catch((error: Error) => toast.error(error.message))}
              onKeep={() => void keepRunning(source, issueId).catch((error: Error) => toast.error(error.message))}
              onCopy={
                copyText
                  ? () =>
                      void copyText(shown.output)
                        .then(() => toast.show("Output copied"))
                        .catch(() => toast.error("Couldn't copy"))
                  : null
              }
            />
          )}
          {runs.length > 1 && (
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space[1.5], alignItems: "center" }}>
              <Text style={{ color: colors.textMuted, ...font.caption }}>Earlier:</Text>
              {runs
                .slice(0, -1)
                .reverse()
                .map((item) => (
                  <Pressable
                    key={item.id}
                    accessibilityRole="button"
                    accessibilityLabel={`Show output of ${item.command}`}
                    onPress={() => setShownId(item.id === shownId ? null : item.id)}
                    style={{ borderRadius: radii.md, paddingHorizontal: space[1.5], paddingVertical: space[0.5], backgroundColor: item.id === shown?.id ? colors.selected : "transparent" }}
                  >
                    <Text numberOfLines={1} style={{ color: colors.text, fontFamily: MONO, ...mono.base, maxWidth: 200 }}>
                      {item.command}
                    </Text>
                  </Pressable>
                ))}
            </View>
          )}
        </View>
      )}
    </View>
  );
}

function RunView({ theme, compact, run, live, onStop, onKeep, onCopy }: { theme: PluginTheme; compact: boolean; run: CommandRun; live: boolean; onStop(): void; onKeep(): void; onCopy: (() => void) | null }) {
  const colors = paletteOf(theme);
  const now = useNow(live);
  const lines = useMemo(() => outputLines(run.output), [run.output]);
  const listRef = useRef<FlatList<string>>(null);
  const follow = useRef(true);
  const height = Math.min(compact ? 260 : 320, Math.max(lines.length, 3) * LINE_HEIGHT + 18);
  const remaining = run.deadlineAt === null ? null : run.deadlineAt - now;
  const canKeep = run.deadlineAt !== null && run.limitAt !== null && run.limitAt - run.deadlineAt > 1000;
  const failed = run.status === "failed" || (run.status === "done" && (run.code !== 0 || run.signal !== null));
  return (
    <View style={{ gap: space[1.5] }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space[2], flexWrap: "wrap" }}>
        <Text numberOfLines={1} style={{ flexShrink: 1, color: colors.text, fontFamily: MONO, ...mono.base }}>
          $ {run.command}
        </Text>
        <View style={{ flex: 1 }} />
        {live ? (
          <>
            <Text accessibilityLabel="Time left" style={{ color: colors.textMuted, ...font.caption, fontVariant: ["tabular-nums"] }}>
              {run.status === "starting" ? "Starting…" : remaining !== null ? `Stops in ${formatCountdown(remaining)}` : "Running"}
            </Text>
            {canKeep && <Button theme={theme} label="Keep running" accessibilityLabel="Keep running" onPress={onKeep} />}
            <Button theme={theme} label="Stop" accessibilityLabel="Stop command" danger onPress={onStop} />
          </>
        ) : (
          <Text accessibilityLabel="Command result" style={{ color: failed ? colors.danger : colors.success, ...font.caption }}>
            {exitSummary(run)}
          </Text>
        )}
        {onCopy && run.output ? <Button theme={theme} label="Copy output" accessibilityLabel="Copy output" onPress={onCopy} /> : null}
      </View>
      {run.truncated && <Text style={{ color: colors.textMuted, ...font.caption }}>Showing the last 200 KB of output.</Text>}
      {(run.output || live) && (
        <View style={{ height, borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, overflow: "hidden" }}>
          <ScrollView horizontal nestedScrollEnabled contentContainerStyle={{ minWidth: "100%" }}>
            <FlatList
              ref={listRef}
              accessibilityLabel="Command output"
              data={lines}
              nestedScrollEnabled
              keyExtractor={(_, index) => String(index)}
              getItemLayout={(_, index) => ({ length: LINE_HEIGHT, offset: LINE_HEIGHT * index + 8, index })}
              initialNumToRender={40}
              windowSize={7}
              contentContainerStyle={{ paddingVertical: space[2], paddingHorizontal: space[2.5] }}
              scrollEventThrottle={50}
              onScroll={(event) => {
                const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
                follow.current = contentOffset.y + layoutMeasurement.height >= contentSize.height - LINE_HEIGHT * 2;
              }}
              onContentSizeChange={() => {
                if (follow.current) listRef.current?.scrollToEnd({ animated: false });
              }}
              renderItem={({ item }) => (
                <Text selectable style={{ ...mono.base, height: LINE_HEIGHT, lineHeight: LINE_HEIGHT, color: colors.text, fontFamily: MONO }}>
                  {item || " "}
                </Text>
              )}
            />
          </ScrollView>
        </View>
      )}
    </View>
  );
}

function Button({ theme, label, accessibilityLabel, onPress, disabled = false, primary = false, danger = false }: { theme: PluginTheme; label: string; accessibilityLabel: string; onPress(): void; disabled?: boolean; primary?: boolean; danger?: boolean }) {
  const colors = paletteOf(theme);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        borderRadius: radii.md,
        borderWidth: primary ? 0 : 1,
        borderColor: colors.border,
        paddingHorizontal: space[2.5],
        paddingVertical: space[1.5],
        opacity: disabled ? 0.5 : 1,
        backgroundColor: primary ? colors.primary : pressed ? colors.pressed : "transparent",
      })}
    >
      <Text style={{ color: primary ? colors.primaryText : danger ? colors.danger : colors.text, ...font.label, fontWeight: weight.medium }}>{label}</Text>
    </Pressable>
  );
}
