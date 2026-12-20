import assert from "node:assert/strict";
import { test } from "node:test";
import { ChangeQueue, type Loaded, type SettingsPort } from "./settings-queue.ts";

type S = { hosts: string; last: string | null; view: string };
const DEFAULTS: S = { hosts: "all", last: null, view: "all" };

// A settings store shared by two installations, with revisions like Paseo's.
function store(initial: Loaded<S>) {
  let state = initial;
  const port = (): SettingsPort<S> & { stale: Loaded<S> } => {
    const mine = { stale: state };
    return {
      get stale() {
        return mine.stale;
      },
      read: () => mine.stale,
      async save(values, revision) {
        if (state.status !== "ready" || state.revision !== revision) return false;
        state = { status: "ready", values, revision: String(Number(revision) + 1) };
        mine.stale = state;
        return true;
      },
      async reload() {
        mine.stale = state;
      },
    };
  };
  return { port, get: () => state, set: (next: Loaded<S>) => (state = next) };
}

test("an edit made while loading waits, then lands on the loaded values, not the defaults", async () => {
  const shared = store({ status: "loading" });
  const port = shared.port();
  const queue = new ChangeQueue(DEFAULTS);
  queue.push((current) => ({ ...current, last: "LUM-1" }), port.read());
  assert.deepEqual(queue.view(port.read()), { ...DEFAULTS, last: "LUM-1" });
  assert.equal(await queue.flush(port), "wait");
  shared.set({ status: "ready", values: { hosts: "laptop", last: null, view: "mine" }, revision: "1" });
  await port.reload();
  assert.equal(await queue.flush(port), "done");
  assert.deepEqual(shared.get(), { status: "ready", values: { hosts: "laptop", last: "LUM-1", view: "mine" }, revision: "2" });
  assert.equal(queue.pending, false);
});

test("invalid or failed settings are never overwritten", async () => {
  for (const status of ["invalid", "error"] as const) {
    const queue = new ChangeQueue(DEFAULTS);
    const port = store({ status }).port();
    queue.push((current) => ({ ...current, view: "mine" }), port.read());
    assert.equal(await queue.flush(port), "wait");
  }
});

test("on a conflict the edits are replayed over the other installation's save", async () => {
  const shared = store({ status: "ready", values: DEFAULTS, revision: "1" });
  const mine = shared.port();
  const theirs = shared.port();
  const queue = new ChangeQueue(DEFAULTS);
  queue.push((current) => ({ ...current, last: "LUM-2" }), mine.read());
  // The other installation saves first, from the same revision.
  assert.equal(await theirs.save({ ...DEFAULTS, hosts: "build-box" }, "1"), true);
  assert.equal(await queue.flush(mine), "retry");
  assert.equal(await queue.flush(mine), "done");
  assert.deepEqual(shared.get().status === "ready" && shared.get(), { status: "ready", values: { hosts: "build-box", last: "LUM-2", view: "all" }, revision: "3" });
});

const setView = (view: string) => (current: S) => current.view === view ? current : { ...current, view };

test("loaded no-op edits are skipped against both saved and pending settings", async () => {
  const port = store({ status: "ready", values: DEFAULTS, revision: "1" }).port();
  const queue = new ChangeQueue(DEFAULTS);
  assert.equal(queue.push(setView("all"), port.read()), false);
  assert.equal(queue.pending, false);
  assert.equal(queue.push(setView("mine"), port.read()), true);
  assert.equal(queue.push(setView("mine"), port.read()), false);
  assert.equal(await queue.flush(port), "done");
  assert.deepEqual(port.read(), { status: "ready", values: { ...DEFAULTS, view: "mine" }, revision: "2" });
});

test("an edit matching the defaults can still change the settings once they load", async () => {
  const shared = store({ status: "loading" });
  const port = shared.port();
  const queue = new ChangeQueue(DEFAULTS);
  assert.equal(queue.push(setView("all"), port.read()), true);
  shared.set({ status: "ready", values: { ...DEFAULTS, view: "mine" }, revision: "1" });
  await port.reload();
  assert.equal(await queue.flush(port), "done");
  assert.deepEqual(shared.get(), { status: "ready", values: DEFAULTS, revision: "2" });
});
