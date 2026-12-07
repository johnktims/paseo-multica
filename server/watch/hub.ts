// Fan-out of stream topics to every open subscription in this plugin process. The watcher and
// the mutation handlers publish here; each `multica.live` subscriber listens.

export interface LiveEvent {
  topics: string[];
  error?: string | null;
}

type Listener = (event: LiveEvent) => void;

const listeners = new Set<Listener>();
const sizeListeners = new Set<(size: number) => void>();

export function listen(listener: Listener): () => void {
  listeners.add(listener);
  for (const onSize of sizeListeners) onSize(listeners.size);
  return () => {
    if (!listeners.delete(listener)) return;
    for (const onSize of sizeListeners) onSize(listeners.size);
  };
}

export function subscriberCount(): number {
  return listeners.size;
}

export function onSubscriberCount(onSize: (size: number) => void): () => void {
  sizeListeners.add(onSize);
  return () => sizeListeners.delete(onSize);
}

export function send(event: LiveEvent): void {
  for (const listener of listeners) {
    try {
      listener(event);
    } catch (error) {
      console.error("[multica] live listener failed", error);
    }
  }
}

// For mutation handlers: tell every connected client what just changed.
export function publish(topics: string[]): void {
  if (topics.length > 0) send({ topics });
}
