// Keyboard shortcuts on the Paseo app: registration from the table in client/shortcuts.ts, and
// hooks that are safe on every supported app.
//
// Paseo apps newer than 0.19.2 have `client.addAction`, `addKeybinding`, `useActionScope`,
// `useActionHandler` and `<Shortcut>`. Older ones (0.18.2–0.19.2) have none of them. The plugin finds
// out once, when it loads (`registerShortcuts`), and on an older app registers nothing, calls no
// Paseo hook and draws no key hint, so the screens behave as before. The decision never changes
// while the plugin runs, so the hooks below call Paseo's hooks either always or never.
//
// The SDK modules are read through local shapes rather than their 0.20 types, so this compiles
// against the oldest SDK the plugin supports too (npm run compat).
import * as sdkClient from "@getpaseo/plugin/client";
import * as sdkUi from "@getpaseo/plugin/client/ui";
import type { PluginOpenScreenInput } from "@getpaseo/plugin/client";
import type { PluginTheme } from "@getpaseo/plugin";
import { createContext, useContext, type ComponentType } from "react";
import { Text } from "react-native";
import { enterSendsFor } from "./composer-keys";
import { useSendKey } from "./send-key";
import { paletteOf } from "./palette";
import { font, radii, space } from "./tokens";
import { SHORTCUTS, type ShortcutDef, type ShortcutRun, type ShortcutScope } from "./shortcuts";
import { detectShortcutSupport, NO_SHORTCUTS, type ShortcutHost, type ShortcutSupport } from "./shortcut-support";

// An active scope, from useActionScope. Opaque.
export interface ShortcutScopeHandle {
  readonly __multicaScope?: never;
}

type ActionHandler = (event: { action: string }) => void | { handled: false } | Promise<void>;

interface ShortcutHooks {
  useActionScope(name: string, options?: { active?: boolean }): ShortcutScopeHandle | null;
  useActionHandler(action: string, handler: ActionHandler, options?: { enabled?: boolean; scope?: ShortcutScopeHandle | null }): void;
}

interface CommandContext {
  openScreen(input: PluginOpenScreenInput): void;
}

interface ActionHost {
  addAction(contribution: { id: string; title: string; icon?: string; context: "global"; run?(context: CommandContext): void }): () => void;
  addKeybinding(contribution: { action: string; combo: string; when?: { scope: string } }): () => void;
  addCommandCenterItem(contribution: { id: string; action: string; keywords?: string[] }): () => void;
}

const hooks = sdkClient as unknown as Partial<ShortcutHooks>;
const ui = sdkUi as unknown as { Shortcut?: ComponentType<{ action: string }> };

let support: ShortcutSupport = NO_SHORTCUTS;

// What this app supports, as decided when the plugin loaded.
export function shortcutSupport(): ShortcutSupport {
  return support;
}

// What the actions with a `run` do when no screen takes them (the Command Center, or the keys on a
// screen that doesn't handle them). Supplied by index.client.tsx.
export interface ShortcutRunners {
  open(context: CommandContext, run: ShortcutRun): void;
}

// Adds every action, its keys and its Command Center row. On an app without actions, adds nothing.
// If the app refuses one (a future rule), everything added is taken back and the plugin carries on
// without shortcuts.
export function registerShortcuts(client: unknown, runners: ShortcutRunners): () => void {
  const host = client as ShortcutHost & Partial<ActionHost>;
  const detected = detectShortcutSupport(host, hooks, ui);
  if (!detected.actions) {
    support = NO_SHORTCUTS;
    return () => {};
  }
  const actionHost = host as ActionHost;
  const cleanups: (() => void)[] = [];
  try {
    for (const item of SHORTCUTS) {
      const run = item.run;
      cleanups.push(
        actionHost.addAction({
          id: item.id,
          title: item.title,
          ...(item.icon ? { icon: item.icon } : {}),
          context: "global",
          ...(run ? { run: (context: CommandContext) => runners.open(context, run) } : {}),
        }),
      );
      // A global key has no scope: Paseo takes it on any screen.
      if (item.combo) cleanups.push(actionHost.addKeybinding({ action: item.id, combo: item.combo, ...(item.scope === "global" ? {} : { when: { scope: item.scope } }) }));
      if (item.commandCenter && detected.commandCenter) cleanups.push(actionHost.addCommandCenterItem({ id: item.id.replace(/\./g, "-"), action: item.id, ...(item.keywords ? { keywords: item.keywords } : {}) }));
    }
  } catch (error) {
    for (const cleanup of cleanups.reverse()) cleanup();
    support = NO_SHORTCUTS;
    console.warn(`multica: keyboard shortcuts are off: ${(error as Error).message}`);
    return () => {};
  }
  support = detected;
  return () => {
    for (const cleanup of cleanups.reverse()) cleanup();
  };
}

// --- Hooks ------------------------------------------------------------------------------------------

// Activates a scope (see client/shortcuts.ts) while `active`. Null on an app without shortcuts.
export function useShortcutScope(name: ShortcutScope, active = true): ShortcutScopeHandle | null {
  if (!support.actions) return null;
  return hooks.useActionScope!(name, { active });
}

// Runs `handler` for the action while the component is mounted (and `enabled`, and `scope` active
// when given). Returning false leaves the key to the next handler, then to the action's `run`.
export function useShortcut(id: string, handler: () => void | boolean, options: { enabled?: boolean; scope?: ShortcutScopeHandle | null } = {}): void {
  if (!support.actions) return;
  hooks.useActionHandler!(id, () => (handler() === false ? { handled: false } : undefined), {
    enabled: options.enabled ?? true,
    ...(options.scope !== undefined ? { scope: options.scope } : {}),
  });
}

// --- Layout ------------------------------------------------------------------------------------------

// True on a phone layout, and wherever the layout is unknown (a phone sheet renders outside the
// screen's tree). Key hints and "Enter sends" stay off there.
export const CompactKeysContext = createContext(true);

export function useCompactKeys(): boolean {
  return useContext(CompactKeysContext);
}

// The action's keys as Paseo draws them, with the user's changes. Nothing on a phone layout, on a
// device without a hardware keyboard, or on an app without shortcuts.
export function KeyHint({ action, theme, onPrimary }: { action: string; theme?: PluginTheme; onPrimary?: boolean }) {
  const compact = useCompactKeys();
  const sendKey = useSendKey();
  if (!support.hints || compact || !ui.Shortcut) return null;
  // The Send button's hint names the key that sends: Paseo draws Mod+Enter, the key of the `send`
  // action, so with Enter sending the plugin draws that badge itself (issue #121).
  if (action === "send" && enterSendsFor(sendKey) && theme) {
    const colors = paletteOf(theme);
    return (
      <Text accessibilityLabel="Enter sends" style={{ ...font.caption, color: onPrimary ? colors.primaryText : colors.textMuted, borderWidth: 1, borderColor: onPrimary ? colors.primaryText : colors.border, borderRadius: radii.sm, paddingHorizontal: space[1] }}>
        Enter
      </Text>
    );
  }
  const Shortcut = ui.Shortcut;
  return <Shortcut action={action} />;
}

export type { ShortcutDef };
