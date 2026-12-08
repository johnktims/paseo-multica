// The command prompt's per-device history and quick chips (issue #62). Stored on this device only.
import { commandPrefsSettings, type CommandPrefs } from "../shared/contracts";
import { createDeviceStore } from "./device-store";

const store = createDeviceStore(commandPrefsSettings, "paseo-plugin-multica.command-prompt.v1");

export function updateCommandPrefs(change: (current: CommandPrefs) => CommandPrefs) {
  store.update(change);
}

export function useCommandPrefs(): { prefs: CommandPrefs; ready: boolean } {
  const { values, ready } = store.use();
  return { prefs: values, ready };
}
