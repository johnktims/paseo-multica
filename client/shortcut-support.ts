// Whether this Paseo app can take the plugin's keyboard shortcuts. Actions, key bindings and their
// hooks arrived after 0.19.2; on 0.18.2–0.19.2 none of them exist, so the plugin registers nothing,
// calls no hook and draws no key hints. Pure, so it is tested with stand-in hosts.

export interface ShortcutHost {
  addAction?: unknown;
  addKeybinding?: unknown;
  addCommandCenterItem?: unknown;
}

export interface ShortcutSdk {
  useActionScope?: unknown;
  useActionHandler?: unknown;
}

export interface ShortcutUi {
  Shortcut?: unknown;
}

export interface ShortcutSupport {
  // addAction, addKeybinding and the hooks are all there.
  actions: boolean;
  // Command Center rows can name an action (same release as actions).
  commandCenter: boolean;
  // <Shortcut> draws key hints.
  hints: boolean;
}

const isFunction = (value: unknown) => typeof value === "function";
// A React component may be a function or an object (memo, forwardRef).
const isComponent = (value: unknown) => isFunction(value) || (typeof value === "object" && value !== null && "$$typeof" in value);

export function detectShortcutSupport(host: ShortcutHost, sdk: ShortcutSdk, ui: ShortcutUi): ShortcutSupport {
  const actions = isFunction(host.addAction) && isFunction(host.addKeybinding) && isFunction(sdk.useActionScope) && isFunction(sdk.useActionHandler);
  return {
    actions,
    commandCenter: actions && isFunction(host.addCommandCenterItem),
    hints: actions && isComponent(ui.Shortcut),
  };
}

export const NO_SHORTCUTS: ShortcutSupport = { actions: false, commandCenter: false, hints: false };
