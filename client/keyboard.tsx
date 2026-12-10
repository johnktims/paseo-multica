// Keeps focused text inputs clear of the on-screen keyboard on phones.
//
// Paseo hosts a plugin screen in a plain View: neither the host nor the OS moves it for the keyboard
// (the Android app runs edge-to-edge under react-native-keyboard-controller, so the window does not
// resize either). Host sheets (`Modal`) do handle the keyboard themselves, for inputs imported from
// `@getpaseo/plugin/client/ui`. So:
//
// - `KeyboardAwareView` is the root of a screen with inputs. It pads its bottom by however much of it
//   the keyboard covers, so a composer docked at the bottom rides on top of the keyboard and a
//   scroll view above it shrinks to the visible part.
// - `KeyboardAwareScrollView` scrolls the focused input (one of ours, below) into that visible part
//   once, when it gains focus (following the keyboard as it opens and the layout settles under it).
//   After that it never scrolls on its own (issue #113): not as the input grows, nor when the
//   keyboard or the scroll view changes size, and any scroll of the user's ends it at once.
// - `TextInput` is the host's sheet-aware input that reports focus and growth to the nearest
//   `KeyboardAwareScrollView`. Given `onSend`, it is a comment box: Paseo's `send` action
//   (Mod+Enter) sends it while it has focus, and so does Enter unless the setting says
//   Cmd/Ctrl+Enter (a hardware keyboard on a wide layout only; see client/composer-keys.ts).
// - `KeyboardInHostSheet` wraps the body of a `Modal.Content`: the sheet already lifts itself, so
//   `KeyboardAwareView`s inside it stay put while scroll views inside still reveal their inputs.
//
// Everything is a no-op on web, where no keyboard events arrive and the browser scrolls inputs itself.

import { TextInput as HostTextInput, ScrollView as HostScrollView } from "@getpaseo/plugin/client/ui";
import {
  createContext,
  forwardRef,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type Ref,
} from "react";
import {
  Dimensions,
  Keyboard,
  LayoutAnimation,
  Platform,
  StyleSheet,
  View,
  type KeyboardEvent,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollView,
  type ScrollViewProps,
  type TextInput as NativeTextInput,
  type TextInputKeyPressEventData,
  type TextInputProps,
  type ViewProps,
} from "react-native";
import { composerKeyAction, enterSendsFor, sendKeyHint, type ComposerKey } from "./composer-keys";
import { useSendKey } from "./send-key";
import { keyboardOverlap, keyboardTop, revealDelta } from "./keyboard-geometry";
import { begin, cancel, IDLE, mayScroll, scrolled, scrollEvent, type AutoScroll } from "./auto-scroll";
import { KeypressGate } from "./send-guard";
import { shortcutSupport, useCompactKeys, useShortcut, useShortcutScope } from "./shortcut-runtime";

const ENABLED = Platform.OS === "ios" || Platform.OS === "android";

// One element, two refs: ours and the caller's.
function useMergedRef<T>(own: { current: T | null }, forwarded: Ref<T> | undefined) {
  return useCallback(
    (node: T | null) => {
      own.current = node;
      if (typeof forwarded === "function") forwarded(node);
      else if (forwarded) (forwarded as { current: T | null }).current = node;
    },
    [own, forwarded],
  );
}

// --- Keyboard state, shared by every subscriber -----------------------------------------------------

export interface KeyboardState {
  // The keyboard's top edge in window coordinates, or null when it is hidden.
  top: number | null;
}

const HIDDEN: KeyboardState = { top: null };
let state: KeyboardState = HIDDEN;
const listeners = new Set<() => void>();
let unsubscribe: (() => void) | null = null;

function setState(next: KeyboardState, event?: KeyboardEvent) {
  if (next.top === state.top) return;
  // Animate the padding with the keyboard on iOS, as React Native's KeyboardAvoidingView does.
  if (Platform.OS === "ios" && event?.duration) {
    LayoutAnimation.configureNext({ duration: event.duration, update: { duration: event.duration, type: event.easing || "keyboard" } });
  }
  state = next;
  for (const listener of listeners) listener();
}

function onFrame(event: KeyboardEvent) {
  setState({ top: keyboardTop(event.endCoordinates, Dimensions.get("screen").height) }, event);
}

function onHide(event: KeyboardEvent) {
  setState(HIDDEN, event);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!unsubscribe && ENABLED) {
    const subscriptions =
      Platform.OS === "ios"
        ? [Keyboard.addListener("keyboardWillChangeFrame", onFrame), Keyboard.addListener("keyboardWillHide", onHide)]
        : [Keyboard.addListener("keyboardDidShow", onFrame), Keyboard.addListener("keyboardDidHide", onHide)];
    unsubscribe = () => subscriptions.forEach((subscription) => subscription.remove());
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && unsubscribe) {
      unsubscribe();
      unsubscribe = null;
      state = HIDDEN;
    }
  };
}

const getState = () => state;

// The keyboard's top edge in window coordinates, or null when it is hidden. Always hidden on web.
export function useKeyboard(): KeyboardState {
  return useSyncExternalStore(subscribe, getState, getState);
}

// --- Host sheets ---------------------------------------------------------------------------------

// True below a host sheet or a KeyboardAwareView: something above already keeps this clear of the
// keyboard, so a nested KeyboardAwareView must not add its own offset.
const LiftedContext = createContext(false);

// Wrap the body of a `Modal.Content` that holds inputs. Also cuts the body off from any
// `KeyboardAwareScrollView` the modal is declared inside.
export function KeyboardInHostSheet({ children }: { children: ReactNode }) {
  return (
    <LiftedContext.Provider value={true}>
      <RevealContext.Provider value={null}>{children}</RevealContext.Provider>
    </LiftedContext.Provider>
  );
}

// --- KeyboardAwareView ---------------------------------------------------------------------------

function measureBottom(view: View | null): Promise<number | null> {
  return new Promise((resolve) => {
    if (!view) return resolve(null);
    view.measureInWindow((_x, y, _width, height) => resolve(height > 0 ? y + height : null));
  });
}

// A screen root (a flex column) that pads its bottom by the part of it the keyboard covers. Inert
// inside a host sheet or another KeyboardAwareView.
export function KeyboardAwareView({ style, onLayout, children, ...rest }: ViewProps) {
  const lifted = useContext(LiftedContext);
  const active = ENABLED && !lifted;
  const { top } = useKeyboard();
  const ref = useRef<View>(null);
  const [bottom, setBottom] = useState<number | null>(null);

  const measure = useCallback(() => {
    if (!active) return;
    void measureBottom(ref.current).then(setBottom);
  }, [active]);

  useEffect(() => {
    if (top !== null) measure();
  }, [top, measure]);

  const inset = active ? keyboardOverlap(bottom, top) : 0;
  const flat = StyleSheet.flatten(style) ?? {};
  const basePadding = typeof flat.paddingBottom === "number" ? flat.paddingBottom : typeof flat.padding === "number" ? flat.padding : 0;

  return (
    <View
      ref={ref}
      {...rest}
      style={[style, inset > 0 ? { paddingBottom: basePadding + inset } : null]}
      onLayout={(event: LayoutChangeEvent) => {
        measure();
        onLayout?.(event);
      }}
    >
      <LiftedContext.Provider value={true}>{children}</LiftedContext.Provider>
    </View>
  );
}

// --- KeyboardAwareScrollView ---------------------------------------------------------------------

interface Reveal {
  focus(input: NativeTextInput): void;
  blur(input: NativeTextInput): void;
}

// How long after an input gains focus the scroll view may bring it into view: the keyboard opening,
// and the layout settling under it (the second look 300 ms after the keyboard moves).
export const REVEAL_MS = 1000;

const RevealContext = createContext<Reveal | null>(null);

type Rect = { top: number; bottom: number };
type Measurable = { measureInWindow?(callback: (x: number, y: number, width: number, height: number) => void): void };

function measureRect(node: Measurable | null): Promise<Rect | null> {
  return new Promise((resolve) => {
    if (!node?.measureInWindow) return resolve(null);
    node.measureInWindow((_x, y, _width, height) => resolve(height > 0 ? { top: y, bottom: y + height } : null));
  });
}

// A vertical ScrollView (the host's, so it also works inside a sheet) that keeps the focused input
// above the keyboard. Taps on buttons inside it act while the keyboard is open.
export const KeyboardAwareScrollView = forwardRef<ScrollView, ScrollViewProps>(function KeyboardAwareScrollView(
  { onScroll, onScrollBeginDrag, onLayout, scrollEventThrottle, keyboardShouldPersistTaps = "handled", children, ...rest },
  forwardedRef,
) {
  const scrollRef = useRef<ScrollView>(null);
  const setRef = useMergedRef(scrollRef, forwardedRef);
  const offset = useRef(0);
  const focused = useRef<NativeTextInput | null>(null);
  // The one reveal a focus asks for (client/auto-scroll.ts): any later trigger finds it gone.
  const auto = useRef<AutoScroll>(IDLE);
  const { top } = useKeyboard();
  const topRef = useRef(top);
  topRef.current = top;

  const reveal = useCallback(() => {
    const input = focused.current;
    const scroll = scrollRef.current;
    if (!ENABLED || !input || !scroll || topRef.current === null || !mayScroll(auto.current, "reveal", Date.now())) return;
    void Promise.all([measureRect(input), measureRect(scroll as unknown as Measurable)]).then(([target, viewport]) => {
      if (!target || !viewport || focused.current !== input || !mayScroll(auto.current, "reveal", Date.now())) return;
      const delta = revealDelta({
        targetTop: target.top,
        targetBottom: target.bottom,
        viewportTop: viewport.top,
        viewportBottom: viewport.bottom,
        keyboardTop: topRef.current,
      });
      if (delta === 0) return;
      auto.current = scrolled(auto.current, Date.now(), true);
      scroll.scrollTo({ y: Math.max(0, offset.current + delta), animated: true });
    });
  }, []);

  // After the keyboard moves, and again once the layout has settled under it: only while a focus's
  // reveal is still live, so a keyboard that changes size later (a suggestion bar) moves nothing.
  useEffect(() => {
    if (top === null) return;
    reveal();
    const timer = setTimeout(reveal, 300);
    return () => clearTimeout(timer);
  }, [top, reveal]);

  const context = useMemo<Reveal>(
    () => ({
      focus(input) {
        focused.current = input;
        auto.current = begin(auto.current, "reveal", Date.now(), REVEAL_MS);
        // Already open: the keyboard may not move, so reveal now.
        setTimeout(reveal, 50);
      },
      blur(input) {
        if (focused.current !== input) return;
        focused.current = null;
        auto.current = cancel(auto.current);
      },
    }),
    [reveal],
  );

  return (
    <RevealContext.Provider value={context}>
      <HostScrollView
        ref={setRef}
        {...rest}
        keyboardShouldPersistTaps={keyboardShouldPersistTaps}
        scrollEventThrottle={scrollEventThrottle ?? 16}
        onScroll={(event: NativeSyntheticEvent<NativeScrollEvent>) => {
          offset.current = event.nativeEvent.contentOffset.y;
          // The user's scroll ends the reveal: the input stays focused, the page stays put.
          auto.current = scrollEvent(auto.current, Date.now()).state;
          onScroll?.(event);
        }}
        onScrollBeginDrag={(event: NativeSyntheticEvent<NativeScrollEvent>) => {
          auto.current = cancel(auto.current);
          onScrollBeginDrag?.(event);
        }}
        onLayout={(event: LayoutChangeEvent) => {
          // The scroll view shrank under the opening keyboard: the input just focused may now be
          // below its edge. Only then: later layouts (Jump to latest showing up as you scroll) don't.
          reveal();
          onLayout?.(event);
        }}
      >
        {children}
      </HostScrollView>
    </RevealContext.Provider>
  );
});

// --- TextInput -----------------------------------------------------------------------------------

export interface ComposerProps {
  // Makes the input a comment box: called for Mod+Enter (or Enter, unless the setting says Cmd/Ctrl+Enter).
  onSend?(): void;
  // Given while a popup is open (the mention suggestions): Enter calls it, to pick, and sends nothing.
  onPick?(): void;
  // False while there is nothing to send or a send is in flight; the keys then do nothing.
  canSend?: boolean;
}

// The send keys of a comment box. Mod+Enter is Paseo's `send` action, taken while this box has focus
// (its `composer` scope is active only then); the field's own key handler covers Enter with "Enter
// sends" on, and Mod+Enter on apps without actions. One press sends once, whichever path it takes.
function isMac(): boolean {
  const nav = (globalThis as { navigator?: { platform?: string; userAgent?: string } }).navigator;
  return /Mac|iPhone|iPad/.test(nav?.platform || nav?.userAgent || "");
}

function useComposerKeys(onSend: (() => void) | undefined, canSend: boolean, onPick: (() => void) | undefined) {
  const compact = useCompactKeys();
  const enterSends = enterSendsFor(useSendKey());
  const [focused, setFocused] = useState(false);
  const gate = useRef(new KeypressGate()).current;
  const latest = useRef({ onSend, canSend, onPick });
  latest.current = { onSend, canSend, onPick };
  const fire = () => {
    const { onSend: send, canSend: ready } = latest.current;
    if (!send || !ready || !gate.claim()) return false;
    send();
    return true;
  };
  const scope = useShortcutScope("composer", Boolean(onSend) && focused);
  useShortcut("send", () => fire(), { scope, enabled: Boolean(onSend) });
  return {
    focused: setFocused,
    onKeyPress(event: NativeSyntheticEvent<TextInputKeyPressEventData>) {
      // Native apps: the soft keyboard's return key keeps typing a new line, and a hardware
      // keyboard's Mod+Enter reaches the `send` action through Paseo.
      if (!onSend || Platform.OS !== "web") return;
      const action = composerKeyAction(event.nativeEvent as unknown as ComposerKey, { enterSends: enterSends && !compact, modEnter: !shortcutSupport().actions, popup: Boolean(onPick) && !compact });
      if (action === "pick") {
        event.preventDefault();
        latest.current.onPick?.();
        return;
      }
      if (action !== "send") return;
      // No new line, even when there is nothing to send yet.
      event.preventDefault();
      fire();
    },
  };
}

// The host's TextInput (it registers focus with a host sheet so the sheet can lift it), reporting
// focus and growth to the nearest KeyboardAwareScrollView.
export const TextInput = forwardRef<NativeTextInput, TextInputProps & ComposerProps>(function TextInput({ onFocus, onBlur, onContentSizeChange, onKeyPress, onSend, onPick, canSend = true, placeholder, ...rest }, forwardedRef) {
  const reveal = useContext(RevealContext);
  const ref = useRef<NativeTextInput>(null);
  const setRef = useMergedRef(ref, forwardedRef);
  const keys = useComposerKeys(onSend, canSend, onPick);
  // A comment box says which key sends, when a hardware keyboard can press it (not on a phone
  // layout, where Return types a new line and the Send button sends).
  const compact = useCompactKeys();
  const setting = useSendKey();
  const hinted = onSend && rest.multiline && rest.editable !== false && !compact && Platform.OS === "web" && typeof placeholder === "string";
  return (
    <HostTextInput
      ref={setRef}
      {...rest}
      placeholder={hinted ? `${placeholder} (${sendKeyHint(setting, isMac())})` : placeholder}
      onFocus={(event) => {
        if (ref.current) reveal?.focus(ref.current);
        keys.focused(true);
        onFocus?.(event);
      }}
      onBlur={(event) => {
        if (ref.current) reveal?.blur(ref.current);
        keys.focused(false);
        onBlur?.(event);
      }}
      // Growing a line never scrolls the page on its own (issue #113).
      onContentSizeChange={onContentSizeChange}
      onKeyPress={(event) => {
        onKeyPress?.(event);
        keys.onKeyPress(event);
      }}
    />
  );
});
