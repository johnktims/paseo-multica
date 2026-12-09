// A text box's text kept as a draft (drafts.ts): it survives leaving the screen, and the outbox's
// Edit can put a comment back in it. `latest` reads the text as of the last keystroke, before React
// re-renders, so a send that clears the box can't run twice on the same text.
import { useEffect, useRef, useState } from "react";
import { readDraft, watchDraft, writeDraft } from "./drafts";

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
