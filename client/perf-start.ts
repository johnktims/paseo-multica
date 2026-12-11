// Imported first by index.client.tsx, so this runs before any other module of the plugin: the moment
// Paseo starts evaluating the plugin's bundle (scripts/perf.mjs, issue #135).
import { perfMark } from "./perf";

perfMark("pluginEvalStart");
