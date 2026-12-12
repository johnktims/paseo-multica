// What a key press in a comment box does, on a hardware keyboard: send it, pick the highlighted
// mention, or nothing (the field types the key). Pure, so it is tested; client/keyboard.tsx applies it.
//
// - The setting "Send messages with" (issue #121): "Follow Paseo" (the default), "Enter" or
//   "Cmd/Ctrl+Enter". Paseo does not expose its own send key to plugins (the SDK has no preferences
//   surface), so "Follow Paseo" is Paseo's default: Enter sends.
// - Enter sends: Enter sends, Shift+Enter (or Alt+Enter) types a new line, Mod+Enter also sends.
// - Mod+Enter sends: Enter types a new line.
// - Mod+Enter sends through Paseo's `send` action (rebindable in Settings → Shortcuts). The field
//   handles it itself only where Paseo has no actions (apps up to 0.19.2): `modEnter`.
// - Never while an input method is composing (Japanese, Chinese, Korean...): Enter picks the
//   candidate there. Nor while a popup (the mention suggestions) is open: Enter picks there.

export type SendKeySetting = "paseo" | "enter" | "mod-enter";

export const SEND_KEY_OPTIONS: readonly { label: string; value: SendKeySetting }[] = [
  { label: "Follow Paseo (Enter sends)", value: "paseo" },
  { label: "Enter", value: "enter" },
  { label: "Cmd/Ctrl+Enter", value: "mod-enter" },
];

// What the device has stored. `enterSends` is the setting before issue #121, whose default was
// false: a stored false is that default as often as a choice (the two can't be told apart), so only
// a switch that was turned on counts (issue #184). Cmd/Ctrl+Enter is chosen with `sendKey`.
export interface StoredSendKey {
  sendKey?: SendKeySetting | undefined;
  enterSends?: boolean | undefined;
}

export function resolveSendKey(stored: StoredSendKey): SendKeySetting {
  if (stored.sendKey) return stored.sendKey;
  if (stored.enterSends === true) return "enter";
  return "paseo";
}

// Whether a plain Enter sends, for a setting. Paseo's own preference is not readable by a plugin, so
// "Follow Paseo" is Paseo's default.
export function enterSendsFor(setting: SendKeySetting): boolean {
  return setting !== "mod-enter";
}

// The hint a comment box shows in its placeholder: the key that sends right now.
export function sendKeyHint(setting: SendKeySetting, mac: boolean): string {
  const mod = mac ? "Cmd" : "Ctrl";
  return enterSendsFor(setting) ? "Enter to send" : `${mod}+Enter to send`;
}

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
  // A plain Enter sends (see enterSendsFor).
  enterSends: boolean;
  // The field handles Mod+Enter itself (no Paseo action to do it).
  modEnter: boolean;
  // A popup (the mention suggestions) is open: a plain Enter picks from it.
  popup?: boolean;
}

export function composing(event: ComposerKey): boolean {
  return Boolean(event.isComposing) || event.keyCode === 229 || event.key === "Process";
}

export function composerKeyAction(event: ComposerKey, options: ComposerKeyOptions): "send" | "pick" | null {
  if (event.key !== "Enter" || composing(event)) return null;
  if (event.metaKey || event.ctrlKey) return options.modEnter && !event.altKey && !event.shiftKey ? "send" : null;
  if (event.shiftKey || event.altKey) return null;
  if (options.popup) return "pick";
  return options.enterSends ? "send" : null;
}
