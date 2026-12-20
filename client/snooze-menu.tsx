// The snooze choices (issue #151): 1 hour to 1 week, each with when the ticket comes back, then Pick
// a time. On wide layouts a menu that floats under the Snooze button: it takes focus on its first
// choice, ↑ / ↓ (or ← / →) move, 1–6 pick by number, Enter picks, Esc closes and gives focus back
// (`onClose`). On a phone a grid of two columns, each choice with its time under it. The times are
// worked out on the device (snooze-times.ts) and sent as a time.
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Platform, Pressable, Text, TextInput, View } from "react-native";
import { SNOOZE_FORMAT } from "./format";
import { MAX_PICK_DAYS, MORNING_HOUR, dayText, parseClock, pickedTime, pickProblem, rfc3339, snoozeChoices, whenText, type SnoozeKey } from "./snooze-times";
import { nearestPreset } from "./snooze-times";
import { paletteOf } from "./palette";
import { choiceKey } from "./choice-keys";
import { font, heights, iconSize, radii, space, weight } from "./tokens";
import { useStoredState } from "./use-stored";
import { writeDraft } from "./drafts";

// What the host is told: the time (`at`), and the nearest preset for a host whose plugin predates it.
export interface SnoozeUntil {
  preset: SnoozeKey;
  at: string;
}

type Focusable = { focus?(): void } | null;
const focus = (target: unknown) => (target as Focusable)?.focus?.();

// react-native-web passes keyboard events through on a View; React Native's types don't have them.
type KeyEvent = { key: string; shiftKey?: boolean; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean; preventDefault(): void; stopPropagation(): void; nativeEvent?: { key?: string } };
const onKeys = (handler: (event: KeyEvent) => void) => (Platform.OS === "web" ? ({ onKeyDown: handler } as object) : {});

const NO_OUTLINE = (Platform.OS === "web" ? { outlineStyle: "none", outlineWidth: 0 } : {}) as object;

interface SnoozeMenuProps {
  theme: PluginTheme;
  compact: boolean;
  onPick(until: SnoozeUntil): void;
  // Esc (or Back from the first page): close, and focus what opened it.
  onClose(): void;
  // "panel": under a ticket's header (a floating menu on wide layouts, a grid on a phone); "list": the
  // rows of a menu that is already a dialog (the inbox row's ... menu).
  variant?: "panel" | "list";
  // Shown above the choices in the "list" variant ("‹ Back").
  header?: ReactNode;
  // Where Pick a time and what is typed in it are kept, so they survive a layout flip (issue #187);
  // the owner clears it (clearDrafts) when the menu closes.
  storeKey: string;
}

export function SnoozeMenu({ theme, compact, onPick, onClose, variant = "panel", header, storeKey }: SnoozeMenuProps) {
  const colors = paletteOf(theme);
  // The times are taken when the menu opens (and again each minute it stays open).
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const choices = useMemo(() => snoozeChoices(now, SNOOZE_FORMAT), [now]);
  const [picking, setPicking] = useStoredState(`${storeKey}:picking`, false, { afterFlip: true });
  const [active, setActive] = useState(0);
  const items = useRef<unknown[]>([]);
  const keyboard = !compact && Platform.OS === "web";
  const count = choices.length + 1;

  useEffect(() => {
    if (keyboard && !picking) setTimeout(() => focus(items.current[active]), 0);
    // Only when it opens or comes back from the picker.
  }, [picking]);

  const pick = (index: number) => {
    if (index === choices.length) return setPicking(true);
    const choice = choices[index];
    // Times move on while the menu is open: the end as of the moment it is picked.
    const fresh = snoozeChoices(new Date(), SNOOZE_FORMAT).find((item) => item.key === choice.key) ?? choice;
    onPick({ preset: fresh.key, at: rfc3339(fresh.at) });
  };
  const move = (index: number) => {
    const next = (index + count) % count;
    setActive(next);
    focus(items.current[next]);
  };
  // The keys of every set of choices (choice-keys.ts); 1–6 pick the lengths.
  const onKeyDown = (event: KeyEvent) => {
    if (picking) return;
    const action = choiceKey({ ...event, key: event.key ?? event.nativeEvent?.key ?? "" }, active, count, choices.length);
    if (!action) return;
    event.preventDefault();
    event.stopPropagation();
    if (action.kind === "move") move(action.to);
    else if (action.kind === "pick") pick(action.index);
    else onClose();
  };

  if (picking) {
    return <TimePicker theme={theme} compact={compact} variant={variant} onPick={onPick} onBack={() => {
      writeDraft(`${storeKey}:time`, null);
      setPicking(false);
    }} storeKey={`${storeKey}:time`} />;
  }

  const row = (label: string, when: string | null, index: number, accessibilityLabel: string, icon?: ReactNode) => {
    const on = keyboard && index === active;
    return (
      <Pressable
        key={accessibilityLabel}
        ref={(node) => void (items.current[index] = node)}
        accessibilityRole="menuitem"
        accessibilityLabel={accessibilityLabel}
        onPress={() => pick(index)}
        onFocus={() => setActive(index)}
        style={({ pressed }) => ({
          flexDirection: "row",
          alignItems: "center",
          gap: space[2],
          minHeight: variant === "list" || compact ? heights.tap : heights.row,
          paddingHorizontal: variant === "list" ? space[1] : space[2.5],
          borderRadius: variant === "list" ? 0 : radii.md,
          borderBottomWidth: variant === "list" ? 1 : 0,
          borderBottomColor: colors.divider,
          backgroundColor: pressed ? colors.pressed : on ? colors.hover : "transparent",
          ...NO_OUTLINE,
        })}
      >
        {icon}
        <Text style={{ flex: 1, color: colors.text, ...(variant === "list" ? font.body : font.label) }}>{label}</Text>
        {when ? <Text style={{ color: colors.textMuted, ...font.caption, fontVariant: ["tabular-nums"] }}>{when}</Text> : null}
        {keyboard && variant === "panel" ? <Text style={{ color: colors.textFaint, ...font.caption, minWidth: 8, textAlign: "right" }}>{index + 1}</Text> : null}
      </Pressable>
    );
  };
  const pickIcon = <Icon name="CalendarClock" size={iconSize.sm} color={colors.textMuted} />;

  if (variant === "list") {
    return (
      <View accessibilityRole="menu" accessibilityLabel="Snooze until" {...onKeys(onKeyDown)}>
        {header}
        {choices.map((choice, index) => row(choice.label, choice.when, index, `Snooze for ${choice.label}, until ${choice.when}`))}
        {row("Pick a time…", null, choices.length, "Pick a time to snooze until", pickIcon)}
      </View>
    );
  }

  if (compact) {
    // Two columns of chips: the length, and under it when it ends.
    return (
      <View accessibilityRole="menu" accessibilityLabel="Snooze until" style={{ flexDirection: "row", flexWrap: "wrap", gap: space[1.5], paddingHorizontal: space[3], paddingVertical: space[2], borderBottomWidth: 1, borderBottomColor: colors.divider }}>
        {[...choices.map((choice) => ({ label: choice.label, when: choice.when as string | null, name: `Snooze for ${choice.label}, until ${choice.when}` })), { label: "Pick a time…", when: null, name: "Pick a time to snooze until" }].map((item, index) => (
          <Pressable
            key={item.name}
            accessibilityRole="menuitem"
            accessibilityLabel={item.name}
            onPress={() => pick(index)}
            style={({ pressed }) => ({ flexBasis: "48%", flexGrow: 1, minHeight: heights.tap, justifyContent: "center", paddingHorizontal: space[2.5], paddingVertical: space[1], borderRadius: radii.md, borderWidth: 1, borderColor: colors.border, backgroundColor: pressed ? colors.pressed : colors.surface })}
          >
            <Text style={{ color: colors.text, ...font.label, fontWeight: weight.medium }}>{item.label}</Text>
            {item.when ? <Text numberOfLines={1} style={{ color: colors.textMuted, ...font.caption }}>{item.when}</Text> : null}
          </Pressable>
        ))}
      </View>
    );
  }

  // Wide: a menu floating under the header's Snooze button, over the page (it takes no room in it).
  return (
    <View style={{ zIndex: 30, height: 0 }}>
      <View
        accessibilityRole="menu"
        accessibilityLabel="Snooze until"
        {...onKeys(onKeyDown)}
        style={{ position: "absolute", top: space[1], right: space[4], width: 280, padding: space[1], borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.popover, ...colors.popoverShadow }}
      >
        {choices.map((choice, index) => row(choice.label, choice.when, index, `Snooze for ${choice.label}, until ${choice.when}`))}
        <View style={{ height: 1, marginVertical: space[1], backgroundColor: colors.divider }} />
        {row("Pick a time…", null, choices.length, "Pick a time to snooze until", pickIcon)}
      </View>
    </View>
  );
}

// Pick a time: a day (‹ Tomorrow, Fri, Dec 12 ›) and a time of day typed in ("9:00", "5:30 PM"),
// with when that is, or why it can't be. Enter snoozes, Esc goes back to the choices.
function TimePicker({ theme, compact, variant, onPick, onBack, storeKey }: { theme: PluginTheme; compact: boolean; variant: "panel" | "list"; onPick(until: SnoozeUntil): void; onBack(): void; storeKey: string }) {
  const colors = paletteOf(theme);
  const [now] = useState(() => new Date());
  // The day and the time typed, kept across a layout flip; Back starts the next visit afresh.
  const [picked, setPicked] = useStoredState<{ day: number; clock: string } | null>(storeKey, null, { afterFlip: true });
  const day = picked?.day ?? 1;
  const clock = picked?.clock ?? SNOOZE_FORMAT.time(pickedTime(now, 1, { hours: MORNING_HOUR, minutes: 0 }));
  const setDay = (next: (current: number) => number) => setPicked({ day: next(day), clock });
  const setClock = (next: string) => setPicked({ day, clock: next });
  const input = useRef<TextInput>(null);
  const parsed = parseClock(clock);
  const at = parsed ? pickedTime(now, day, parsed) : null;
  const problem = pickProblem(at, new Date());
  const dayDate = pickedTime(now, day, { hours: 12, minutes: 0 });
  const dayName = dayText(dayDate, now, SNOOZE_FORMAT);
  const dayLabel = day <= 1 ? `${dayName}, ${SNOOZE_FORMAT.weekday(dayDate)}, ${SNOOZE_FORMAT.date(dayDate)}` : day < 7 ? `${dayName}, ${SNOOZE_FORMAT.date(dayDate)}` : dayName;
  useEffect(() => {
    if (!compact) setTimeout(() => input.current?.focus(), 0);
  }, []);
  const submit = () => {
    if (!at || problem) return;
    onPick({ preset: nearestPreset(at, new Date()), at: rfc3339(at) });
  };
  const tap = compact || variant === "list" ? heights.tap : heights.button;
  const stacked = !compact && variant === "panel";
  const step = (by: number, label: string, icon: "ChevronLeft" | "ChevronRight", disabled: boolean) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={() => setDay((current) => Math.max(0, Math.min(MAX_PICK_DAYS, current + by)))}
      hitSlop={4}
      style={({ pressed }) => ({ width: tap, height: tap, alignItems: "center", justifyContent: "center", borderRadius: radii.md, backgroundColor: pressed ? colors.pressed : "transparent", opacity: disabled ? 0.4 : 1 })}
    >
      <Icon name={icon} size={iconSize.sm} color={colors.text} />
    </Pressable>
  );
  const body = (
    <View
      {...onKeys((event) => {
        if ((event.key ?? event.nativeEvent?.key) !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        onBack();
      })}
      style={{ gap: space[2], padding: variant === "list" ? 0 : space[1.5] }}
    >
      <Pressable accessibilityRole="button" accessibilityLabel="Back to snooze times" onPress={onBack} style={{ flexDirection: "row", alignItems: "center", gap: space[1], minHeight: stacked ? tap : heights.button, alignSelf: "flex-start" }}>
        <Icon name="ChevronLeft" size={iconSize.sm} color={colors.textMuted} />
        <Text style={{ color: colors.text, ...font.label, fontWeight: weight.semibold }}>Pick a time</Text>
      </Pressable>
      {/* Wide menu: the day, the time and the result one under another; a phone or dialog has the room
          for the day and the time side by side, and the result beside Snooze. */}
      <View style={{ flexDirection: stacked ? "column" : "row", alignItems: stacked ? "stretch" : "center", gap: space[2] }}>
        <View style={{ flex: stacked ? undefined : 1, flexDirection: "row", alignItems: "center", gap: space[0.5] }}>
          {step(-1, "Earlier day", "ChevronLeft", day <= 0)}
          <Text accessibilityLabel={`Day: ${dayLabel}`} numberOfLines={1} style={{ flex: 1, textAlign: "center", color: colors.text, ...font.label }}>
            {dayLabel}
          </Text>
          {step(1, "Later day", "ChevronRight", day >= MAX_PICK_DAYS)}
        </View>
        <TextInput
          ref={input}
          accessibilityLabel="Time of day"
          value={clock}
          onChangeText={setClock}
          onSubmitEditing={submit}
          blurOnSubmit={false}
          placeholder="9:00 AM"
          placeholderTextColor={colors.textFaint}
          returnKeyType="done"
          style={{ width: stacked ? undefined : 104, minHeight: tap, paddingHorizontal: space[2], borderRadius: radii.md, borderWidth: 1, borderColor: problem && parsed ? colors.danger : colors.inputBorder, backgroundColor: colors.input, color: colors.text, ...(compact ? font.inputCompact : font.label) }}
        />
      </View>
      <View style={{ flexDirection: stacked ? "column" : "row", alignItems: stacked ? "stretch" : "center", gap: space[2] }}>
        <Text accessibilityLiveRegion="polite" style={{ flex: stacked ? undefined : 1, color: problem ? colors.danger : colors.textMuted, ...font.caption }}>
          {problem ?? `Comes back ${whenText(at!, new Date(), SNOOZE_FORMAT)}`}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Snooze until the picked time"
          accessibilityState={{ disabled: Boolean(problem) }}
          disabled={Boolean(problem)}
          onPress={submit}
          style={{ minHeight: tap, paddingHorizontal: space[4], alignItems: "center", justifyContent: "center", borderRadius: radii.md, backgroundColor: problem ? colors.primaryDisabled : colors.primary }}
        >
          <Text style={{ color: problem ? colors.primaryDisabledText : colors.primaryText, ...font.label, fontWeight: weight.medium }}>Snooze</Text>
        </Pressable>
      </View>
    </View>
  );
  if (variant === "list") return body;
  if (compact) return <View style={{ paddingHorizontal: space[3], paddingVertical: space[2], borderBottomWidth: 1, borderBottomColor: colors.divider }}>{body}</View>;
  return (
    <View style={{ zIndex: 30, height: 0 }}>
      <View accessibilityRole="menu" accessibilityLabel="Pick a time" style={{ position: "absolute", top: space[1], right: space[4], width: 280, padding: space[1], borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.popover, ...colors.popoverShadow }}>
        {body}
      </View>
    </View>
  );
}
