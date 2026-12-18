// Keyboard focus for a set of choices (issue #153): the status, assignee and priority chips of a
// ticket. When the choices appear they take focus on the current value (or the first); the keys are
// choice-keys.ts's; Esc calls `onClose`, which closes them and gives focus back to what opened them.
// Only on the web with a keyboard layout (`enabled`); a phone keeps its taps.
import { useEffect, useRef, useState } from "react";
import { Platform } from "react-native";
import { choiceKey, startIndex } from "./choice-keys";
import { useLayer } from "./layers";

type Focusable = { focus?(): void } | null;
export const focusNode = (target: unknown) => (target as Focusable)?.focus?.();

// react-native-web passes keyboard events through on a View; React Native's types don't have them.
type KeyEvent = { key: string; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean; preventDefault(): void; stopPropagation(): void; nativeEvent?: { key?: string } };

export interface ChoiceFocus {
  // Spread on the View around the choices.
  container: object;
  // Spread on each choice's Pressable.
  item(index: number): { ref(node: unknown): void; onFocus(): void; onBlur(): void };
  // The choice with keyboard focus, for its ring (-1: none).
  focused: number;
}

export function useChoiceFocus({ count, current, enabled, onClose, numbered = 0, onPick }: { count: number; current: number; enabled: boolean; onClose(): void; numbered?: number; onPick?(index: number): void }): ChoiceFocus {
  const keyboard = enabled && Platform.OS === "web";
  const items = useRef<unknown[]>([]);
  const active = useRef(startIndex(current));
  const [focused, setFocused] = useState(-1);
  const ready = count > 0;
  // The choices are open while this is mounted: Escape over the phone's sidebar reader closes them,
  // not the reader.
  useLayer(true, onClose);
  // Once, when the choices are there (a list that loads arrives a moment later).
  useEffect(() => {
    if (!keyboard || !ready) return;
    active.current = startIndex(current);
    const timer = setTimeout(() => focusNode(items.current[active.current]), 0);
    return () => clearTimeout(timer);
  }, [keyboard, ready]);
  const onKeyDown = (event: KeyEvent) => {
    const action = choiceKey({ ...event, key: event.key ?? event.nativeEvent?.key ?? "" }, active.current, count, numbered);
    if (!action) return;
    event.preventDefault();
    event.stopPropagation();
    if (action.kind === "close") onClose();
    else if (action.kind === "move") {
      active.current = action.to;
      focusNode(items.current[action.to]);
    } else onPick?.(action.index);
  };
  return {
    container: keyboard ? { onKeyDown } : {},
    item: (index) => ({
      ref: (node) => void (items.current[index] = node),
      onFocus: () => {
        active.current = index;
        setFocused(index);
      },
      onBlur: () => setFocused((now) => (now === index ? -1 : now)),
    }),
    focused: keyboard ? focused : -1,
  };
}
