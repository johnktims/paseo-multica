// Device settings edited from several places at once (each host's installation of the plugin has
// its own copy of this module, and all of them write the same device settings). Edits are kept as
// change functions, not as a finished object: shown at once over whatever is loaded, written only
// once the settings have loaded, and on a revision conflict replayed over the newer values, so
// neither another installation's save nor the defaults shown while loading overwrite anything.
// Pure apart from the injected settings, so it is tested.

export type Change<T> = (current: T) => T;

export type Loaded<T> = { status: "ready"; values: T; revision: string } | { status: "loading" | "invalid" | "error" };

export interface SettingsPort<T> {
  read(): Loaded<T>;
  save(values: T, revision: string): Promise<boolean>;
  reload(): Promise<void>;
}

export function enqueueChange<T>(queue: ChangeQueue<T>, change: Change<T>, settings: Loaded<T>): boolean {
  // While loading, the defaults cannot tell us what the saved values will need.
  if (settings.status === "ready") {
    const current = queue.view(settings);
    if (change(current) === current) return false;
  }
  // Another host may have created this shared queue with an older plugin version.
  queue.push(change);
  return true;
}

export class ChangeQueue<T> {
  private changes: Change<T>[] = [];
  private saving = false;
  private readonly defaults: T;

  constructor(defaults: T) {
    this.defaults = defaults;
  }

  get pending(): boolean {
    return this.changes.length > 0;
  }

  push(change: Change<T>): void {
    this.changes.push(change);
  }

  // What to show: the queued edits over the loaded values (or, until they load, the defaults).
  view(settings: Loaded<T>): T {
    const base = settings.status === "ready" ? settings.values : this.defaults;
    return this.changes.reduce((current, change) => change(current), base);
  }

  // Writes the queued edits over the latest values. Returns "wait" while the settings aren't loaded
  // (nothing is written), "retry" after a conflict (reloaded; call again), "done" otherwise.
  async flush(port: SettingsPort<T>): Promise<"done" | "wait" | "retry"> {
    if (this.changes.length === 0 || this.saving) return "done";
    const settings = port.read();
    if (settings.status !== "ready") return "wait";
    const batch = this.changes.length;
    const values = this.changes.reduce((current, change) => change(current), settings.values);
    this.saving = true;
    try {
      if (!(await port.save(values, settings.revision))) {
        await port.reload();
        return "retry";
      }
      // Edits made while saving stay queued for the next flush.
      this.changes = this.changes.slice(batch);
      return "done";
    } finally {
      this.saving = false;
    }
  }
}
