import assert from "node:assert/strict";
import { test } from "node:test";
import { Watcher } from "./watcher.ts";

// Manual clock: `advance` runs due timers in order, letting each poll's promises settle.
function clock() {
  let now = 0;
  let nextId = 1;
  const timers = new Map<number, { at: number; run: () => void }>();
  return {
    timers: {
      set(run: () => void, ms: number) {
        const id = nextId++;
        timers.set(id, { at: now + ms, run });
        return id;
      },
      clear(handle: unknown) {
        timers.delete(handle as number);
      },
      now: () => now,
    },
    pending: () => [...timers.values()].map((timer) => timer.at - now).sort((a, b) => a - b),
    async advance(ms: number) {
      const end = now + ms;
      const flush = async () => {
        for (let i = 0; i < 10; i++) await Promise.resolve();
      };
      await flush();
      for (;;) {
        const due = [...timers.entries()].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        now = due[1].at;
        due[1].run();
        await flush();
      }
      now = end;
    },
  };
}

test("polls right away, then at the slow pace, and at the fast pace while subscribed", async () => {
  const time = clock();
  const polls: number[] = [];
  const watcher = new Watcher<number>({
    poll: async () => (polls.push(time.timers.now()), polls.length),
    onSnapshot: () => {},
    onError: () => {},
    timers: time.timers,
  });
  watcher.start();
  await time.advance(0);
  assert.deepEqual(polls, [0]);
  await time.advance(60_000);
  assert.deepEqual(polls, [0, 60_000]);
  watcher.setFast(true);
  await time.advance(1_000);
  assert.deepEqual(polls, [0, 60_000, 61_000], "a new subscriber gets a poll soon");
  await time.advance(20_000);
  assert.deepEqual(polls, [0, 60_000, 61_000, 71_000, 81_000]);
  watcher.stop();
  await time.advance(120_000);
  assert.equal(polls.length, 5);
  assert.deepEqual(time.pending(), []);
});

test("passes the previous snapshot along, starting from null", async () => {
  const time = clock();
  const seen: [number | null, number][] = [];
  let n = 0;
  const watcher = new Watcher<number>({ poll: async () => ++n, onSnapshot: (a, b) => void seen.push([a, b]), onError: () => {}, timers: time.timers });
  watcher.start();
  await time.advance(120_000);
  assert.deepEqual(seen, [[null, 1], [1, 2], [2, 3]]);
  watcher.stop();
});

test("never overlaps polls", async () => {
  const time = clock();
  let inFlight = 0;
  let most = 0;
  let release: () => void = () => {};
  const watcher = new Watcher<number>({
    poll: () => {
      inFlight++;
      most = Math.max(most, inFlight);
      return new Promise((done) => (release = () => (inFlight--, done(1))));
    },
    onSnapshot: () => {},
    onError: () => {},
    timers: time.timers,
  });
  watcher.start();
  await time.advance(0);
  watcher.setFast(true);
  await time.advance(60_000);
  assert.equal(most, 1);
  assert.deepEqual(time.pending(), [], "nothing is scheduled while a poll runs");
  release();
  await time.advance(0);
  assert.deepEqual(time.pending(), [10_000]);
  watcher.stop();
});

test("backs off after failures, reports the error once, and recovers", async () => {
  const time = clock();
  const errors: (string | null)[] = [];
  let failing = true;
  const polls: number[] = [];
  const watcher = new Watcher<number>({
    poll: async () => {
      polls.push(time.timers.now());
      if (failing) throw new Error("multica inbox list failed: offline");
      return 1;
    },
    onSnapshot: () => {},
    onError: (message) => void errors.push(message),
    timers: time.timers,
    fastMs: 10_000,
    maxBackoffMs: 60_000,
  });
  watcher.setFast(true);
  watcher.start();
  await time.advance(0);
  await time.advance(20_000 + 40_000 + 60_000);
  assert.deepEqual(polls, [0, 20_000, 60_000, 120_000]);
  assert.deepEqual(errors, ["multica inbox list failed: offline"]);
  assert.equal(watcher.lastError?.message, "multica inbox list failed: offline");
  failing = false;
  await time.advance(60_000);
  assert.deepEqual(errors, ["multica inbox list failed: offline", null]);
  assert.equal(watcher.lastError, null);
  assert.deepEqual(time.pending(), [10_000]);
  watcher.stop();
});

test("while the stream is up the poll is a slow consistency check; down, the fast pace is back at once", async () => {
  const time = clock();
  const polls: number[] = [];
  const watcher = new Watcher<number>({ poll: async () => (polls.push(time.timers.now()), polls.length), onSnapshot: () => {}, onError: () => {}, timers: time.timers });
  watcher.start();
  watcher.setFast(true);
  await time.advance(0);
  watcher.setStreaming(true);
  await time.advance(1_000);
  assert.deepEqual(polls, [0, 1_000], "one resync poll when the stream comes up");
  await time.advance(59_999);
  assert.equal(polls.length, 2);
  await time.advance(1);
  assert.deepEqual(polls, [0, 1_000, 61_000], "then every 60 s");
  watcher.setStreaming(false);
  await time.advance(1_000);
  await time.advance(10_000);
  assert.deepEqual(polls, [0, 1_000, 61_000, 62_000, 72_000], "down: a poll at once, then every 10 s");
  watcher.stop();
});

test("refreshes run one at a time with the polls and compare against the latest snapshot", async () => {
  const time = clock();
  const seen: [number | null, number][] = [];
  let release!: () => void;
  let polls = 0;
  const watcher = new Watcher<number>({
    poll: async () => {
      polls += 1;
      if (polls === 2) await new Promise<void>((resolve) => (release = resolve));
      return polls * 10;
    },
    onSnapshot: (previous, next) => void seen.push([previous, next]),
    onError: () => {},
    timers: time.timers,
  });
  // Before the first poll a refresh does nothing (that poll will see the change).
  await watcher.refresh(async (previous) => previous + 1);
  watcher.start();
  await time.advance(0);
  assert.deepEqual(seen, [[null, 10]]);
  await time.advance(60_000);
  // A poll is in flight: the refresh waits for it.
  const refreshed = watcher.refresh(async (previous) => previous + 1);
  await time.advance(0);
  assert.equal(seen.length, 1);
  release();
  await refreshed;
  assert.deepEqual(seen, [[null, 10], [10, 20], [20, 21]]);
  // No change: nothing is announced.
  await watcher.refresh(() => null);
  assert.equal(seen.length, 3);
  watcher.stop();
});

test("the stream coming back ends a poll's failure backoff at once", async () => {
  const time = clock();
  let fail = true;
  const errors: (string | null)[] = [];
  const watcher = new Watcher<number>({
    poll: async () => {
      if (fail) throw new Error("timed out");
      return 1;
    },
    onSnapshot: () => {},
    onError: (message) => void errors.push(message),
    timers: time.timers,
  });
  watcher.start();
  await time.advance(0);
  assert.deepEqual(errors, ["timed out"]);
  fail = false;
  watcher.setStreaming(true);
  await time.advance(1_000);
  assert.deepEqual(errors, ["timed out", null], "recovered within a second, not after the 2-minute backoff");
  watcher.stop();
});
