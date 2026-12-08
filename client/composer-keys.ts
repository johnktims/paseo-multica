// What a key press in a comment box does, on a hardware keyboard: send it, or nothing (the field
// types the key). Pure, so it is tested; client/keyboard.tsx applies it.
//
// - Mod+Enter sends through Paseo's `send` action (rebindable in Settings → Shortcuts). The field
//   handles it itself only where Paseo has no actions (apps up to 0.19.2): `modEnter`.
// - With "Enter sends" on, Enter sends and Shift+Enter (or Alt+Enter) types a new line.
// - Never while an input method is composing (Japanese, Chinese, Korean...): Enter picks the
//   candidate there.

export interface ComposerKey {
  key: string;
  shiftKey?: boolean;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  isComposing?: boolean;
  keyCode?: number;
}

export interface ComposerKeyOptions {
  // "Enter sends (Shift+Enter for a new line)" is on.
  enterSends: boolean;
  // The field handles Mod+Enter itself (no Paseo action to do it).
  modEnter: boolean;
}

export function composing(event: ComposerKey): boolean {
  return Boolean(event.isComposing) || event.keyCode === 229 || event.key === "Process";
}

export function composerKeyAction(event: ComposerKey, options: ComposerKeyOptions): "send" | null {
  if (event.key !== "Enter" || composing(event)) return null;
  if (event.metaKey || event.ctrlKey) return options.modEnter && !event.altKey && !event.shiftKey ? "send" : null;
  if (event.shiftKey || event.altKey) return null;
  return options.enterSends ? "send" : null;
}
