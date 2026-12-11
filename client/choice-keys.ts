// The keyboard of a set of choices (issue #153, the snooze menu's of #151 made general): ↑ / ↓ (or
// ← / →) move, Home and End go to the ends, 1–n pick by number where the choices are numbered, Esc
// closes. Enter (and Space) pick the focused choice through its button. Pure, so the tests can run it.

export type ChoiceAction = { kind: "move"; to: number } | { kind: "pick"; index: number } | { kind: "close" } | null;

export interface ChoiceKey {
  key: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
}

// `numbered`: how many of the first choices 1–9 pick (0: none).
export function choiceKey(event: ChoiceKey, active: number, count: number, numbered = 0): ChoiceAction {
  if (event.metaKey || event.ctrlKey || event.altKey) return null;
  const key = event.key;
  if (key === "Escape") return { kind: "close" };
  if (count <= 0) return null;
  const wrap = (index: number) => ((index % count) + count) % count;
  if (key === "ArrowDown" || key === "ArrowRight") return { kind: "move", to: wrap(active + 1) };
  if (key === "ArrowUp" || key === "ArrowLeft") return { kind: "move", to: wrap(active - 1) };
  if (key === "Home") return { kind: "move", to: 0 };
  if (key === "End") return { kind: "move", to: count - 1 };
  if (/^[1-9]$/.test(key) && Number(key) <= Math.min(numbered, count)) return { kind: "pick", index: Number(key) - 1 };
  return null;
}

// Where focus starts: the current value, else the first choice.
export function startIndex(current: number): number {
  return current >= 0 ? current : 0;
}
