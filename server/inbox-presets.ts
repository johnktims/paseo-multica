// Saved inbox filters (issue #138) on this host, so they follow the user to every device that shows
// it: one small JSON file beside the local store, $PASEO_HOME/plugin-data/multica/inbox-presets.json
// (PASEO_MULTICA_DATA overrides the directory). Until the first save the host offers the starters.
// Writes go one at a time and replace the file atomically. The model is shared/inbox-presets.ts.
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { inboxPresetSchema, type InboxPreset } from "../shared/contracts.ts";
import { putPresets, STARTER_PRESETS } from "../shared/inbox-presets.ts";
import { dataDir } from "./local-store.ts";

export const presetsPath = (env: NodeJS.ProcessEnv = process.env) => join(dataDir(env), "inbox-presets.json");

// Keeps what parses: a damaged entry is dropped rather than failing every read.
export function parsePresets(text: string): InboxPreset[] {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return [...STARTER_PRESETS];
  }
  const list = (raw as { presets?: unknown } | null)?.presets;
  if (!Array.isArray(list)) return [...STARTER_PRESETS];
  return list.flatMap((item) => {
    const parsed = inboxPresetSchema.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  });
}

async function load(path: string): Promise<InboxPreset[]> {
  try {
    return parsePresets(await readFile(path, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return structuredClone([...STARTER_PRESETS]);
  }
}

let chain: Promise<unknown> = Promise.resolve();

export async function listPresets(): Promise<InboxPreset[]> {
  await chain.catch(() => {});
  return load(presetsPath());
}

export function putInboxPresets(incoming: readonly InboxPreset[]): Promise<InboxPreset[]> {
  const run = chain.then(async () => {
    const path = presetsPath();
    const next = putPresets(await load(path), incoming);
    await mkdir(join(path, ".."), { recursive: true });
    const temp = `${path}.${process.pid}.tmp`;
    await writeFile(temp, `${JSON.stringify({ version: 1, presets: next }, null, 2)}\n`);
    await rename(temp, path);
    return next;
  });
  chain = run.catch(() => {});
  return run;
}

