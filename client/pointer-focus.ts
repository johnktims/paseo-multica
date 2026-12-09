// A browser keeps focus on whatever was clicked, and once a key is pressed (J in the inbox) it
// draws the heavy keyboard ring on that element. After a pointer press the element lets go of
// focus; a press from the keyboard (Enter or Space) keeps it, so tabbing along still shows where
// you are. No-ops where elements have no `blur` (phones).

interface PressEvent {
  type?: string;
  nativeEvent?: { type?: string } | null;
  currentTarget?: unknown;
}

const KEYBOARD_EVENTS = new Set(["keydown", "keyup", "keypress"]);

export function isKeyboardPress(event: PressEvent | null | undefined): boolean {
  const type = event?.nativeEvent?.type ?? event?.type;
  return type !== undefined && KEYBOARD_EVENTS.has(type);
}

export function blurAfterPointerPress(event: unknown): void {
  const press = event as PressEvent | null | undefined;
  if (!press || isKeyboardPress(press)) return;
  (press.currentTarget as { blur?(): void } | null | undefined)?.blur?.();
}
