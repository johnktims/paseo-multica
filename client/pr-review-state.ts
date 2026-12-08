// The review session on the Files tab: which lines are selected, what the docked composer is aimed
// at, comments sent but not yet seen back from GitHub, and the submit sheet. Pure, so it is tested.
import { selectLine, withSuggestion, type LineSelection, type PatchFile, type Side } from "../shared/pr-diff.ts";

export type ComposerTarget = { kind: "line"; selection: LineSelection } | { kind: "reply"; threadId: string; label: string };

export interface Draft {
  id: number;
  target: ComposerTarget;
  body: string;
  // Queued in the pending review (true) or posted at once.
  pending: boolean;
  status: "saving" | "failed";
  error: string | null;
}

export interface ReviewState {
  selection: LineSelection | null;
  // After a long press, the next tap extends the selection (a phone's shift-click).
  extending: boolean;
  composer: ComposerTarget | null;
  body: string;
  drafts: Draft[];
  sheet: boolean;
  nextId: number;
}

export const INITIAL_REVIEW: ReviewState = { selection: null, extending: false, composer: null, body: "", drafts: [], sheet: false, nextId: 1 };

export type ReviewAction =
  | { type: "tap"; file: PatchFile; side: Side; line: number; shift: boolean }
  | { type: "longPress"; file: PatchFile; side: Side; line: number }
  | { type: "reply"; threadId: string; label: string }
  | { type: "edit"; body: string }
  | { type: "suggest"; lines: string[] }
  | { type: "cancel" }
  | { type: "send"; pending: boolean }
  | { type: "sent"; id: number }
  | { type: "failed"; id: number; error: string }
  | { type: "dismissDraft"; id: number }
  | { type: "sheet"; open: boolean };

function aimAt(state: ReviewState, selection: LineSelection | null): ReviewState {
  return { ...state, selection, composer: selection ? { kind: "line", selection } : state.composer?.kind === "reply" ? state.composer : null };
}

export function reviewReducer(state: ReviewState, action: ReviewAction): ReviewState {
  switch (action.type) {
    case "tap": {
      const extend = action.shift || state.extending;
      return { ...aimAt(state, selectLine(state.selection, action.file, { side: action.side, line: action.line }, extend)), extending: false };
    }
    case "longPress": {
      const selection = selectLine(null, action.file, { side: action.side, line: action.line }, false);
      return { ...aimAt(state, selection), extending: true };
    }
    case "reply":
      return { ...state, selection: null, extending: false, composer: { kind: "reply", threadId: action.threadId, label: action.label } };
    case "edit":
      return { ...state, body: action.body };
    case "suggest":
      return { ...state, body: withSuggestion(state.body, action.lines) };
    case "cancel":
      return { ...state, selection: null, extending: false, composer: null, body: "" };
    case "send": {
      if (!state.composer || !state.body.trim()) return state;
      if (action.pending && savingReview(state.drafts)) return state;
      const draft: Draft = { id: state.nextId, target: state.composer, body: state.body, pending: action.pending && state.composer.kind === "line", status: "saving", error: null };
      return { ...state, selection: null, extending: false, composer: null, body: "", drafts: [...state.drafts, draft], nextId: state.nextId + 1 };
    }
    case "sent":
      return { ...state, drafts: state.drafts.filter((d) => d.id !== action.id) };
    case "failed": {
      const draft = state.drafts.find((d) => d.id === action.id);
      if (!draft) return state;
      const drafts = state.drafts.map((d) => (d.id === action.id ? { ...d, status: "failed" as const, error: action.error } : d));
      // Put the text back in the composer, unless something new is being written there.
      if (state.composer || state.body.trim()) return { ...state, drafts };
      return {
        ...state,
        drafts: drafts.filter((d) => d.id !== action.id),
        composer: draft.target,
        selection: draft.target.kind === "line" ? draft.target.selection : null,
        body: draft.body,
      };
    }
    case "dismissDraft":
      return { ...state, drafts: state.drafts.filter((d) => d.id !== action.id) };
    case "sheet":
      return { ...state, sheet: action.open };
  }
}

// What the composer's header says.
export function composerLabel(target: ComposerTarget): string {
  if (target.kind === "reply") return `Reply to ${target.label}`;
  const { selection } = target;
  const name = selection.path.split("/").pop();
  const side = selection.side === "LEFT" ? " (old)" : "";
  return selection.start === selection.end ? `${name}:${selection.start}${side}` : `${name}:${selection.start}–${selection.end}${side}`;
}

// How many comments the pending review will carry: what GitHub has plus what is still saving.
// A queued comment is still on its way to the pending review. Finishing now would submit (or start)
// a review without it, and starting a second review would race the first: both wait for it.
export function savingReview(drafts: readonly Draft[]): boolean {
  return drafts.some((d) => d.pending && d.status === "saving");
}

export function pendingCount(serverCount: number, drafts: Draft[]): number {
  return serverCount + drafts.filter((d) => d.pending && d.status === "saving").length;
}
