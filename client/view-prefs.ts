// The device's view settings (shared by every host's installation of this plugin on the device),
// with local edits applied at once and saved shortly after.
import { useCallback } from "react";
import { viewSettings, type ViewPrefs, type ViewSettings } from "../shared/contracts";
import { createDeviceStore } from "./device-store";
import { applyChange, prefsFor } from "./view-prefs-model";
import { sourceKey, useSource } from "./source";

// The key carries a version: a copy with a different queue shape keeps its own.
const store = createDeviceStore(viewSettings, "paseo-plugin-multica.view-settings.v1");

export function updateViewSettings(change: (current: ViewSettings) => ViewSettings) {
  store.update(change);
}

export function useViewSettings(): { settings: ViewSettings; ready: boolean } {
  const { values, ready } = store.use();
  return { settings: values, ready };
}

// The surrounding source's view: its board selection, filters and last ticket.
export function useViewPrefs(): { prefs: ViewPrefs; ready: boolean } {
  const source = sourceKey(useSource());
  const { settings, ready } = useViewSettings();
  return { prefs: prefsFor(settings, source), ready };
}

export function useUpdateViewPrefs(): (change: Partial<ViewPrefs>) => void {
  const source = sourceKey(useSource());
  return useCallback((change: Partial<ViewPrefs>) => updateViewSettings((current) => applyChange(current, source, change)), [source]);
}
