// Keeps the composers' pending images (pending-images.ts) and stages them on their host.
import { useEffect, useState } from "react";
import { attachmentStageRpc, type StagedFile } from "../shared/contracts";
import type { Source } from "./source-key";
import { refusal, stageError, type PendingImage, type PickedImage } from "./pending-images";
import { callOn } from "./source";

interface Shared {
  lists: Map<string, PendingImage[]>;
  bytes: Map<string, PickedImage>;
  // Thumbnails of staged files, so Edit can show an image put back.
  previews: Map<string, string>;
  listeners: Map<string, Set<() => void>>;
  counter: number;
}

const KEY = Symbol.for("paseo-plugin-multica.pending-images.v1");

function shared(): Shared {
  const scope = globalThis as unknown as Record<symbol, Shared | undefined>;
  return (scope[KEY] ??= { lists: new Map(), bytes: new Map(), previews: new Map(), listeners: new Map(), counter: 0 });
}

export function pendingImages(draftKey: string): PendingImage[] {
  return shared().lists.get(draftKey) ?? EMPTY;
}
const EMPTY: PendingImage[] = [];

function set(draftKey: string, next: PendingImage[]) {
  const state = shared();
  if (next.length) state.lists.set(draftKey, next);
  else state.lists.delete(draftKey);
  for (const listener of [...(state.listeners.get(draftKey) ?? [])]) listener();
}

function edit(draftKey: string, key: string, change: (image: PendingImage) => PendingImage) {
  set(draftKey, pendingImages(draftKey).map((image) => (image.key === key ? change(image) : image)));
}

export function usePendingImages(draftKey: string): PendingImage[] {
  const [, render] = useState(0);
  useEffect(() => {
    const state = shared();
    const listeners = state.listeners.get(draftKey) ?? new Set();
    const listener = () => render((n) => n + 1);
    listeners.add(listener);
    state.listeners.set(draftKey, listeners);
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0) state.listeners.delete(draftKey);
    };
  }, [draftKey]);
  return pendingImages(draftKey);
}

// Adds what was picked or pasted, and stages each on the source's host. Returns the refusals.
export function addImages(draftKey: string, source: Source, hostName: string, picked: PickedImage[]): string[] {
  const state = shared();
  const refused: string[] = [];
  for (const image of picked) {
    const reason = refusal(image, pendingImages(draftKey).length);
    if (reason) {
      refused.push(reason);
      continue;
    }
    const key = `img-${Date.now().toString(36)}-${(state.counter += 1)}`;
    state.bytes.set(key, image);
    set(draftKey, [...pendingImages(draftKey), { key, name: image.name || "image", size: image.size, contentType: image.type, preview: `data:${image.type};base64,${image.data}`, state: "staging", error: null, staged: null }]);
    void stage(draftKey, source, hostName, key);
  }
  return refused;
}

async function stage(draftKey: string, source: Source, hostName: string, key: string) {
  const state = shared();
  const image = state.bytes.get(key);
  if (!image) return;
  edit(draftKey, key, (item) => ({ ...item, state: "staging", error: null }));
  try {
    const staged = await callOn(source, attachmentStageRpc, { name: image.name || "image", contentType: image.type, data: image.data });
    if (!pendingImages(draftKey).some((item) => item.key === key)) return;
    state.previews.set(staged.id, `data:${image.type};base64,${image.data}`);
    state.bytes.delete(key);
    edit(draftKey, key, (item) => ({ ...item, state: "ready", staged, name: staged.name, contentType: staged.contentType }));
  } catch (error) {
    edit(draftKey, key, (item) => ({ ...item, state: "failed", error: stageError((error as Error).message ?? String(error), hostName) }));
  }
}

export function retryImage(draftKey: string, source: Source, hostName: string, key: string) {
  void stage(draftKey, source, hostName, key);
}

export function removeImage(draftKey: string, key: string) {
  const state = shared();
  state.bytes.delete(key);
  const gone = pendingImages(draftKey).find((image) => image.key === key);
  if (gone?.staged) state.previews.delete(gone.staged.id);
  set(draftKey, pendingImages(draftKey).filter((image) => image.key !== key));
}

// The message went (or was dropped): its thumbnails are no longer needed here.
export function releasePreviews(ids: readonly string[]) {
  const state = shared();
  for (const id of ids) state.previews.delete(id);
}

// Send took them: the box is empty again.
export function clearImages(draftKey: string) {
  set(draftKey, []);
}

// Edit put a message back: its images return to the box, already on the host.
export function restoreImages(draftKey: string, files: readonly StagedFile[]) {
  const state = shared();
  const kept = pendingImages(draftKey);
  const back = files
    .filter((file) => !kept.some((image) => image.staged?.id === file.id))
    .map((file): PendingImage => ({ key: `img-${file.id}`, name: file.name, size: file.size, contentType: file.contentType, preview: state.previews.get(file.id) ?? null, state: "ready", error: null, staged: file }));
  if (back.length) set(draftKey, [...kept, ...back]);
}

export function previewOf(stagedId: string): string | null {
  return shared().previews.get(stagedId) ?? null;
}
