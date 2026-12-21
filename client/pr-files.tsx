// The Files tab: one virtualised list of file headers, hunks, lines and threads, so a 3,000-line
// diff scrolls on a phone. Tap a line to comment (shift-click or long-press then tap for a range).
import { countRender } from "./perf";
import type { PluginTheme } from "@getpaseo/plugin";
import { sourceKey, useRpc, useSource } from "./source";
import { FlatList, Icon, ScrollView as HostScrollView, useToast } from "@getpaseo/plugin/client/ui";
import { Modal } from "./modal";
import { memo, useCallback, useEffect, useMemo, useRef, useState, type Dispatch } from "react";
import { Pressable, ScrollView, Text, View, type FlatList as NativeFlatList, type GestureResponderEvent } from "react-native";
import { prFileLinesRpc, type PrPage, type ReviewThread } from "../shared/contracts";
import { expandAbove, isSelected, sideOf, type LineSelection, type PatchFile, type PatchLine, type Side } from "../shared/pr-diff";
import { updatePrPrefs, usePrPrefs } from "./pr-prefs";
import type { ReviewAction } from "./pr-review-state";
import { anchorIndex, anchorOf, buildRows, fileIndex, longestLine, setViewed, viewedKey, type Row, type RowAnchor } from "./pr-rows";
import { prDraftKey } from "./drafts";
import { useKeptOffset } from "./kept-scroll";
import { recallAnchor, rememberAnchor } from "./layout-flip";
import { useStoredState } from "./use-stored";
import { ThreadCard } from "./pr-thread";
import { Button, MONO, Pill, Tint } from "./pr-ui";
import { font, iconSize, mono, radii, space } from "./tokens";
import { paletteOf } from "./palette";
import { useFabInset } from "./chat-panel";

const CHAR_WIDTH = 7.3;
const GUTTER = 84;
const EXPAND_STEP = 20;

interface PrFilesProps {
  theme: PluginTheme;
  compact: boolean;
  page: PrPage;
  selection: LineSelection | null;
  dispatch: Dispatch<ReviewAction>;
  busyThreads: boolean;
  onResolve(thread: ReviewThread, resolved: boolean): void;
  onDeletePending(commentId: string): void;
  footer?: React.ReactNode;
  // Scrolls away above the first file (a phone's PR title).
  header?: React.ReactNode;
}

function shiftHeld(event: GestureResponderEvent): boolean {
  return Boolean((event.nativeEvent as unknown as { shiftKey?: boolean }).shiftKey);
}

const VIEWABILITY = { itemVisiblePercentThreshold: 50 };

const STATUS_LABEL: Record<PatchFile["status"], string | null> = { added: "added", deleted: "deleted", renamed: "renamed", modified: null };

export function PrFiles({ theme, compact, page, selection, dispatch, busyThreads, onResolve, onDeletePending, header }: PrFilesProps) {
  const colors = paletteOf(theme);
  const prefs = usePrPrefs();
  const getLines = useRpc(prFileLinesRpc);
  const toast = useToast();
  const listRef = useRef<NativeFlatList<Row>>(null);
  const fabInset = useFabInset();
  // Kept across a layout flip (issue #187): the files folded by hand, and the row at the list's top.
  const kept = prDraftKey(sourceKey(useSource()), page.pr.repo, page.pr.number);
  const [collapsedList, setCollapsedList] = useStoredState<string[]>(`${kept}:files-collapsed`, [], { afterFlip: true });
  const collapsedPaths = useMemo(() => new Set(collapsedList), [collapsedList]);
  const setCollapsed = useCallback((change: (current: Set<string>) => Set<string>) => setCollapsedList((current) => [...change(new Set(current))]), [kept]);
  const placeKey = `${kept}:files-place`;
  const [pendingPlace] = useState(() => recallAnchor<RowAnchor>(placeKey));
  const scrolledY = useRef(0);
  const topIndex = useRef<number | null>(null);
  // While a restore is on its way, the rows it passes aren't a place to remember.
  const restoring = useRef(pendingPlace !== null);
  // Files grown by "show hidden lines", for this head commit only.
  const [expanded, setExpanded] = useState<{ sha: string; files: Record<string, PatchFile> }>({ sha: page.pr.headSha, files: {} });
  // The phone's Files sheet stays open through a flip, and the file list (that sheet, or the wide
  // layout's side list) stays scrolled where it was (kept-scroll.tsx).
  const [fileListOpen, setFileListOpen] = useStoredState(`${kept}:files-list-open`, false, { afterFlip: true });
  const { input: fileListInput, ...fileListScroll } = useKeptOffset(`${kept}:files-list`);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const vKey = viewedKey(page.pr.repo, page.pr.number, page.pr.headSha);
  const viewed = useMemo(() => new Set(prefs.viewed[vKey] ?? []), [prefs.viewed, vKey]);
  const split = !compact && prefs.split;
  // Split view always wraps, like GitHub's: two sideways-scrolling halves would be unreadable.
  const wrap = split || (prefs.wrap ?? compact);
  const overrides = expanded.sha === page.pr.headSha ? expanded.files : {};
  const files = useMemo(() => page.files.map((f) => overrides[f.path] ?? f), [page.files, overrides]);
  const byPath = useMemo(() => new Map(files.map((f) => [f.path, f])), [files]);
  // A viewed file starts folded, like GitHub.
  const collapsed = useMemo(() => new Set([...collapsedPaths].filter((p) => !viewed.has(p)).concat([...viewed].filter((p) => !collapsedPaths.has(p)))), [collapsedPaths, viewed]);
  const rows = useMemo(() => buildRows(files, page.threads, { collapsed, viewed, split }), [files, page.threads, collapsed, viewed, split]);
  const index = useMemo(() => fileIndex(rows), [rows]);
  const contentWidth = wrap ? size.width : Math.max(size.width, GUTTER + longestLine(files) * CHAR_WIDTH + 24);

  const toggle = useCallback((path: string) => {
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }, []);

  const markViewed = useCallback(
    (path: string, value: boolean) => {
      updatePrPrefs((current) => ({ viewed: setViewed(current.viewed, vKey, path, value) }));
      setCollapsed((current) => {
        const next = new Set(current);
        next.delete(path);
        return next;
      });
    },
    [vKey],
  );

  const expand = useCallback(
    async (path: string, hunkIndex: number, gap: { start: number; end: number }) => {
      const start = Math.max(gap.start, gap.end - EXPAND_STEP + 1);
      try {
        const result = await getLines({ repo: page.pr.repo, sha: page.pr.headSha, path, start, end: gap.end });
        setExpanded((current) => {
          const base = current.sha === page.pr.headSha ? current.files : {};
          const file = base[path] ?? page.files.find((f) => f.path === path)!;
          return { sha: page.pr.headSha, files: { ...base, [path]: expandAbove(file, hunkIndex, result.start, result.lines) } };
        });
      } catch (error) {
        toast.error(`Couldn't load more lines: ${(error as Error).message}`);
      }
    },
    [getLines, page.pr.repo, page.pr.headSha, page.files, toast],
  );

  // A restored place is kept as it came (its side included) until the top row changes.
  const held = useRef<{ anchor: RowAnchor; index: number } | null>(null);
  // Restoring the place after a flip runs for a few seconds. Anything you do to move the list (a jump
  // to a file, a wheel, a drag) ends it at once, and with it any scroll still queued for it.
  const restoreTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const scrollGen = useRef(0);
  const stopRestore = useCallback(() => {
    clearTimeout(restoreTimer.current);
    scrollGen.current += 1;
    if (!restoring.current && !held.current) return;
    restoring.current = false;
    held.current = null;
  }, []);

  const jump = useCallback(
    (path: string) => {
      stopRestore();
      setFileListOpen(false);
      setCollapsed((current) => {
        const next = new Set(current);
        next.delete(path);
        return next;
      });
      const at = index.get(path);
      if (at !== undefined) requestAnimationFrame(() => listRef.current?.scrollToIndex({ index: at, animated: true, viewPosition: 0 }));
    },
    [index, stopRestore],
  );

  // The row at the top, as the list scrolls; at the very top, no row (rememberAnchor's null).
  const place = useRef({ key: placeKey });
  place.current.key = placeKey;
  // The side a place names carries on to the rows after it, so a split row names the half the place was on.
  const side = useRef<Side>(pendingPlace && "side" in pendingPlace ? pendingPlace.side : "RIGHT");
  const onViewable = useRef(({ viewableItems }: { viewableItems: { index: number | null; item: Row }[] }) => {
    const first = viewableItems.filter((entry) => entry.index !== null).sort((a, b) => a.index! - b.index!)[0];
    if (!first) return;
    topIndex.current = first.index;
    if (restoring.current) return;
    if (held.current && held.current.index === first.index) return rememberAnchor(place.current.key, held.current.anchor);
    held.current = null;
    const anchor = scrolledY.current <= 0 ? null : anchorOf(first.item, side.current);
    if (anchor && "side" in anchor) side.current = anchor.side;
    rememberAnchor(place.current.key, anchor);
  }).current;
  // After a flip, back to the row that was at the top, once the rows are there.
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current || !pendingPlace || rows.length === 0) return;
    restored.current = true;
    const at = anchorIndex(rows, pendingPlace);
    if (at < 0) {
      restoring.current = false;
      return;
    }
    // Without measured rows a jump to the index lands on FlatList's estimate. So: to the index; then,
    // from where that landed, by the height per row measured so far, until the row is near the top
    // (its neighbours rendered and measured); then to the index once more. At most four seconds.
    // Rows above it are measured after it arrives and push it down, so it must stay there a moment
    // (four checks in a row) before the restore ends.
    let tries = 0;
    let steady = 0;
    const gen = scrollGen.current;
    const go = () => {
      if (gen !== scrollGen.current) return;
      const top = topIndex.current;
      steady = top === at ? steady + 1 : 0;
      if (steady >= 4 || tries++ >= 20) {
        restoring.current = false;
        // The place as it came, not the row it landed on: a split row would name its added half.
        held.current = { anchor: pendingPlace, index: top ?? at };
        rememberAnchor(placeKey, pendingPlace);
        return;
      }
      if (top !== null && top > 0 && Math.abs(top - at) > 3) listRef.current?.scrollToOffset({ offset: (scrolledY.current * at) / top, animated: false });
      else if (top !== at) listRef.current?.scrollToIndex({ index: at, animated: false, viewPosition: 0 });
      restoreTimer.current = setTimeout(go, 200);
    };
    requestAnimationFrame(go);
    return () => clearTimeout(restoreTimer.current);
  }, [rows.length > 0]);

  const renderItem = useCallback(
    ({ item }: { item: Row }) => {
      const width = wrap ? undefined : size.width;
      switch (item.type) {
        case "file":
          return <FileHeader theme={theme} row={item} width={width} onToggle={toggle} onViewed={markViewed} />;
        case "detached":
          return (
            <View style={{ width, paddingVertical: space[1], backgroundColor: colors.page }}>
              <Text style={{ paddingHorizontal: space[3], paddingTop: space[1.5], color: colors.textMuted, ...font.caption }}>Outdated, or outside the lines shown</Text>
              {item.threads.map((thread) => (
                <ThreadCard key={thread.id} theme={theme} thread={thread} file={null} busy={busyThreads} onReply={(t) => dispatch({ type: "reply", threadId: t.id, label: t.comments[0]?.author ?? "thread" })} onResolve={onResolve} onDeletePending={onDeletePending} />
              ))}
            </View>
          );
        case "hunk":
          return <HunkRow theme={theme} row={item} width={width} onExpand={expand} />;
        case "line":
          return <LineRow theme={theme} file={byPath.get(item.path)!} line={item.line} selected={isSelected(selection, item.path, sideOf(item.line).side, sideOf(item.line).line)} wrap={wrap} dispatch={dispatch} />;
        case "split":
          return <SplitRow theme={theme} file={byPath.get(item.path)!} left={item.left} right={item.right} selection={selection} wrap={wrap} dispatch={dispatch} />;
        case "threads":
          return (
            <View style={{ width, backgroundColor: colors.page }}>
              {item.threads.map((thread) => (
                <ThreadCard key={thread.id} theme={theme} thread={thread} file={byPath.get(item.path) ?? null} busy={busyThreads} onReply={(t) => dispatch({ type: "reply", threadId: t.id, label: t.comments[0]?.author ?? "thread" })} onResolve={onResolve} onDeletePending={onDeletePending} />
              ))}
            </View>
          );
        case "note":
          return <Text style={{ width, padding: space[2.5], color: colors.textMuted, ...font.caption }}>{item.text}</Text>;
      }
    },
    [theme, colors, wrap, size.width, toggle, markViewed, expand, byPath, selection, dispatch, busyThreads, onResolve, onDeletePending],
  );

  const viewedCount = page.files.filter((f) => viewed.has(f.path)).length;
  const fileList = (
    <View style={{ gap: space[0.5] }}>
      {files.map((file) => (
        <View key={file.path} style={{ flexDirection: "row", alignItems: "center", gap: space[1.5], paddingVertical: space[1] }}>
          <ViewedBox theme={theme} path={file.path} viewed={viewed.has(file.path)} onChange={markViewed} />
          <Pressable accessibilityRole="button" accessibilityLabel={`Jump to ${file.path}`} onPress={() => jump(file.path)} style={{ flex: 1 }}>
            <Text numberOfLines={1} style={{ color: viewed.has(file.path) ? colors.textMuted : colors.text, fontFamily: MONO, ...mono.base }}>
              {file.path.split("/").pop()}
            </Text>
            <Text numberOfLines={1} style={{ color: colors.textMuted, ...font.micro }}>
              {file.path.includes("/") ? file.path.slice(0, file.path.lastIndexOf("/")) : " "}
            </Text>
          </Pressable>
          {page.threads.some((t) => t.path === file.path && !t.isResolved) && <Icon name="MessageSquare" size={iconSize.xs} color={colors.textMuted} />}
          <Text style={{ color: colors.success, ...font.micro }}>+{file.additions}</Text>
          <Text style={{ color: colors.danger, ...font.micro }}>−{file.deletions}</Text>
        </View>
      ))}
    </View>
  );

  const list = (
    <FlatList
      ref={listRef}
      data={rows}
      keyExtractor={(row) => row.key}
      renderItem={renderItem}
      extraData={selection}
      initialNumToRender={60}
      maxToRenderPerBatch={80}
      windowSize={11}
      removeClippedSubviews={!wrap ? false : undefined}
      keyboardShouldPersistTaps="handled"
      onScroll={(event: { nativeEvent: { contentOffset: { y: number } } }) => {
        scrolledY.current = event.nativeEvent.contentOffset.y;
        if (scrolledY.current <= 0 && !restoring.current) rememberAnchor(placeKey, null);
      }}
      scrollEventThrottle={64}
      onViewableItemsChanged={onViewable}
      viewabilityConfig={VIEWABILITY}
      // Your own scrolling (a drag on a phone, a wheel or touch on the web) ends a restore.
      onScrollBeginDrag={stopRestore}
      {...({ onWheel: stopRestore, onTouchMove: stopRestore } as object)}
      onScrollToIndexFailed={(info) => {
        listRef.current?.scrollToOffset({ offset: info.averageItemLength * info.index, animated: false });
        // A retry left over from a restore or a jump that has since been superseded does nothing.
        const gen = scrollGen.current;
        setTimeout(() => gen === scrollGen.current && listRef.current?.scrollToIndex({ index: info.index, animated: false }), 100);
      }}
      style={wrap ? { flex: 1 } : { width: contentWidth, height: size.height }}
      ListHeaderComponent={header ? <>{header}</> : undefined}
      ListEmptyComponent={<Text style={{ ...font.body, padding: space[4], color: colors.textMuted }}>No file changes.</Text>}
      ListFooterComponent={page.truncated ? <Text style={{ padding: space[3], color: colors.textMuted, ...font.caption }}>This diff is very long. Some files are only on GitHub.</Text> : <View style={{ height: Math.max(24, fabInset) }} />}
    />
  );

  return (
    <View style={{ flex: 1 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space[2], paddingHorizontal: compact ? space[2] : space[4], paddingVertical: space[1.5], borderBottomWidth: 1, borderBottomColor: colors.divider }}>
        {compact && (
          <Button theme={theme} small label={`Files ${files.length}`} accessibilityLabel="Show the file list" icon={<Icon name="ListTree" size={iconSize.sm} color={colors.text} />} onPress={() => setFileListOpen(true)} />
        )}
        <Text accessibilityLabel={`${viewedCount} of ${files.length} files viewed`} style={{ color: colors.textMuted, ...font.caption }}>
          {viewedCount}/{files.length} viewed
        </Text>
        <View style={{ flex: 1 }} />
        {!compact && (
          <Button theme={theme} small label={split ? "Split" : "Unified"} accessibilityLabel={split ? "Show unified diff" : "Show split diff"} onPress={() => updatePrPrefs((p) => ({ split: !p.split }))} />
        )}
        {!split && <Button theme={theme} small label={wrap ? "Wrap" : "No wrap"} accessibilityLabel={wrap ? "Scroll long lines sideways" : "Wrap long lines"} onPress={() => updatePrPrefs(() => ({ wrap: !wrap }))} />}
      </View>
      <View style={{ flex: 1, flexDirection: "row" }}>
        {!compact && (
          <HostScrollView {...fileListScroll} {...fileListInput} style={{ width: 260, flexGrow: 0, borderRightWidth: 1, borderRightColor: colors.divider }} contentContainerStyle={{ padding: space[2.5] }}>
            {fileList}
          </HostScrollView>
        )}
        <View style={{ flex: 1 }} onLayout={(e) => setSize({ width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height })}>
          {wrap ? (
            list
          ) : size.width > 0 ? (
            <ScrollView horizontal keyboardShouldPersistTaps="handled" contentContainerStyle={{ width: contentWidth }}>
              {list}
            </ScrollView>
          ) : null}
        </View>
      </View>
      {compact && (
        <Modal title="Files" icon={<Icon name="ListTree" size={iconSize.lg} color={colors.text} />} open={fileListOpen} onOpenChange={setFileListOpen}>
          <Modal.Content scrollable={false} style={{ backgroundColor: colors.dialog }} contentContainerStyle={{ flex: 1, padding: 0 }}>
            <HostScrollView {...fileListScroll} {...fileListInput} style={{ flex: 1 }} contentContainerStyle={{ padding: space[5] }}>
              {fileList}
            </HostScrollView>
          </Modal.Content>
        </Modal>
      )}
    </View>
  );
}

function ViewedBox({ theme, path, viewed, onChange }: { theme: PluginTheme; path: string; viewed: boolean; onChange(path: string, viewed: boolean): void }) {
  const colors = paletteOf(theme);
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: viewed }}
      accessibilityLabel={`Viewed ${path}`}
      onPress={() => onChange(path, !viewed)}
      hitSlop={6}
      style={{ width: 16, height: 16, borderRadius: radii.sm, borderWidth: 1, borderColor: viewed ? colors.primary : colors.border, backgroundColor: viewed ? colors.primary : "transparent", alignItems: "center", justifyContent: "center" }}
    >
      {viewed && <Icon name="Check" size={iconSize.xs} color={colors.primaryText} />}
    </Pressable>
  );
}

const FileHeader = memo(function FileHeader({ theme, row, width, onToggle, onViewed }: { theme: PluginTheme; row: Extract<Row, { type: "file" }>; width?: number; onToggle(path: string): void; onViewed(path: string, viewed: boolean): void }) {
  countRender("PrFile");
  const colors = paletteOf(theme);
  const status = STATUS_LABEL[row.file.status];
  return (
    <View style={{ width, flexDirection: "row", alignItems: "center", gap: space[2], paddingHorizontal: space[2.5], paddingVertical: space[2], marginTop: space[2], backgroundColor: colors.surface, borderTopWidth: 1, borderBottomWidth: 1, borderColor: colors.border }}>
      <Pressable accessibilityRole="button" accessibilityLabel={`${row.collapsed ? "Expand" : "Collapse"} ${row.path}`} onPress={() => onToggle(row.path)} style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: space[1.5] }}>
        <Icon name={row.collapsed ? "ChevronRight" : "ChevronDown"} size={iconSize.sm} color={colors.textMuted} />
        <Text numberOfLines={2} style={{ flexShrink: 1, color: colors.text, fontFamily: MONO, ...mono.base }}>
          {row.file.oldPath ? `${row.file.oldPath} → ` : ""}
          {row.path}
        </Text>
        {status && <Pill theme={theme} label={status} color={colors.textMuted} />}
      </Pressable>
      {row.threads > 0 && (
        <View style={{ flexDirection: "row", alignItems: "center", gap: space[0.5] }}>
          <Icon name="MessageSquare" size={iconSize.xs} color={colors.textMuted} />
          <Text style={{ color: colors.textMuted, ...font.caption }}>{row.threads}</Text>
        </View>
      )}
      <Text style={{ color: colors.success, ...font.caption }}>+{row.file.additions}</Text>
      <Text style={{ color: colors.danger, ...font.caption }}>−{row.file.deletions}</Text>
      <ViewedBox theme={theme} path={row.path} viewed={row.viewed} onChange={onViewed} />
    </View>
  );
});

const HunkRow = memo(function HunkRow({ theme, row, width, onExpand }: { theme: PluginTheme; row: Extract<Row, { type: "hunk" }>; width?: number; onExpand(path: string, hunk: number, gap: { start: number; end: number }): void }) {
  const colors = paletteOf(theme);
  const hidden = row.gap ? row.gap.end - row.gap.start + 1 : 0;
  return (
    <View style={{ width, flexDirection: "row", alignItems: "center", backgroundColor: colors.surface }}>
      {row.gap ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Show ${Math.min(hidden, EXPAND_STEP)} hidden lines above in ${row.path}`}
          onPress={() => onExpand(row.path, row.hunkIndex, row.gap!)}
          hitSlop={4}
          style={{ width: GUTTER, paddingVertical: space[1], alignItems: "center" }}
        >
          <Icon name="ChevronsUp" size={iconSize.sm} color={colors.link} />
        </Pressable>
      ) : (
        <View style={{ width: GUTTER }} />
      )}
      <Text numberOfLines={1} style={{ flex: 1, paddingVertical: space[1], color: colors.textMuted, fontFamily: MONO, ...mono.small }}>
        {row.header}
        {row.gap ? `   (${hidden} hidden line${hidden === 1 ? "" : "s"})` : ""}
      </Text>
    </View>
  );
});

// Tabs become 4 columns. Without wrapping, spaces become no-break spaces: a single-line Text
// collapses runs of spaces (and so indentation) on the web.
export function codeText(text: string, wrap: boolean): string {
  const expanded = text.replace(/\t/g, "    ");
  return wrap ? expanded || " " : expanded.replace(/ /g, "\u00a0") || "\u00a0";
}

function Code({ theme, text, wrap }: { theme: PluginTheme; text: string; wrap: boolean }) {
  return (
    <Text numberOfLines={wrap ? undefined : 1} style={{ flex: 1, color: paletteOf(theme).text, fontFamily: MONO, ...mono.base, lineHeight: 18, paddingRight: space[2] }}>
      {codeText(text, wrap)}
    </Text>
  );
}

function Num({ theme, value, width = 38 }: { theme: PluginTheme; value: number | null; width?: number }) {
  return <Text style={{ width, textAlign: "right", paddingRight: space[1.5], color: paletteOf(theme).textMuted, fontFamily: MONO, ...mono.small, lineHeight: 18 }}>{value ?? ""}</Text>;
}

const LineRow = memo(function LineRow({ theme, file, line, selected, wrap, dispatch }: { theme: PluginTheme; file: PatchFile; line: PatchLine; selected: boolean; wrap: boolean; dispatch: Dispatch<ReviewAction> }) {
  countRender("PrLine");
  const colors = paletteOf(theme);
  const at = sideOf(line);
  const sign = line.kind === "add" ? "+" : line.kind === "del" ? "−" : " ";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${line.kind === "add" ? "Added" : line.kind === "del" ? "Removed" : "Line"} ${at.line} of ${file.path}`}
      onPress={(event) => dispatch({ type: "tap", file, side: at.side, line: at.line, shift: shiftHeld(event) })}
      onLongPress={() => dispatch({ type: "longPress", file, side: at.side, line: at.line })}
      delayLongPress={350}
      style={{ flexDirection: "row", backgroundColor: selected ? colors.selected : colors.page, borderLeftWidth: 3, borderLeftColor: selected ? colors.brand : "transparent" }}
    >
      {line.kind !== "ctx" && <Tint color={line.kind === "add" ? colors.success : colors.danger} />}
      <Num theme={theme} value={line.old} />
      <Num theme={theme} value={line.new} />
      <Text style={{ width: 14, color: colors.textMuted, fontFamily: MONO, ...mono.base, lineHeight: 18 }}>{sign}</Text>
      <Code theme={theme} text={line.text} wrap={wrap} />
    </Pressable>
  );
});

function SplitHalf({ theme, file, line, side, selection, wrap, dispatch }: { theme: PluginTheme; file: PatchFile; line: PatchLine | null; side: Side; selection: LineSelection | null; wrap: boolean; dispatch: Dispatch<ReviewAction> }) {
  const colors = paletteOf(theme);
  if (!line) return <View style={{ flex: 1, flexBasis: 0, minWidth: 0, backgroundColor: colors.surface }} />;
  const no = side === "LEFT" ? line.old! : line.new!;
  const selected = isSelected(selection, file.path, side, no);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${side === "LEFT" ? "Old" : "New"} line ${no} of ${file.path}`}
      onPress={(event) => dispatch({ type: "tap", file, side, line: no, shift: shiftHeld(event) })}
      onLongPress={() => dispatch({ type: "longPress", file, side, line: no })}
      style={{ flex: 1, flexBasis: 0, minWidth: 0, overflow: "hidden", flexDirection: "row", backgroundColor: selected ? colors.selected : colors.page, borderLeftWidth: 3, borderLeftColor: selected ? colors.brand : "transparent" }}
    >
      {line.kind !== "ctx" && <Tint color={line.kind === "add" ? colors.success : colors.danger} />}
      <Num theme={theme} value={no} />
      <Code theme={theme} text={line.text} wrap={wrap} />
    </Pressable>
  );
}

const SplitRow = memo(function SplitRow({ theme, file, left, right, selection, wrap, dispatch }: { theme: PluginTheme; file: PatchFile; left: PatchLine | null; right: PatchLine | null; selection: LineSelection | null; wrap: boolean; dispatch: Dispatch<ReviewAction> }) {
  countRender("PrLine");
  return (
    <View style={{ flexDirection: "row" }}>
      <SplitHalf theme={theme} file={file} line={left} side="LEFT" selection={selection} wrap={wrap} dispatch={dispatch} />
      <View style={{ width: 1, backgroundColor: paletteOf(theme).border }} />
      <SplitHalf theme={theme} file={file} line={right} side="RIGHT" selection={selection} wrap={wrap} dispatch={dispatch} />
    </View>
  );
});
