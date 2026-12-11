// The props that make a comment box show mentions as "@Name" while its draft keeps Multica's
// `[@Name](mention://agent/<id>)` (issue #153, mention.ts): the shown text, the edit mapped back onto
// the draft, and the cursor put where a mention removed as a whole was.
import { useMemo, useState } from "react";
import { mentionDisplay, mentionEdit } from "./mention";

export function useMentionBox(draft: string, setDraft: (text: string) => void, latest: () => string) {
  const shown = useMemo(() => mentionDisplay(draft).text, [draft]);
  const [selection, setSelection] = useState<{ start: number; end: number } | undefined>(undefined);
  return {
    value: shown,
    onChangeText(next: string) {
      const edit = mentionEdit(latest(), next);
      setDraft(edit.text);
      setSelection(edit.caret === null ? undefined : { start: edit.caret, end: edit.caret });
    },
    // Set once after a whole mention went, then the box keeps its own cursor again.
    selection,
    onSelectionChange() {
      if (selection) setSelection(undefined);
    },
  };
}
