// Fan-out of stream topics to the open subscriptions in this plugin process, per connection (see
// server/connection.ts): a change in one Multica instance only reaches the clients watching it.
// The watchers and the mutation handlers publish here; each `multica.live` subscriber listens.
import { connectionKey } from "../connection.ts";

export interface LiveEvent {
  topics: string[];
  error?: string | null;
  // Multica's event stream for this connection is up (true) or down (false); issue #134.
  stream?: boolean;
}

type Listener = (event: LiveEvent) => void;

const listeners = new Map<string, Set<Listener>>();
const sizeListeners = new Set<(key: string, size: number) => void>();

function changed(key: string) {
  const size = subscriberCount(key);
  for (const onSize of sizeListeners) onSize(key, size);
}

export function listen(key: string, listener: Listener): () => void {
  let set = listeners.get(key);
  if (!set) listeners.set(key, (set = new Set()));
  set.add(listener);
  changed(key);
  return () => {
    if (!set.delete(listener)) return;
    if (set.size === 0) listeners.delete(key);
    changed(key);
  };
}

export function subscriberCount(key: string): number {
  return listeners.get(key)?.size ?? 0;
}

export function onSubscriberCount(onSize: (key: string, size: number) => void): () => void {
  sizeListeners.add(onSize);
  return () => sizeListeners.delete(onSize);
}

export function send(key: string, event: LiveEvent): void {
  for (const listener of listeners.get(key) ?? []) {
    try {
      listener(event);
    } catch (error) {
      console.error("[multica] live listener failed", error);
    }
  }
}

// For mutation handlers: tell every client watching the current connection what just changed.
export function publish(topics: string[]): void {
  if (topics.length > 0) send(connectionKey(), { topics });
}
