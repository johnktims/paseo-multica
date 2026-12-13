// Cost accounting for issue #128, off unless PASEO_MULTICA_PERF names a file. Each RPC and each
// watcher tick is a span; the `multica` and `gh` processes it starts, the Multica HTTP requests it
// makes and the bytes they return are counted against the span they ran in (AsyncLocalStorage), and
// one JSON line per span is appended to the file when it ends. scripts/perf.mjs reads it. Nothing
// is recorded about what the calls carried: only their command (the first two words), timing and size.
import { AsyncLocalStorage } from "node:async_hooks";
import { appendFileSync } from "node:fs";

interface Span {
  name: string;
  started: number;
  spawns: number;
  spawnMs: number;
  gh: number;
  http: number;
  httpMs: number;
  inBytes: number;
  calls: Record<string, number>;
}

const target = process.env.PASEO_MULTICA_PERF || "";
const store = new AsyncLocalStorage<Span>();

export const perfEnabled = target !== "";

function write(record: Record<string, unknown>) {
  try {
    appendFileSync(target, `${JSON.stringify(record)}\n`);
  } catch {
    // Accounting must never break a request.
  }
}

// Runs `work` as a span named `name`; `outBytes` measures what it returns (an RPC's reply).
export async function perfSpan<T>(name: string, work: () => Promise<T>, outBytes?: (value: T) => number): Promise<T> {
  if (!perfEnabled) return work();
  const span: Span = { name, started: performance.now(), spawns: 0, spawnMs: 0, gh: 0, http: 0, httpMs: 0, inBytes: 0, calls: {} };
  let ok = true;
  let value: T | undefined;
  try {
    value = await store.run(span, work);
    return value;
  } catch (error) {
    ok = false;
    throw error;
  } finally {
    let out = 0;
    if (ok && outBytes) {
      try {
        out = outBytes(value as T);
      } catch {
        out = -1;
      }
    }
    write({ at: Date.now(), span: name, ok, ms: Math.round(performance.now() - span.started), spawns: span.spawns, spawnMs: Math.round(span.spawnMs), gh: span.gh, http: span.http, httpMs: Math.round(span.httpMs), inBytes: span.inBytes, outBytes: out, calls: span.calls });
  }
}

function note(kind: "spawn" | "gh" | "http", what: string, ms: number, bytes: number) {
  if (!perfEnabled) return;
  const span = store.getStore();
  if (!span) {
    write({ at: Date.now(), span: "(none)", kind, what, ms: Math.round(ms), inBytes: bytes });
    return;
  }
  if (kind === "spawn") {
    span.spawns += 1;
    span.spawnMs += ms;
  } else if (kind === "gh") span.gh += 1;
  else {
    span.http += 1;
    span.httpMs += ms;
  }
  span.inBytes += bytes;
  span.calls[what] = (span.calls[what] ?? 0) + 1;
}

export function noteSpawn(args: string[], ms: number, bytes: number) {
  note("spawn", `multica ${args.filter((arg) => !arg.startsWith("-")).slice(0, 2).join(" ")}`, ms, bytes);
}

export function noteGh(args: string[], ms: number, bytes: number) {
  note("gh", `gh ${args.slice(0, 2).join(" ")}`, ms, bytes);
}

export function noteHttp(method: string, path: string, ms: number, bytes: number) {
  note("http", `${method} ${path.split("?")[0]!.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, ":id")}`, ms, bytes);
}

// Bytes of a value sent to a client, as JSON.
export function jsonBytes(value: unknown): number {
  if (value instanceof Uint8Array) return value.byteLength;
  return value === undefined ? 0 : Buffer.byteLength(JSON.stringify(value));
}
