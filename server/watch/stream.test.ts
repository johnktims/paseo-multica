import assert from "node:assert/strict";
import { test } from "node:test";
import { MulticaStream, type SocketLike } from "./stream.ts";
import type { StreamFrame } from "./stream-events.ts";

// Manual clock, as in watcher.test.ts.
function clock() {
  let now = 0;
  let nextId = 1;
  const timers = new Map<number, { at: number; run: () => void }>();
  const flush = async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  };
  return {
    timers: {
      set(run: () => void, ms: number) {
        const id = nextId++;
        timers.set(id, { at: now + ms, run });
        return id;
      },
      clear: (handle: unknown) => void timers.delete(handle as number),
      now: () => now,
    },
    flush,
    async advance(ms: number) {
      const end = now + ms;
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

class FakeSocket implements SocketLike {
  readyState = 0;
  sent: string[] = [];
  closed = false;
  onopen: SocketLike["onopen"] = null;
  onmessage: SocketLike["onmessage"] = null;
  onclose: SocketLike["onclose"] = null;
  onerror: SocketLike["onerror"] = null;
  url: string;
  constructor(url: string) {
    this.url = url;
  }
  send(data: string) {
    this.sent.push(data);
  }
  close() {
    this.closed = true;
  }
  open() {
    this.readyState = 1;
    this.onopen?.({});
  }
  receive(frame: object) {
    this.onmessage?.({ data: JSON.stringify(frame) });
  }
}

function setup(options: { token?: string } = {}) {
  const time = clock();
  const sockets: FakeSocket[] = [];
  const frames: StreamFrame[] = [];
  const states: [boolean, string | null][] = [];
  const stream = new MulticaStream({
    target: async () => ({ url: "ws://multica.test/ws?workspace_id=w1", token: options.token ?? "secret" }),
    onFrame: (frame) => frames.push(frame),
    onState: (up, reason) => states.push([up, reason]),
    socket: (url) => {
      const socket = new FakeSocket(url);
      sockets.push(socket);
      return socket;
    },
    pingMs: 20_000,
    deadMs: 10_000,
    authTimeoutMs: 10_000,
    firstRetryMs: 1_000,
    maxRetryMs: 8_000,
    random: () => 1,
    timers: time.timers,
  });
  return { time, sockets, frames, states, stream };
}

test("signs in with the first frame and counts as up only after the ack", async () => {
  const { time, sockets, frames, states, stream } = setup();
  stream.start();
  await time.flush();
  const socket = sockets[0]!;
  assert.equal(socket.url, "ws://multica.test/ws?workspace_id=w1");
  socket.open();
  assert.deepEqual(JSON.parse(socket.sent[0]!), { type: "auth", payload: { token: "secret" } });
  assert.equal(stream.isUp, false);
  socket.receive({ type: "auth_ack" });
  assert.equal(stream.isUp, true);
  assert.deepEqual(states, [[true, null]]);
  socket.receive({ type: "issue:updated", payload: { issue: { id: "i1" } } });
  socket.receive({ type: "pong" });
  assert.deepEqual(frames.map((frame) => frame.type), ["issue:updated"]);
  stream.stop();
  assert.equal(socket.closed, true);
});

test("a refused sign-in closes and retries with backoff; the reason is reported", async () => {
  const { time, sockets, states, stream } = setup({ token: "bad" });
  stream.start();
  await time.flush();
  sockets[0]!.open();
  sockets[0]!.receive({ error: "invalid token" });
  assert.equal(sockets[0]!.closed, true);
  assert.deepEqual(states, [[false, "the stream refused the sign-in: invalid token"]]);
  await time.advance(999);
  assert.equal(sockets.length, 1);
  await time.advance(1);
  assert.equal(sockets.length, 2, "retried after the first delay");
  sockets[1]!.open();
  sockets[1]!.receive({ error: "invalid token" });
  await time.advance(1_999);
  assert.equal(sockets.length, 2);
  await time.advance(1);
  assert.equal(sockets.length, 3, "then after twice as long");
  assert.equal(states.length, 1, "the same reason is reported once");
  stream.stop();
});

test("a silent socket is given up after a ping goes unanswered, then reconnects; the ack is the resync cue", async () => {
  const { time, sockets, states, stream } = setup();
  stream.start();
  await time.flush();
  sockets[0]!.open();
  sockets[0]!.receive({ type: "auth_ack" });
  // Answered pings keep it up.
  await time.advance(20_000);
  assert.deepEqual(JSON.parse(sockets[0]!.sent.at(-1)!), { type: "ping" });
  sockets[0]!.receive({ type: "pong" });
  await time.advance(10_000);
  assert.equal(stream.isUp, true);
  // Then nothing comes back.
  await time.advance(20_000);
  await time.advance(10_000);
  assert.equal(stream.isUp, false);
  assert.match(states.at(-1)![1] ?? "", /went silent/);
  assert.equal(sockets[0]!.closed, true);
  await time.advance(1_000);
  sockets[1]!.open();
  sockets[1]!.receive({ type: "auth_ack" });
  assert.deepEqual(states.map(([up]) => up), [true, false, true]);
  stream.stop();
});

test("a close or an error before the ack, or no ack at all, retries", async () => {
  const { time, sockets, stream, states } = setup();
  stream.start();
  await time.flush();
  sockets[0]!.onclose?.({ code: 1006 });
  await time.advance(1_000);
  sockets[1]!.open();
  await time.advance(10_000);
  assert.equal(sockets[1]!.closed, true, "no ack within the sign-in timeout");
  assert.match(states.at(-1)![1] ?? "", /no answer/);
  await time.advance(4_000);
  assert.equal(sockets.length, 3);
  stream.stop();
  await time.advance(60_000);
  assert.equal(sockets.length, 3, "nothing after stop");
});

test("a runtime without WebSocket reports it once and never connects", () => {
  const states: [boolean, string | null][] = [];
  const stream = new MulticaStream({ target: async () => ({ url: "ws://x/ws", token: "t" }), onFrame() {}, onState: (up, reason) => states.push([up, reason]), socket: null });
  stream.start();
  assert.deepEqual(states, [[false, "this runtime has no WebSocket client"]]);
});
