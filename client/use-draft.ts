// A text box's text kept as a draft (drafts.ts): it survives leaving the screen, and the outbox's
// Edit can put a comment back in it. `latest` reads the text as of the last keystroke, before React
// re-renders, so a send that clears the box can't run twice on the same text.
import { useEffect, useRef, useState, type RefObject } from "react";
import { readDraft, watchDraft, watchDraftFocus, writeDraft } from "./drafts";

export function useDraft(key: string): { text: string; setText(text: string): void; latest(): string } {
  const [text, setState] = useState(() => readDraft<string>(key) ?? "");
  const current = useRef(text);
  useEffect(() => {
    const now = readDraft<string>(key) ?? "";
    current.current = now;
    setState(now);
    return watchDraft(key, (value) => {
      const next = typeof value === "string" ? value : "";
      current.current = next;
      setState(next);
    });
  }, [key]);
  return {
    text,
    setText(next: string) {
      current.current = next;
      writeDraft(key, next);
    },
    latest: () => current.current,
  };
}

type Focusable = { focus?(): void; setSelection?(start: number, end: number): void; setSelectionRange?(start: number, end: number): void };

// Focuses the box when something asks for its draft's box (the outbox's Edit, issue #157), with the
// caret at the end of `shownLength()` (what the box shows, which can be shorter than the draft).
// `beforeFocus` runs first, for a box that has to open (a thread's reply box).
export function useDraftFocus(key: string, input: RefObject<Focusable | null>, shownLength: () => number, beforeFocus?: () => void) {
  const [request, setRequest] = useState(0);
  const latest = useRef({ shownLength, beforeFocus });
  latest.current = { shownLength, beforeFocus };
  useEffect(() => watchDraftFocus(key, () => {
    latest.current.beforeFocus?.();
    // At once, while the tap is still the browser's user gesture (a phone's browser brings up the
    // keyboard only then); again once the text is in, for the caret.
    input.current?.focus?.();
    setRequest((n) => n + 1);
  }), [key, input]);
  useEffect(() => {
    if (!request) return;
    const node = input.current;
    if (!node) return;
    node.focus?.();
    const end = latest.current.shownLength();
    (node.setSelection ?? node.setSelectionRange)?.call(node, end, end);
  }, [request, input]);
}
