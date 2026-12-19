// The inbox's filter row (issue #138): under the tabs, an Unread toggle and the switcher, then (for a
// filter not saved as a preset) one removable chip per filter and Clear. The switcher is the Filter
// button: an icon ("Filter" beside it on wide layouts) with no filter, the number of filters on for an
// unsaved one, the preset's name ("Mentions", "Mentions • edited") for a preset, whose chips it stands
// for. It opens the presets and then the filters: a menu under it on wide layouts (a filter opens its
// values), a sheet with everything on a phone, where the row scrolls sideways. Each preset and value
// shows how many rows it would leave. Models: client/inbox-filter.ts, shared/inbox-presets.ts.
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useStoredState } from "./use-stored";
import { memo, useDeferredValue, useRef, useState, type ReactNode } from "react";
import { Platform, Pressable, ScrollView, Text, TextInput, View, type NativeSyntheticEvent, type TextInputKeyPressEventData } from "react-native";
import type { InboxPreset } from "../shared/contracts";
import { cyclePreset, deletePreset, EMPTY_FILTERS, movePreset, presetState, renamePreset, restorePreset, savePreset, updatePreset, type PresetState } from "../shared/inbox-presets";
import { Avatar } from "./avatar";
import { HostTag } from "./host-tag";
import { parseSourceKey } from "./source-key";
import { Modal } from "./modal";
import {
  activeDimensions,
  appliesOn,
  chipLabels,
  DIMENSIONS,
  valuesOf,
  chipText,
  clearDimension,
  DIMENSION_LABELS,
  filterCount,
  isNegated,
  matches,
  meBySource,
  negatable,
  pickValue,
  searchOptions,
  setNegated,
  offeredDimensions,
  options,
  shownFilters,
  toggleValue,
  type Dimension,
  type FilterOption,
  type FilterRow,
  type InboxFilters,
  type OptionContext,
  type Tab,
} from "./inbox-filter";
import type { InboxFilterState } from "./inbox-filter-prefs";
import type { Presets } from "./inbox-preset-data";
import { KeyHint, useShortcut, useShortcutScope } from "./shortcut-runtime";
import { Fade, useArrivals, useLeaving, useWebHover } from "./motion-views";
import { paletteOf } from "./palette";
import { avatarSize, font, heights, iconSize, radii, space, weight } from "./tokens";

// The menu's page on wide layouts ("root": presets and the list of filters; a filter: its values).
// A phone's sheet shows everything at once and only cares whether it is open.
export type FilterPage = Dimension | "root" | null;

// The search field's container draws the border; the browser's own focus outline would draw a second.
const NO_OUTLINE = (Platform.OS === "web" ? { outlineStyle: "none", outlineWidth: 0 } : {}) as object;

interface FilterBarProps {
  theme: PluginTheme;
  compact: boolean;
  tab: Tab;
  prefs: InboxFilterState;
  // The filter as it applies to the shown sources.
  filters: InboxFilters;
  presets: Presets;
  // The tab's rows before the filters, for the counts.
  rows: readonly FilterRow[];
  context: OptionContext;
  page: FilterPage;
  setPage(page: FilterPage): void;
  // Kept at the line's end, outside the chips' scroll (SWE-1677: the Updates tab's Mark N read).
  trailing?: ReactNode;
}

// The bar's height on wide layouts: a 24-high chip with 6 above and below.
export const FILTER_BAR_HEIGHT = heights.chip + space[3];

export function InboxFilterBar({ theme, compact, tab, prefs, filters, presets, rows, context, page, setPage, trailing }: FilterBarProps) {
  const colors = paletteOf(theme);
  const hover = useWebHover();
  const offered = offeredDimensions(context.sources.length);
  // Read state has its own toggle in the row, so no chip.
  const active = activeDimensions(filters).filter((dimension) => dimension !== "read" && offered.includes(dimension));
  const state = switcherState(prefs, filters, presets.merged);
  const scope = useShortcutScope("inbox", !compact);
  useShortcut("inbox.filter", () => setPage(page ? null : "root"), { scope, enabled: !compact });
  // Snoozed tickets have no read state (issue #151): there the switch is off and can't be changed, so it
  // never quietly filters the Inbox tab.
  const unreadUsable = appliesOn(tab, "read");
  const unreadOn = unreadUsable && prefs.filters.unread;
  useShortcut("inbox.unread-only", () => (unreadUsable ? prefs.set((current) => ({ ...current, unread: !current.unread })) : false), { scope, enabled: !compact });
  const cycle = (by: -1 | 1) => {
    if (presets.list.length === 0) return false;
    const next = cyclePreset(presets.list, state.kind === "preset" ? state.preset.id : null, by);
    prefs.choose(next?.id ?? null, next?.filters ?? EMPTY_FILTERS);
  };
  useShortcut("inbox.preset-next", () => cycle(1), { scope, enabled: !compact });
  useShortcut("inbox.preset-previous", () => cycle(-1), { scope, enabled: !compact });

  // Chips only for a filter not saved as a preset; a preset's name stands for its filters.
  const chips = state.kind === "unsaved" ? active.map((dimension) => ({ dimension, text: chipText(dimension, chipLabels(filters, dimension, options(rows, filters, dimension, tab, context)), isNegated(filters, dimension)) })) : [];
  // Chips fade in as a filter is picked and out as it is removed (not on the first draw).
  const leaving = useLeaving("inbox-filter-chips", chips, (chip) => chip.dimension);
  // Values kept but not applied now (a person of a hidden host, a label no shown host has): struck
  // through, never deleted unless removed here (issue #138).
  const ignored = activeDimensions(prefs.filters)
    .filter((dimension) => dimension !== "read")
    .flatMap((dimension) => {
      const kept = valuesOf(filters, dimension);
      const values = valuesOf(prefs.filters, dimension).filter((value) => !kept.includes(value));
      return values.length ? [{ dimension, values, text: chipText(dimension, chipLabels({ ...prefs.filters, ...listOf(dimension, values) }, dimension, []), isNegated(prefs.filters, dimension)) }] : [];
    });
  const arrived = useArrivals(chips.map((chip) => chip.dimension), true, "inbox-filter-chips");

  const pill = (selected: boolean) => ({
    flexDirection: "row" as const,
    alignItems: "center" as const,
    gap: space[1],
    height: compact ? heights.button : heights.chip,
    paddingHorizontal: space[2],
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: selected ? colors.selectedBorder : colors.border,
    backgroundColor: selected ? colors.selected : colors.surface,
    ...hover,
  });
  const tap = compact ? { height: heights.tap, justifyContent: "center" as const } : null;
  const switcherLabel = state.kind === "preset" ? `${state.preset.name}${state.edited ? " • edited" : ""}` : state.kind === "unsaved" ? `${filterCount(filters)} ${filterCount(filters) === 1 ? "filter" : "filters"}` : "Filter";

  const items = (
    <>
      <Pressable
        accessibilityRole="switch"
        accessibilityLabel="Unread only"
        accessibilityHint={unreadUsable ? undefined : "Snoozed tickets have no read state"}
        accessibilityState={{ checked: unreadOn, disabled: !unreadUsable }}
        disabled={!unreadUsable}
        onPress={() => prefs.set((current) => ({ ...current, unread: !current.unread }))}
        style={[tap ?? {}, { opacity: unreadUsable ? 1 : 0.5 }]}
      >
        <View style={pill(unreadOn)}>
          <View style={{ width: 6, height: 6, borderRadius: radii.xs, backgroundColor: unreadOn ? colors.unread : colors.textFaint }} />
          <Text style={{ color: unreadOn ? colors.text : colors.textMuted, ...font.label, fontWeight: weight.medium }}>Unread</Text>
        </View>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Inbox filter: ${state.kind === "all" ? "none" : switcherLabel}`}
        accessibilityState={{ expanded: page !== null }}
        onPress={() => setPage(page ? null : "root")}
        onLongPress={() => setPage("root")}
        style={tap}
      >
        <View style={[pill(page !== null || state.kind !== "all"), { maxWidth: compact ? 168 : 220 }]}>
          <Icon name="ListFilter" size={iconSize.sm} color={state.kind === "all" ? colors.textMuted : colors.text} />
          {state.kind === "unsaved" ? (
            <View style={{ minWidth: 16, height: 16, paddingHorizontal: space[1], borderRadius: radii.full, alignItems: "center", justifyContent: "center", backgroundColor: colors.badge }}>
              <Text style={{ color: colors.badgeText, ...font.micro, fontWeight: weight.semibold }}>{filterCount(filters)}</Text>
            </View>
          ) : null}
          {state.kind === "preset" ? (
            <Text numberOfLines={1} style={{ flexShrink: 1, color: colors.text, ...font.label, fontWeight: weight.medium }}>
              {state.preset.name}
              {state.edited ? <Text style={{ color: colors.textMuted, fontWeight: weight.regular }}> • edited</Text> : null}
            </Text>
          ) : !compact && state.kind === "all" ? (
            <Text style={{ color: colors.textMuted, ...font.label, fontWeight: weight.medium }}>Filter</Text>
          ) : null}
          {state.kind === "preset" ? <Icon name="ChevronDown" size={iconSize.xs} color={colors.textMuted} /> : null}
          {!compact ? <KeyHint action="inbox.filter" /> : null}
        </View>
      </Pressable>
      {leaving.rows.map(({ item, leaving: going }) => {
        const usable = appliesOn(tab, item.dimension);
        return (
          <Fade key={item.dimension} show={!going} appear={arrived.has(item.dimension)} onGone={() => leaving.gone(item.dimension)} pointerEvents={going ? "none" : "auto"}>
            <View style={[tap ?? {}, { opacity: usable ? 1 : 0.5 }]}>
              <View style={{ flexDirection: "row", alignItems: "center", height: compact ? heights.button : heights.chip, borderRadius: radii.md, borderWidth: 1, borderColor: colors.chipBorder, backgroundColor: colors.chip }}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Change filter ${item.text}`}
                  accessibilityHint={usable ? undefined : "Not used on this tab"}
                  onPress={() => setPage(item.dimension)}
                  hitSlop={compact ? { top: 8, bottom: 8 } : undefined}
                  style={{ paddingLeft: space[2], paddingRight: space[1], height: "100%", justifyContent: "center" }}
                >
                  <Text numberOfLines={1} style={{ maxWidth: 180, color: colors.text, ...font.label }}>
                    {item.text}
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Remove filter ${DIMENSION_LABELS[item.dimension]}`}
                  onPress={() => prefs.set((current) => clearDimension(current, item.dimension))}
                  hitSlop={compact ? { top: 8, bottom: 8, right: 6 } : 4}
                  style={{ paddingRight: space[1.5], paddingLeft: space[0.5], height: "100%", justifyContent: "center" }}
                >
                  <Icon name="X" size={iconSize.xs} color={colors.textMuted} />
                </Pressable>
              </View>
            </View>
          </Fade>
        );
      })}
      {ignored.map((item) => (
        <View key={`ignored-${item.dimension}`} style={tap ?? undefined}>
          <View style={{ flexDirection: "row", alignItems: "center", height: compact ? heights.button : heights.chip, borderRadius: radii.md, borderWidth: 1, borderStyle: "dashed", borderColor: colors.border }}>
            <Text accessibilityLabel={`Not applied here: ${item.text}`} numberOfLines={1} style={{ maxWidth: 180, paddingLeft: space[2], paddingRight: space[1], color: colors.textFaint, textDecorationLine: "line-through", ...font.label }}>
              {item.text}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Remove ${item.text}`}
              onPress={() => prefs.set((current) => item.values.reduce((next, value) => (valuesOf(next, item.dimension).includes(value) ? toggleValue(next, item.dimension, value) : next), current))}
              hitSlop={compact ? { top: 8, bottom: 8, right: 6 } : 4}
              style={{ paddingRight: space[1.5], paddingLeft: space[0.5], height: "100%", justifyContent: "center" }}
            >
              <Icon name="X" size={iconSize.xs} color={colors.textFaint} />
            </Pressable>
          </View>
        </View>
      ))}
      {state.kind === "unsaved" || (state.kind === "all" && ignored.length) ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Clear filters" onPress={() => prefs.choose(null, EMPTY_FILTERS)} hitSlop={compact ? { top: 8, bottom: 8 } : 4} style={[tap ?? {}, { paddingHorizontal: space[1.5] }]}>
          <Text style={{ color: colors.link, ...font.label, fontWeight: weight.medium }}>Clear</Text>
        </Pressable>
      ) : null}
    </>
  );

  const menu = <FilterMenu theme={theme} compact={compact} tab={tab} prefs={prefs} filters={filters} presets={presets} state={state} rows={rows} context={context} offered={offered} page={page ?? "root"} setPage={setPage} />;

  if (compact) {
    return (
      <View style={{ flexDirection: "row", alignItems: "center", borderBottomWidth: 1, borderBottomColor: colors.divider }}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={{ flex: 1 }} contentContainerStyle={{ flexDirection: "row", alignItems: "center", gap: space[1.5], paddingHorizontal: space[2] }}>
          {items}
        </ScrollView>
        {trailing}
        <Modal title="Filter" open={page !== null} onOpenChange={(open) => !open && setPage(null)}>
          <Modal.Content>{menu}</Modal.Content>
        </Modal>
      </View>
    );
  }
  return (
    <View style={{ zIndex: 20, borderBottomWidth: 1, borderBottomColor: colors.divider }}>
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flex: 1 }} contentContainerStyle={{ flexDirection: "row", alignItems: "center", gap: space[1.5], height: FILTER_BAR_HEIGHT, paddingHorizontal: space[3] }}>
          {items}
        </ScrollView>
        {trailing}
      </View>
      {page !== null ? (
        <View
          accessibilityRole="menu"
          accessibilityLabel="Inbox filters"
          style={{
            position: "absolute",
            top: FILTER_BAR_HEIGHT,
            left: space[3],
            width: 300,
            maxHeight: 520,
            borderRadius: radii.lg,
            borderWidth: 1,
            borderColor: colors.border,
            backgroundColor: colors.popover,
            ...colors.popoverShadow,
          }}
        >
          {menu}
        </View>
      ) : null}
    </View>
  );
}

// "All" when nothing applies here (values of hosts not shown don't count), else unsaved or a preset.
function switcherState(prefs: InboxFilterState, shown: InboxFilters, presets: readonly InboxPreset[]): PresetState {
  const state = presetState(prefs.presetId, prefs.filters, presets);
  if (state.kind === "unsaved" && filterCount(shown) === 0) return { kind: "all" };
  return state;
}

interface MenuProps {
  theme: PluginTheme;
  compact: boolean;
  tab: Tab;
  prefs: InboxFilterState;
  filters: InboxFilters;
  presets: Presets;
  state: PresetState;
  rows: readonly FilterRow[];
  context: OptionContext;
  offered: Dimension[];
  page: Dimension | "root";
  setPage(page: FilterPage): void;
}

type Naming = { mode: "new" } | { mode: "rename"; preset: InboxPreset } | null;

// Presets first (All, then the saved ones, with what to do about an edited one and Save current as…),
// then the filters: on wide layouts each opens its values (Back returns); a phone lists every filter's
// values one after another.
function FilterMenu({ theme, compact, tab, prefs, filters, presets, state, rows, context, offered, page, setPage }: MenuProps) {
  const colors = paletteOf(theme);
  const hover = useWebHover();
  // A name being typed outlives a rotation that redraws the menu (use-stored.ts, issue #187).
  const [naming, setNaming] = useStoredState<Naming>("inbox-filter:naming", null, { afterFlip: true });
  const [name, setName] = useStoredState("inbox-filter:name", "", { afterFlip: true });
  const [managing, setManaging] = useState<string | null>(null);
  const [removed, setRemoved] = useState<InboxPreset | null>(null);
  const [query, setQuery] = useState("");
  const [highlight, setHighlight] = useState(0);
  // Phone: filters whose every value is shown (the rest show the first six).
  const [expanded, setExpanded] = useState<Dimension[]>([]);
  const now = () => new Date().toISOString();
  const inset = compact ? space[1] : space[2.5];
  const rowStyle = (pressed: boolean) => ({
    flexDirection: "row" as const,
    alignItems: "center" as const,
    gap: space[2],
    minHeight: compact ? heights.tap : heights.row,
    paddingHorizontal: inset,
    backgroundColor: pressed ? colors.pressed : "transparent",
    ...hover,
  });
  const heading = (text: string) => (
    <Text accessibilityRole="header" style={{ paddingHorizontal: inset, paddingTop: space[1], color: colors.textMuted, ...font.caption, fontWeight: weight.semibold }}>
      {text}
    </Text>
  );
  const action = (label: string, onPress: () => void, accessibilityLabel = label, danger = false) => (
    <Pressable key={accessibilityLabel} accessibilityRole="menuitem" accessibilityLabel={accessibilityLabel} onPress={onPress} style={({ pressed }) => rowStyle(pressed)}>
      <Text numberOfLines={1} style={{ flex: 1, color: danger ? colors.danger : colors.link, ...font.label }}>
        {label}
      </Text>
    </Pressable>
  );

  const counts = (preset: InboxFilters) => {
    const shown = shownFilters(preset, context, rows);
    const me = meBySource(context.catalogs);
    const hits = rows.filter((row) => matches(row, shown, tab, null, Date.now(), me));
    return { count: hits.length, unread: hits.filter((row) => (row as FilterRow).unread).length };
  };
  const countText = ({ count, unread }: { count: number; unread: number }) => (
    <Text style={{ color: colors.textMuted, ...font.caption, fontVariant: ["tabular-nums"] }}>
      {count}
      {unread ? <Text style={{ color: colors.unread }}>{` · ${unread} unread`}</Text> : null}
    </Text>
  );
  const check = (on: boolean) => <View style={{ width: iconSize.sm }}>{on ? <Icon name="Check" size={iconSize.sm} color={colors.checkMark} /> : null}</View>;

  function submitName() {
    const text = name.trim();
    if (!text) return;
    if (naming?.mode === "rename") presets.write([renamePreset(naming.preset, text, now())]);
    else {
      const preset = savePreset(presets.merged, text, prefs.filters, now());
      presets.write([preset]);
      prefs.choose(preset.id, preset.filters);
    }
    setNaming(null);
    setName("");
  }

  const presetSection = (
    <View>
      {heading("Saved filters")}
      <Pressable accessibilityRole="radio" accessibilityLabel="Saved filter: All" accessibilityState={{ checked: state.kind === "all" }} onPress={() => prefs.choose(null, EMPTY_FILTERS)} style={({ pressed }) => rowStyle(pressed)}>
        {check(state.kind === "all")}
        <Text style={{ flex: 1, color: colors.text, ...font.label }}>All</Text>
        {countText(counts(EMPTY_FILTERS))}
      </Pressable>
      {presets.list.map((preset) => {
        const on = state.kind === "preset" && state.preset.id === preset.id;
        return (
          <View key={preset.id}>
            <View style={{ flexDirection: "row", alignItems: "center" }}>
              <Pressable
                accessibilityRole="radio"
                accessibilityLabel={`Saved filter: ${preset.name}`}
                accessibilityState={{ checked: on }}
                onPress={() => prefs.choose(preset.id, preset.filters)}
                style={({ pressed }) => [rowStyle(pressed), { flex: 1, paddingRight: space[1] }]}
              >
                {check(on)}
                <Text numberOfLines={1} style={{ flex: 1, color: colors.text, ...font.label, fontWeight: on ? weight.medium : weight.regular }}>
                  {preset.name}
                </Text>
                {countText(counts(preset.filters))}
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Manage saved filter ${preset.name}`}
                accessibilityState={{ expanded: managing === preset.id }}
                onPress={() => setManaging(managing === preset.id ? null : preset.id)}
                hitSlop={4}
                style={{ width: compact ? heights.tap : heights.row, height: compact ? heights.tap : heights.row, alignItems: "center", justifyContent: "center" }}
              >
                <Icon name="Ellipsis" size={iconSize.sm} color={colors.textMuted} />
              </Pressable>
            </View>
            {managing === preset.id ? (
              <View style={{ flexDirection: "row", flexWrap: "wrap", paddingLeft: inset + iconSize.sm + space[2], gap: space[1] }}>
                {[
                  { label: "Rename", run: () => (setNaming({ mode: "rename", preset }), setName(preset.name)) },
                  { label: "Move up", run: () => presets.write(movePreset(presets.merged, preset.id, -1, now())) },
                  { label: "Move down", run: () => presets.write(movePreset(presets.merged, preset.id, 1, now())) },
                  {
                    label: "Delete",
                    run: () => {
                      presets.write([deletePreset(preset, now())]);
                      setRemoved(preset);
                      setManaging(null);
                    },
                  },
                ].map((item) => (
                  <Pressable key={item.label} accessibilityRole="button" accessibilityLabel={`${item.label} ${preset.name}`} onPress={item.run} style={{ minHeight: compact ? heights.tap : heights.button, justifyContent: "center", paddingHorizontal: space[1.5] }}>
                    <Text style={{ color: item.label === "Delete" ? colors.danger : colors.link, ...font.label }}>{item.label}</Text>
                  </Pressable>
                ))}
              </View>
            ) : null}
          </View>
        );
      })}
      {removed ? (
        <View accessibilityLiveRegion="polite" style={[rowStyle(false), { justifyContent: "space-between" }]}>
          <Text numberOfLines={1} style={{ flex: 1, color: colors.textMuted, ...font.label }}>
            Deleted “{removed.name}”.
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Undo delete ${removed.name}`}
            onPress={() => {
              presets.write([restorePreset(removed, now())]);
              setRemoved(null);
            }}
            style={{ minHeight: compact ? heights.tap : heights.button, justifyContent: "center", paddingHorizontal: space[2] }}
          >
            <Text style={{ color: colors.link, ...font.label, fontWeight: weight.semibold }}>Undo</Text>
          </Pressable>
        </View>
      ) : null}
      {state.kind === "preset" && state.edited ? (
        <>
          {action(`Update “${state.preset.name}”`, () => presets.write([updatePreset(state.preset, prefs.filters, now())]), `Update ${state.preset.name}`)}
          {action("Save as new…", () => (setNaming({ mode: "new" }), setName("")), "Save as new filter")}
          {action("Revert", () => prefs.choose(state.preset.id, state.preset.filters), `Revert ${state.preset.name}`)}
        </>
      ) : null}
      {state.kind === "unsaved" && presets.available ? action("Save current as…", () => (setNaming({ mode: "new" }), setName("")), "Save current filter") : null}
      {naming ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: space[1.5], paddingHorizontal: inset, paddingVertical: space[1] }}>
          <TextInput
            accessibilityLabel={naming.mode === "rename" ? "New name" : "Name for this filter"}
            autoFocus
            value={name}
            onChangeText={setName}
            onSubmitEditing={submitName}
            placeholder={naming.mode === "rename" ? "New name" : "Name"}
            placeholderTextColor={colors.textFaint}
            maxLength={60}
            returnKeyType="done"
            style={{ flex: 1, minHeight: compact ? heights.tap : heights.button, paddingHorizontal: space[2], borderRadius: radii.md, borderWidth: 1, borderColor: colors.inputBorder, backgroundColor: colors.input, color: colors.text, ...(compact ? font.inputCompact : font.label) }}
          />
          <Pressable accessibilityRole="button" accessibilityLabel="Save the name" onPress={submitName} style={{ minHeight: compact ? heights.tap : heights.button, justifyContent: "center", paddingHorizontal: space[2.5], borderRadius: radii.md, backgroundColor: name.trim() ? colors.primary : colors.primaryDisabled }}>
            <Text style={{ color: name.trim() ? colors.primaryText : colors.primaryDisabledText, ...font.label, fontWeight: weight.medium }}>Save</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );

  const toggle = (dimension: Dimension, option: FilterOption) => prefs.set((current) => pickValue(current, dimension, option));
  const groups = () => offered.map((dimension) => ({ dimension, options: options(rows, filters, dimension, tab, context) }));
  const hits = query.trim() ? searchOptions(groups(), query) : [];
  const pickHit = (index: number) => {
    const hit = hits[index];
    if (hit) toggle(hit.dimension, hit.option);
  };
  const onSearchKey = (event: NativeSyntheticEvent<TextInputKeyPressEventData>) => {
    const key = event.nativeEvent.key;
    if (key === "ArrowDown" || key === "ArrowUp") {
      (event as unknown as { preventDefault?(): void }).preventDefault?.();
      setHighlight((at) => Math.max(0, Math.min(hits.length - 1, at + (key === "ArrowDown" ? 1 : -1))));
    } else if (key === "Escape") {
      // Esc clears what was typed, then closes the menu.
      if (query) setQuery("");
      else setPage(null);
    }
  };
  // Type-ahead over every filter's values at once (labels by name, people and agents, statuses, ...).
  const search = (
    <View style={{ paddingHorizontal: inset, paddingVertical: space[1] }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space[1.5], minHeight: compact ? heights.tap : heights.button, paddingHorizontal: space[2], borderRadius: radii.md, borderWidth: 1, borderColor: colors.inputBorder, backgroundColor: colors.input }}>
        <Icon name="Search" size={iconSize.sm} color={colors.textMuted} />
        <TextInput
          accessibilityLabel="Search filters"
          // On a phone the keyboard would cover the presets, so it waits for a tap.
          autoFocus={!compact}
          value={query}
          onChangeText={(text) => {
            setQuery(text);
            setHighlight(0);
          }}
          onKeyPress={onSearchKey}
          onSubmitEditing={() => pickHit(highlight)}
          blurOnSubmit={false}
          placeholder="Filter…"
          placeholderTextColor={colors.textFaint}
          returnKeyType="done"
          style={{ flex: 1, color: colors.text, paddingVertical: 0, ...(compact ? font.inputCompact : font.label), ...NO_OUTLINE }}
        />
        {query ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Clear search" onPress={() => setQuery("")} hitSlop={8}>
            <Icon name="X" size={iconSize.xs} color={colors.textMuted} />
          </Pressable>
        ) : null}
      </View>
    </View>
  );
  const results = (
    <View>
      {hits.length === 0 ? <Text style={{ paddingHorizontal: inset, paddingVertical: space[2], color: colors.textMuted, ...font.label }}>No results</Text> : null}
      {hits.map((hit, index) => (
        <OptionRow key={`${hit.dimension}:${hit.option.value}`} theme={theme} compact={compact} hostLabel={context.hostLabel} dimension={hit.dimension} option={hit.option} group highlighted={!compact && index === highlight} rowStyle={rowStyle} onPress={() => toggle(hit.dimension, hit.option)} />
      ))}
    </View>
  );

  // "is" / "is not" for a list filter with something picked, as in Multica.
  const operator = (dimension: Dimension, shown = filters) => {
    if (!negatable(dimension) || valuesOf(shown, dimension).length === 0) return null;
    const negated = isNegated(shown, dimension);
    return (
      <View style={{ flexDirection: "row", alignItems: "center", gap: space[1], paddingHorizontal: inset, paddingVertical: space[1] }}>
        <Text style={{ color: colors.textMuted, ...font.caption }}>Match</Text>
        {[false, true].map((not) => (
          <Pressable
            key={String(not)}
            accessibilityRole="radio"
            accessibilityLabel={`${DIMENSION_LABELS[dimension]} ${not ? "is not" : "is"}`}
            accessibilityState={{ checked: negated === not }}
            onPress={() => prefs.set((current) => setNegated(current, dimension, not))}
            style={{ minHeight: compact ? heights.tap : heights.chip, justifyContent: "center" }}
          >
            <View style={{ paddingHorizontal: space[2], height: heights.chip, justifyContent: "center", borderRadius: radii.md, borderWidth: 1, borderColor: negated === not ? colors.selectedBorder : colors.border, backgroundColor: negated === not ? colors.selected : "transparent" }}>
              <Text style={{ color: colors.text, ...font.caption }}>{not ? "is not" : "is"}</Text>
            </View>
          </Pressable>
        ))}
      </View>
    );
  };

  const valueRows = (dimension: Dimension, limit = Infinity, from: Lagging = { filters, rows }) => {
    const list = options(from.rows, from.filters, dimension, tab, context);
    if (list.length === 0) return <Text style={{ paddingHorizontal: inset, paddingVertical: space[2], color: colors.textMuted, ...font.label }}>Nothing to pick yet</Text>;
    const open = expanded.includes(dimension);
    const shown = open ? list : list.slice(0, limit);
    return (
      <>
        {shown.map((option) => (
          <OptionRow key={option.value} theme={theme} compact={compact} hostLabel={context.hostLabel} dimension={dimension} option={option} rowStyle={rowStyle} onPress={() => toggle(dimension, option)} />
        ))}
        {shown.length < list.length ? action(`Show all ${list.length}`, () => setExpanded([...expanded, dimension]), `Show all ${DIMENSION_LABELS[dimension]}`) : null}
      </>
    );
  };
  const usableNote = (dimension: Dimension) =>
    appliesOn(tab, dimension) ? null : <Text style={{ paddingHorizontal: inset, color: colors.textFaint, ...font.caption }}>Not used on the {tab === "snoozed" ? "Snoozed" : "Archived"} tab</Text>;
  const divider = <View style={{ height: 1, marginVertical: space[1], backgroundColor: colors.divider }} />;
  // A phone's sheet lists every filter's values with their counts, a few hundred elements, which a
  // tap on a preset or value changes all at once. They follow a step behind (a deferred render React
  // can interrupt), so the list behind and the presets update first, in one short task.
  const stableFilters = useSameValue(filters);
  const laggingFilters = useDeferredValue(stableFilters);
  const laggingRows = useDeferredValue(rows);
  const section = (dimension: Dimension, lagging: Lagging) => (
    <View key={dimension} style={{ gap: space[0.5] }}>
      {heading(DIMENSION_LABELS[dimension])}
      {usableNote(dimension)}
      {operator(dimension, lagging.filters)}
      {valueRows(dimension, 6, lagging)}
    </View>
  );
  const latest = useRef(section);
  latest.current = section;
  const [phoneValues] = useState(() => (dimension: Dimension, lagging: Lagging) => latest.current(dimension, lagging));

  if (compact) {
    return (
      <View style={{ gap: space[3] }}>
        {search}
        {query.trim() ? (
          results
        ) : (
          <>
            {presetSection}
            <PhoneValues theme={theme} tab={tab} filters={laggingFilters} rows={laggingRows} context={context} offered={offered} expanded={expanded} render={phoneValues} />
          </>
        )}
        <View style={{ flexDirection: "row", gap: space[2], justifyContent: "flex-end" }}>
          <Pressable accessibilityRole="button" accessibilityLabel="Clear filters in the sheet" onPress={() => prefs.choose(null, EMPTY_FILTERS)} style={{ minHeight: heights.tap, paddingHorizontal: space[3], justifyContent: "center" }}>
            <Text style={{ color: colors.link, ...font.label, fontWeight: weight.medium }}>Clear filters</Text>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="Done filtering" onPress={() => setPage(null)} style={{ minHeight: heights.tap, paddingHorizontal: space[4], justifyContent: "center", borderRadius: radii.md, backgroundColor: colors.primary }}>
            <Text style={{ color: colors.primaryText, ...font.label, fontWeight: weight.medium }}>Done</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  if (page === "root") {
    return (
      <View style={{ maxHeight: 518 }}>
        {search}
        <ScrollView style={{ flexGrow: 0 }} contentContainerStyle={{ paddingBottom: space[1] }} keyboardShouldPersistTaps="handled">
          {query.trim() ? (
            results
          ) : (
            <>
              {presetSection}
              {divider}
              {heading("Filter by")}
              {offered.map((dimension) => {
                const picked = chipLabels(filters, dimension, options(rows, filters, dimension, tab, context));
                const icon = DIMENSIONS.find((item) => item.value === dimension)!.icon;
                return (
                  <Pressable key={dimension} accessibilityRole="menuitem" accessibilityLabel={`Filter by ${DIMENSION_LABELS[dimension]}`} onPress={() => setPage(dimension)} style={({ pressed }) => rowStyle(pressed)}>
                    <Icon name={icon} size={iconSize.sm} color={colors.textMuted} />
                    <Text style={{ color: appliesOn(tab, dimension) ? colors.text : colors.textFaint, ...font.label }}>{DIMENSION_LABELS[dimension]}</Text>
                    <Text numberOfLines={1} style={{ flex: 1, textAlign: "right", color: colors.textMuted, ...font.caption }}>
                      {isNegated(filters, dimension) && picked.length ? "not " : ""}
                      {picked.join(", ")}
                    </Text>
                    <Icon name="ChevronRight" size={iconSize.sm} color={colors.textMuted} />
                  </Pressable>
                );
              })}
            </>
          )}
          {divider}
          <Pressable accessibilityRole="menuitem" accessibilityLabel="Close filters" onPress={() => setPage(null)} style={({ pressed }) => rowStyle(pressed)}>
            <Text style={{ color: colors.textMuted, ...font.label }}>Done</Text>
          </Pressable>
        </ScrollView>
      </View>
    );
  }
  return (
    <View style={{ paddingVertical: space[1], maxHeight: 518 }}>
      <Pressable accessibilityRole="menuitem" accessibilityLabel="Back to filters" onPress={() => setPage("root")} style={({ pressed }) => rowStyle(pressed)}>
        <Icon name="ChevronLeft" size={iconSize.sm} color={colors.textMuted} />
        <Text style={{ flex: 1, color: colors.text, ...font.label, fontWeight: weight.semibold }}>{DIMENSION_LABELS[page]}</Text>
      </Pressable>
      {usableNote(page)}
      {operator(page)}
      <ScrollView style={{ flexGrow: 0 }}>{valueRows(page)}</ScrollView>
    </View>
  );
}

interface Lagging {
  filters: InboxFilters;
  rows: readonly FilterRow[];
}

// The phone sheet's filter sections, drawn from the deferred filters and rows: the render with the
// new ones skips them (same props), React then draws them in a render it may interrupt.
const PhoneValues = memo(
  function PhoneValues({ filters, rows, offered, render }: { theme: PluginTheme; tab: Tab; filters: InboxFilters; rows: readonly FilterRow[]; context: OptionContext; offered: Dimension[]; expanded: Dimension[]; render(dimension: Dimension, lagging: Lagging): ReactNode }) {
    return <>{offered.map((dimension) => render(dimension, { filters, rows }))}</>;
  },
  (a, b) =>
    a.theme === b.theme &&
    a.tab === b.tab &&
    a.filters === b.filters &&
    a.rows === b.rows &&
    a.expanded === b.expanded &&
    a.render === b.render &&
    a.offered.join() === b.offered.join() &&
    a.context.sources.join() === b.context.sources.join() &&
    a.context.catalogs === b.context.catalogs,
);

// The same object while its value stays the same (filters are worked out afresh on every render).
function useSameValue<T>(value: T): T {
  const kept = useRef<{ key: string; value: T } | null>(null);
  const key = JSON.stringify(value);
  if (kept.current?.key !== key) kept.current = { key, value };
  return kept.current.value;
}

// One value: its check box, icon (a label's colour, a person's or agent's avatar), name, host when
// several are shown, and count; values with nothing in the tab are dimmed. In search results the
// filter's name comes first.
function OptionRow({ theme, compact, dimension, option, hostLabel, group = false, highlighted = false, rowStyle, onPress }: { theme: PluginTheme; compact: boolean; dimension: Dimension; option: FilterOption; hostLabel(key: string): string; group?: boolean; highlighted?: boolean; rowStyle(pressed: boolean): object; onPress(): void }) {
  const colors = paletteOf(theme);
  const idle = option.count === 0 && !option.selected;
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={`${DIMENSION_LABELS[dimension]}: ${option.label}${option.sources ? ` (${option.sources.map(hostLabel).join(", ")})` : ""}`}
      accessibilityState={{ checked: option.selected }}
      accessibilityValue={{ text: `${option.count} ${option.count === 1 ? "notification" : "notifications"}` }}
      onPress={onPress}
      style={({ pressed }) => [rowStyle(pressed), highlighted ? { backgroundColor: colors.hover } : null]}
    >
      <View style={{ width: iconSize.md, height: iconSize.md, borderRadius: radii.sm, borderWidth: 1, borderColor: option.selected ? colors.primary : colors.border, backgroundColor: option.selected ? colors.primary : "transparent", alignItems: "center", justifyContent: "center" }}>
        {option.selected ? <Icon name="Check" size={iconSize.xs} color={colors.primaryText} /> : null}
      </View>
      {group ? (
        <Text numberOfLines={1} style={{ color: colors.textMuted, ...font.caption, minWidth: compact ? 64 : 72 }}>
          {DIMENSION_LABELS[dimension]}
        </Text>
      ) : null}
      {option.color ? <View style={{ width: 8, height: 8, borderRadius: radii.full, backgroundColor: option.color }} /> : null}
      {option.actor ? <Avatar theme={theme} name={option.actor.name} emoji={option.actor.emoji} agent={option.actor.kind === "agent" && !option.actor.emoji} size={avatarSize.xs} dim={idle} /> : null}
      <Text numberOfLines={1} style={{ flex: 1, color: idle ? colors.textMuted : colors.text, ...font.label }}>
        {option.label}
      </Text>
      {/* On only some of the shown hosts: theirs, in their colours, as rows show them. */}
      {option.sources?.map((source) => <HostTag key={source} theme={theme} label={hostLabel(source)} hostId={parseSourceKey(source).hostId} />)}
      <Text style={{ color: idle ? colors.textFaint : colors.textMuted, ...font.caption, fontVariant: ["tabular-nums"] }}>{option.count}</Text>
    </Pressable>
  );
}

// One filter's list holding these values, for its chip's labels.
function listOf(dimension: Dimension, values: string[]): Partial<InboxFilters> {
  const field = ({ type: "types", from: "from", status: "statuses", priority: "priorities", project: "projects", assignee: "assignees", label: "labels", dueDate: "dueDates", host: "hosts" } as const)[dimension as "type"];
  if (field) return { [field]: values };
  if (dimension === "received") return { received: (values[0] ?? null) as InboxFilters["received"] };
  if (dimension === "agent") return { agent: (values[0] ?? null) as InboxFilters["agent"] };
  return {};
}
