// The device's appearance setting (issue #103): Multica's colours or the Paseo theme's. One device
// store shared by every host's copy of the plugin, so a change applies on every screen at once.
import { appearanceSettings } from "../shared/contracts";
import { createDeviceStore } from "./device-store";
import type { PaletteSource } from "./palette";

const store = createDeviceStore(appearanceSettings, "paseo-plugin-multica.appearance.v1");

export function setMulticaTheme(on: boolean) {
  store.update((current) => ({ ...current, multicaTheme: on }));
}

export function useAppearance(): { multicaTheme: boolean; ready: boolean } {
  const { values, ready } = store.use();
  return { multicaTheme: values.multicaTheme, ready };
}

export function usePaletteSource(): PaletteSource {
  return useAppearance().multicaTheme ? "multica" : "paseo";
}
