// Where a scrolled page or list was, kept across a layout flip (issue #187), for pages that aren't
// a virtualized list (a pull request's diff keeps its top row in pr-files.tsx).
//
// - useKeptOffset: the offset in pixels, for a list whose rows are as tall in both layouts (a pull
//   request's file list: the wide layout's side list, the phone's Files sheet).
// - useKeptPlace: for a page whose parts change height with the width (a pull request's
//   conversation and checks), the part across the top edge and how far into it, by a fraction of
//   its height. Parts name themselves with usePlaceRef inside KeptPlace's provider.
//
// Both remember as you scroll, give the place back only to the mount right after a flip (layout-flip.ts),
// try for a few seconds while the page lays out, and stop the moment you scroll (a drag, a wheel, a touch).
// A scroll view mounted again later (a sheet reopened, a tab shown again) starts its place over at the top.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { LayoutChangeEvent, NativeScrollEvent, NativeSyntheticEvent, ScrollView } from "react-native";
import { recallAnchor, rememberAnchor } from "./layout-flip";

type Measurable = { measureInWindow?(callback: (x: number, y: number, width: number, height: number) => void): void };
type Box = { top: number; height: number };

function measure(node: unknown): Promise<Box | null> {
  return new Promise((resolve) => {
    const target = node as Measurable | null;
    if (!target?.measureInWindow) return resolve(null);
    target.measureInWindow((_x, y, _width, height) => resolve(height > 0 ? { top: y, height } : null));
  });
}

const STEP_MS = 150;
const TRIES = 26;
const STEADY = 3;

// What a ScrollView needs: spread `props` on it (with `ref`).
export interface KeptScrollProps {
  ref: (node: ScrollView | null) => void;
  scrollEventThrottle: number;
  onScroll(event: NativeSyntheticEvent<NativeScrollEvent>): void;
  onScrollBeginDrag(): void;
  onContentSizeChange(width: number, height: number): void;
  onLayout?(event: LayoutChangeEvent): void;
}

// The restore loop both hooks share: `step` scrolls toward the place and says whether it is there.
function useRestore(pending: unknown, step: () => Promise<boolean | null>, done: () => void) {
  const restoring = useRef(pending !== null);
  const gen = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const started = useRef(false);
  const stepRef = useRef(step);
  stepRef.current = step;
  const doneRef = useRef(done);
  doneRef.current = done;
  const stop = useCallback(() => {
    clearTimeout(timer.current);
    gen.current += 1;
    restoring.current = false;
  }, []);
  const start = useCallback(() => {
    if (started.current || !restoring.current) return;
    started.current = true;
    const mine = gen.current;
    let tries = 0;
    let steady = 0;
    const go = async () => {
      if (mine !== gen.current) return;
      const there = await stepRef.current();
      if (mine !== gen.current) return;
      steady = there ? steady + 1 : 0;
      if (steady >= STEADY || tries++ >= TRIES) {
        restoring.current = false;
        doneRef.current();
        return;
      }
      timer.current = setTimeout(() => void go(), STEP_MS);
    };
    timer.current = setTimeout(() => void go(), 0);
  }, []);
  useEffect(() => () => clearTimeout(timer.current), []);
  return { restoring, stop, start };
}

// A scroll view that mounts later than right after the flip (the Files sheet opened again, a tab
// shown again) starts at its top: that is the place now, and an older one must not come back.
const ATTACH_MS = 1500;
function useAttach(key: string, node: { current: ScrollView | null }, restoring: { current: boolean }, stop: () => void, reset: () => void) {
  const mountedAt = useRef(Date.now());
  const keyRef = useRef(key);
  keyRef.current = key;
  return useCallback((value: ScrollView | null) => {
    const fresh = value !== null && value !== node.current;
    node.current = value;
    if (!fresh) return;
    if (restoring.current && Date.now() - mountedAt.current <= ATTACH_MS) return;
    stop();
    // Nothing from the scroll view before it (its offset, a measuring still queued) counts here.
    reset();
    rememberAnchor(keyRef.current, null);
  }, []);
}

// Spread on the ScrollView too: on the web a wheel or a touch is the user's scroll.
function userInput(stop: () => void) {
  return { onWheel: stop, onTouchMove: stop } as object;
}

export function useKeptOffset(key: string): KeptScrollProps & { input: object } {
  const [pending] = useState(() => recallAnchor<number>(key));
  const node = useRef<ScrollView | null>(null);
  const y = useRef(0);
  const content = useRef(0);
  const { restoring, stop, start } = useRestore(
    pending,
    async () => {
      if (pending === null) return true;
      node.current?.scrollTo({ y: pending, animated: false });
      return Math.abs(y.current - pending) <= 1;
    },
    () => rememberAnchor(key, pending),
  );
  const ref = useAttach(key, node, restoring, stop, () => void (y.current = 0));
  return {
    ref,
    scrollEventThrottle: 32,
    onScroll: (event) => {
      y.current = event.nativeEvent.contentOffset.y;
      if (!restoring.current) rememberAnchor(key, y.current > 0 ? y.current : null);
    },
    onScrollBeginDrag: stop,
    onContentSizeChange: (_width, height) => {
      content.current = height;
      if (pending !== null && height > 0) start();
    },
    input: userInput(stop),
  };
}

type Place = { id: string; into: number };
type Registry = { ref(id: string): (node: unknown) => void };
const PlaceContext = createContext<Registry | null>(null);

// A part of a page that can be the place kept: its outer View gets this ref.
export function usePlaceRef(): (id: string) => ((node: unknown) => void) | undefined {
  const registry = useContext(PlaceContext);
  return useCallback((id: string) => registry?.ref(id), [registry]);
}

export function KeptPlace({ value, children }: { value: Registry; children: ReactNode }) {
  return <PlaceContext.Provider value={value}>{children}</PlaceContext.Provider>;
}

export function useKeptPlace(key: string): KeptScrollProps & { input: object; registry: Registry } {
  const [pending] = useState(() => recallAnchor<Place>(key));
  const node = useRef<ScrollView | null>(null);
  const y = useRef(0);
  const parts = useRef(new Map<string, unknown>());
  const refs = useRef(new Map<string, (node: unknown) => void>());
  const registry = useMemo<Registry>(
    () => ({
      ref(id) {
        let ref = refs.current.get(id);
        if (!ref) {
          ref = (value) => (value ? parts.current.set(id, value) : parts.current.delete(id));
          refs.current.set(id, ref);
        }
        return ref;
      },
    }),
    [],
  );
  const { restoring, stop, start } = useRestore(
    pending,
    async () => {
      if (pending === null) return true;
      const part = parts.current.get(pending.id);
      if (!part) return false;
      const [box, view] = await Promise.all([measure(part), measure(node.current)]);
      if (!box || !view) return false;
      const delta = box.top + pending.into * box.height - view.top;
      if (Math.abs(delta) <= 2) return true;
      node.current?.scrollTo({ y: Math.max(0, y.current + delta), animated: false });
      return false;
    },
    () => rememberAnchor(key, pending),
  );
  // The part across the top edge, once the scrolling pauses.
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const note = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      if (restoring.current) return;
      if (y.current <= 0) return rememberAnchor(key, null);
      const view = await measure(node.current);
      if (!view) return;
      const boxes = await Promise.all([...parts.current].map(async ([id, part]) => ({ id, box: await measure(part) })));
      let best: Place | null = null;
      let next: { id: string; top: number } | null = null;
      for (const { id, box } of boxes) {
        if (!box) continue;
        if (box.top <= view.top && box.top + box.height > view.top) best = { id, into: (view.top - box.top) / box.height };
        else if (box.top > view.top && (!next || box.top < next.top)) next = { id, top: box.top };
      }
      // Between parts (in the gap above one): the part just below the edge, at its start.
      if (!best && next) best = { id: next.id, into: 0 };
      if (best && !restoring.current) rememberAnchor(key, best);
    }, 120);
  }, [key]);
  useEffect(() => () => clearTimeout(timer.current), []);
  const ref = useAttach(key, node, restoring, stop, () => {
    y.current = 0;
    clearTimeout(timer.current);
  });
  // Another tab in the same scroll view (Conversation to Checks): its place is wherever that leaves it.
  const shownKey = useRef(key);
  useEffect(() => {
    if (shownKey.current === key) return;
    shownKey.current = key;
    stop();
    note();
  }, [key]);
  return {
    ref,
    scrollEventThrottle: 32,
    onScroll: (event) => {
      y.current = event.nativeEvent.contentOffset.y;
      note();
    },
    onScrollBeginDrag: stop,
    onContentSizeChange: (_width, height) => {
      if (pending !== null && height > 0) start();
    },
    input: userInput(stop),
    registry,
  };
}
