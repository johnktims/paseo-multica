// One connection to Multica's event stream (issue #134) for one Multica connection: connect,
// authenticate with the CLI's token, hand each event frame on, notice a dead socket, reconnect.
//
// - Authentication: the first frame is `{"type":"auth","payload":{"token":…}}`; the server answers
//   `{"type":"auth_ack"}` (or an `error` and a close). The socket counts as up only after the ack.
// - Heartbeat: the server pings at the WebSocket level every 54 s, which a WHATWG WebSocket answers
//   but never shows, so this side sends `{"type":"ping"}` every `pingMs` (the server answers
//   `{"type":"pong"}`) and gives the socket up when nothing at all arrived for `deadMs` after one.
// - Reconnecting: after a close, an error or a dead socket, with jittered exponential backoff.
// - Nothing is resumable (frames carry no sequence), so `onState(true)` after every (re)connect
//   is the caller's cue to resync from the snapshot.
import type { StreamFrame } from "./stream-events.ts";

// The part of a WHATWG WebSocket this uses (Node's global `WebSocket`, or a test double).
export interface SocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: { code?: number; reason?: string }) => void) | null;
  onerror: ((event: unknown) => void) | null;
}

export type SocketFactory = (url: string) => SocketLike;

export interface StreamTarget {
  url: string;
  token: string;
}

interface Timers {
  set(run: () => void, ms: number): unknown;
  clear(handle: unknown): void;
  now(): number;
}

export interface StreamOptions {
  // Where to connect and with what token; read on every attempt (a re-login changes the token).
  target(): Promise<StreamTarget>;
  onFrame(frame: StreamFrame): void;
  // Up (authenticated) or down, with the reason it went down.
  onState(up: boolean, reason: string | null): void;
  socket?: SocketFactory | null;
  pingMs?: number;
  deadMs?: number;
  authTimeoutMs?: number;
  firstRetryMs?: number;
  maxRetryMs?: number;
  random?: () => number;
  timers?: Timers;
}

const realTimers: Timers = {
  set: (run, ms) => {
    const handle = setTimeout(run, ms);
    (handle as { unref?: () => void }).unref?.();
    return handle;
  },
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  now: () => Date.now(),
};

// Node's WebSocket (Node 22 and later); null where the runtime has none.
export function defaultSocketFactory(): SocketFactory | null {
  const Socket = (globalThis as { WebSocket?: new (url: string) => SocketLike }).WebSocket;
  return Socket ? (url) => new Socket(url) : null;
}

const OPEN = 1;

export class MulticaStream {
  private readonly options: Required<Omit<StreamOptions, "socket">> & { socket: SocketFactory | null };
  private socket: SocketLike | null = null;
  private stopped = true;
  private up = false;
  private attempt = 0;
  private retryTimer: unknown = null;
  private pingTimer: unknown = null;
  private deadTimer: unknown = null;
  private authTimer: unknown = null;
  private lastFrameAt = 0;
  private lastReason: string | null = null;

  constructor(options: StreamOptions) {
    this.options = {
      pingMs: 20_000,
      deadMs: 10_000,
      authTimeoutMs: 10_000,
      firstRetryMs: 1_000,
      maxRetryMs: 60_000,
      random: Math.random,
      timers: realTimers,
      ...options,
      socket: options.socket === undefined ? defaultSocketFactory() : options.socket,
    };
  }

  get isUp(): boolean {
    return this.up;
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    if (!this.options.socket) {
      this.down("this runtime has no WebSocket client");
      return;
    }
    void this.connect();
  }

  stop(): void {
    this.stopped = true;
    this.clearTimers();
    if (this.retryTimer !== null) this.options.timers.clear(this.retryTimer);
    this.retryTimer = null;
    const socket = this.socket;
    this.socket = null;
    if (socket) this.detach(socket);
    this.up = false;
  }

  private async connect(): Promise<void> {
    if (this.stopped || this.socket) return;
    let target: StreamTarget;
    try {
      target = await this.options.target();
    } catch (error) {
      return this.retry(`no stream address: ${(error as Error).message}`);
    }
    if (this.stopped || this.socket) return;
    let socket: SocketLike;
    try {
      socket = this.options.socket!(target.url);
    } catch (error) {
      return this.retry((error as Error).message);
    }
    this.socket = socket;
    const { timers } = this.options;
    socket.onopen = () => {
      if (this.socket !== socket) return;
      socket.send(JSON.stringify({ type: "auth", payload: { token: target.token } }));
    };
    this.authTimer = timers.set(() => {
      if (this.socket === socket && !this.up) this.fail(socket, "no answer to the stream's sign-in");
    }, this.options.authTimeoutMs);
    socket.onmessage = (event) => {
      if (this.socket !== socket) return;
      this.lastFrameAt = timers.now();
      const frame = parse(event.data);
      if (!frame) return;
      if (!this.up) {
        if (frame.type === "auth_ack") return this.ready();
        const error = (frame as { error?: unknown }).error;
        const reason = typeof error === "string" ? error : `unexpected ${frame.type || "frame"}`;
        return this.fail(socket, `the stream refused the sign-in: ${reason}`);
      }
      if (frame.type === "pong" || frame.type === "auth_ack" || frame.type === "subscribe_ack" || frame.type === "unsubscribe_ack") return;
      try {
        this.options.onFrame(frame);
      } catch (error) {
        console.error(`[multica] stream event ${frame.type} failed`, error);
      }
    };
    socket.onclose = (event) => {
      if (this.socket !== socket) return;
      this.fail(socket, `the stream closed${event?.code ? ` (${event.code}${event.reason ? `: ${event.reason}` : ""})` : ""}`);
    };
    socket.onerror = () => {
      if (this.socket !== socket) return;
      this.fail(socket, "the stream's connection failed");
    };
  }

  private ready(): void {
    const { timers } = this.options;
    if (this.authTimer !== null) timers.clear(this.authTimer);
    this.authTimer = null;
    this.up = true;
    this.attempt = 0;
    this.lastReason = null;
    this.schedulePing();
    this.options.onState(true, null);
  }

  private schedulePing(): void {
    const { timers, pingMs, deadMs } = this.options;
    this.pingTimer = timers.set(() => {
      this.pingTimer = null;
      const socket = this.socket;
      if (!socket || !this.up) return;
      const sentAt = timers.now();
      try {
        if (socket.readyState === OPEN) socket.send(JSON.stringify({ type: "ping" }));
      } catch {
        return this.fail(socket, "the stream's connection failed");
      }
      this.deadTimer = timers.set(() => {
        this.deadTimer = null;
        if (this.socket !== socket) return;
        if (this.lastFrameAt < sentAt) return this.fail(socket, `the stream went silent (nothing for ${Math.round((timers.now() - this.lastFrameAt) / 1000)} s)`);
        this.schedulePing();
      }, deadMs);
    }, pingMs);
  }

  // Gives a socket up and tries again later.
  private fail(socket: SocketLike, reason: string): void {
    if (this.socket !== socket) return;
    this.socket = null;
    this.clearTimers();
    this.detach(socket);
    this.retry(reason);
  }

  private retry(reason: string): void {
    this.down(reason);
    if (this.stopped) return;
    const { firstRetryMs, maxRetryMs, random, timers } = this.options;
    const base = Math.min(maxRetryMs, firstRetryMs * 2 ** this.attempt);
    this.attempt += 1;
    // Full jitter on the upper half, so several hosts don't reconnect in step.
    const delay = Math.round(base / 2 + (base / 2) * random());
    this.retryTimer = timers.set(() => {
      this.retryTimer = null;
      void this.connect();
    }, delay);
  }

  private down(reason: string): void {
    const was = this.up;
    this.up = false;
    // Tell the caller on every change, and when the reason changes while down (for the log).
    if (was || this.lastReason !== reason) this.options.onState(false, reason);
    this.lastReason = reason;
  }

  private detach(socket: SocketLike): void {
    socket.onopen = socket.onmessage = socket.onclose = socket.onerror = null;
    try {
      socket.close();
    } catch {
      // Already closed.
    }
  }

  private clearTimers(): void {
    const { timers } = this.options;
    for (const handle of [this.pingTimer, this.deadTimer, this.authTimer]) if (handle !== null) timers.clear(handle);
    this.pingTimer = this.deadTimer = this.authTimer = null;
  }
}

function parse(data: unknown): StreamFrame | null {
  const text = typeof data === "string" ? data : data instanceof ArrayBuffer ? new TextDecoder().decode(data) : ArrayBuffer.isView(data) ? new TextDecoder().decode(data as Uint8Array) : null;
  if (text === null) return null;
  try {
    const frame = JSON.parse(text) as unknown;
    return frame && typeof frame === "object" && typeof (frame as { type?: unknown }).type === "string" ? (frame as StreamFrame) : frame && typeof frame === "object" ? ({ type: "", ...(frame as object) } as StreamFrame) : null;
  } catch {
    return null;
  }
}
