// A deterministic agent provider for the dev harness only (scripts/dev-daemon.sh seed-local installs
// it into the dev home; it is never part of the multica plugin). No model: each prompt becomes one
// turn scripted by $FAKE_AGENT_SCRIPT (script.json beside this file, set by dev-daemon.sh): the first
// entry whose `match` the prompt contains gives the turn's tool call and its output, the reply, or makes it hold
// (keep running until stopped) or fail. Markers in the prompt do the same when no entry matches:
//
//   REPLY: <text>   the turn's final assistant message (default: "Done: <first line of the prompt>")
//   TOOL: <command> a shell tool call shown before the reply (default: "git status")
//   [hold]          the turn keeps running (with a running tool call) until it is stopped
//   [fail]          the turn fails
//   [ask]           the turn asks permission to run its tool call first, and waits for the answer:
//                   allowed, it runs and replies; denied, it replies that it didn't run it
//
// A reply that ends with a question mark is how the plugin's inbox tells a question (issue #90).
//
// $FAKE_AGENT_CONTROL (dev-daemon.sh sets <home>/fake-agent/control.json) is read at the start of
// every turn: {"delayMs": 8000} keeps each turn running that long (a running tool call) before it
// answers, so comments sent meanwhile queue behind it; a missing file means no delay. Stop cancels a
// delayed turn like a held one.
import { readFileSync } from "node:fs";
import type { PluginServerContext } from "@getpaseo/plugin/server";

interface Scripted {
  match: string;
  tool?: string;
  output?: string;
  reply?: string;
  hold?: boolean;
  fail?: boolean;
  // Ask permission to run the tool call first (the permission's title).
  ask?: string;
}

interface Asking {
  permissionId: string;
  run: () => void;
  deny: () => void;
}

function delayMs(): number {
  const path = process.env.FAKE_AGENT_CONTROL;
  if (!path) return 0;
  try {
    const value = (JSON.parse(readFileSync(path, "utf8")) as { delayMs?: unknown }).delayMs;
    return typeof value === "number" && value > 0 ? Math.min(value, 120_000) : 0;
  } catch {
    return 0;
  }
}

function script(): Scripted[] {
  const path = process.env.FAKE_AGENT_SCRIPT;
  if (!path) return [];
  try {
    return JSON.parse(readFileSync(path, "utf8")) as Scripted[];
  } catch {
    return [];
  }
}

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Emit = (event: Record<string, unknown>) => void;

interface Session {
  cwd: string;
  model: string;
  turn: number;
  activeTurnId: string | null;
  timer: ReturnType<typeof setTimeout> | null;
  asking: Asking | null;
}

const MODELS = [
  { id: "echo-1", label: "Echo 1", isDefault: true },
  { id: "echo-mini", label: "Echo mini" },
];
const CAPABILITIES = ["prompt.message", "session.configure", "session.persistence", "permission"];

function textOf(content: { type: string; text?: string }[]): string {
  return content
    .filter((part) => part.type === "text")
    .map((part) => part.text ?? "")
    .join("\n");
}

function marker(text: string, name: string): string | null {
  const match = new RegExp(`^${name}:\\s*(.+)$`, "m").exec(text);
  return match ? match[1].trim() : null;
}

function configState(session: Session) {
  return { model: session.model, mode: "build", models: MODELS, modes: [{ id: "build", label: "Build" }], thinkingOptions: [] };
}

function connection(offered: readonly string[]) {
  const capabilities = CAPABILITIES.filter((capability) => offered.includes(capability));
  const listeners = new Set<(event: Record<string, unknown>) => void>();
  const sessions = new Map<string, Session>();
  let closed = false;
  const emit: Emit = (event) => {
    if (closed) return;
    for (const listener of listeners) listener(event);
  };

  function prompt(sessionId: string, input: { clientMessageId: string; input: { type: string; content?: { type: string; text?: string }[] } }) {
    const session = sessions.get(sessionId);
    if (!session) return;
    if (input.input.type !== "message" || session.activeTurnId) {
      emit({ type: "session.prompt_result", sessionId, clientMessageId: input.clientMessageId, result: { type: "failed", error: { message: session.activeTurnId ? "The fake agent is busy" : "Commands aren't supported" } } });
      return;
    }
    session.turn += 1;
    const turnId = `turn-${session.turn}`;
    const n = session.turn;
    const text = textOf(input.input.content ?? []);
    const shown = text.replace(/^(REPLY|TOOL):.*$/gm, "").replace(/\[(hold|fail|ask)\]/g, "").trim();
    session.activeTurnId = turnId;
    emit({ type: "timeline.item", sessionId, item: { type: "user_message", id: `user-${n}`, text: shown, clientMessageId: input.clientMessageId } });
    emit({ type: "session.prompt_result", sessionId, clientMessageId: input.clientMessageId, result: { type: "turn", turnId } });
    emit({ type: "session.turn", sessionId, turnId, state: "started" });
    const scripted = script().find((entry) => text.includes(entry.match));
    const command = scripted?.tool ?? marker(text, "TOOL") ?? "git status";
    if (scripted?.hold ?? text.includes("[hold]")) {
      emit({ type: "timeline.item", sessionId, item: { type: "tool_call", id: `tool-${n}`, callId: `call-${n}`, name: "shell", status: "running", error: null, detail: { type: "shell", command, cwd: session.cwd } } });
      return;
    }
    const ask = scripted?.ask ?? (text.includes("[ask]") ? `Run ${command}` : null);
    if (ask) {
      // A running tool call, waiting on the permission.
      emit({ type: "timeline.item", sessionId, item: { type: "tool_call", id: `tool-${n}`, callId: `call-${n}`, name: "shell", status: "running", error: null, detail: { type: "shell", command, cwd: session.cwd } } });
      const permissionId = `permission-${n}`;
      session.asking = {
        permissionId,
        run: () => finish(sessionId, session, n, turnId, text, shown, scripted, command),
        deny: () => {
          emit({ type: "timeline.item", sessionId, item: { type: "tool_call", id: `tool-${n}`, callId: `call-${n}`, name: "shell", status: "failed", error: { message: "Permission denied" }, detail: { type: "shell", command, cwd: session.cwd } } });
          session.activeTurnId = null;
          emit({ type: "timeline.item", sessionId, item: { type: "assistant_message", id: `assistant-${n}`, text: `Understood: I didn't run \`${command}\`.` } });
          emit({ type: "session.turn", sessionId, turnId, state: "completed", metrics: [{ label: "Model", value: session.model }] });
        },
      };
      emit({ type: "session.permission", sessionId, request: { id: permissionId, name: "shell", kind: "tool", title: ask, description: `The fake agent wants to run \`${command}\` in ${session.cwd}.`, detail: { type: "shell", command, cwd: session.cwd } } });
      return;
    }
    const delay = delayMs();
    if (delay > 0) {
      emit({ type: "timeline.item", sessionId, item: { type: "tool_call", id: `tool-${n}`, callId: `call-${n}`, name: "shell", status: "running", error: null, detail: { type: "shell", command, cwd: session.cwd } } });
      session.timer = setTimeout(() => {
        session.timer = null;
        if (session.activeTurnId === turnId) finish(sessionId, session, n, turnId, text, shown, scripted, command);
      }, delay);
      return;
    }
    finish(sessionId, session, n, turnId, text, shown, scripted, command);
  }

  function finish(sessionId: string, session: Session, n: number, turnId: string, text: string, shown: string, scripted: Scripted | undefined, command: string) {
    const failed = scripted?.fail ?? text.includes("[fail]");
    emit({
      type: "timeline.item",
      sessionId,
      item: failed
        ? { type: "tool_call", id: `tool-${n}`, callId: `call-${n}`, name: "shell", status: "failed", error: { message: "exit status 1" }, detail: { type: "shell", command, cwd: session.cwd, output: scripted?.output ?? "1 failing", exitCode: 1 } }
        : { type: "tool_call", id: `tool-${n}`, callId: `call-${n}`, name: "shell", status: "completed", error: null, detail: { type: "shell", command, cwd: session.cwd, output: scripted?.output ?? "ok", exitCode: 0 } },
    });
    session.activeTurnId = null;
    if (failed) {
      emit({ type: "session.turn", sessionId, turnId, state: "failed", error: { message: scripted?.reply ?? marker(text, "REPLY") ?? "The fake agent failed on purpose" } });
      return;
    }
    const reply = scripted?.reply ?? marker(text, "REPLY") ?? `Done: ${shown.split("\n")[0]}`;
    emit({ type: "timeline.item", sessionId, item: { type: "assistant_message", id: `assistant-${n}`, text: reply } });
    emit({ type: "session.turn", sessionId, turnId, state: "completed", metrics: [{ label: "Model", value: session.model }] });
  }

  function dispatch(input: Record<string, any>) {
    switch (input.type) {
      case "catalog":
        emit({ type: "catalog", requestId: input.requestId, catalog: { models: MODELS, modes: [{ id: "build", label: "Build" }], defaultModel: "echo-1", defaultMode: "build" } });
        return;
      case "sessions":
        emit({ type: "sessions", requestId: input.requestId, sessions: [] });
        return;
      case "session.open": {
        const session: Session = { cwd: input.config.cwd, model: input.config.model ?? "echo-1", turn: 0, activeTurnId: null, timer: null, asking: null };
        sessions.set(input.sessionId, session);
        const persistence: { version: number; data: Json } = input.persistence ?? { version: 1, data: { session: input.sessionId } };
        emit({ type: "session.opened", requestId: input.requestId, sessionId: input.sessionId, capabilities, restoration: "core", persistence, cwd: session.cwd });
        emit({ type: "session.config", sessionId: input.sessionId, config: configState(session) });
        emit({ type: "session.ready", requestId: input.requestId, sessionId: input.sessionId });
        return;
      }
      case "session.prompt":
        prompt(input.sessionId, input.prompt);
        return;
      case "session.configure": {
        const session = sessions.get(input.sessionId);
        if (session && typeof input.changes?.model === "string") session.model = input.changes.model;
        if (session) emit({ type: "session.config", sessionId: input.sessionId, config: configState(session) });
        emit({ type: "request.completed", requestId: input.requestId });
        return;
      }
      case "session.interrupt": {
        const session = sessions.get(input.sessionId);
        if (session?.timer) {
          clearTimeout(session.timer);
          session.timer = null;
        }
        if (session?.asking) {
          emit({ type: "session.permission_resolved", sessionId: input.sessionId, permissionId: session.asking.permissionId });
          session.asking = null;
        }
        if (session?.activeTurnId) {
          emit({ type: "session.turn", sessionId: input.sessionId, turnId: session.activeTurnId, state: "canceled" });
          session.activeTurnId = null;
        }
        emit({ type: "request.completed", requestId: input.requestId });
        return;
      }
      case "session.permission": {
        emit({ type: "session.permission_resolved", sessionId: input.sessionId, permissionId: input.permissionId });
        const session = sessions.get(input.sessionId);
        const asking = session?.asking;
        if (!session || !asking || asking.permissionId !== input.permissionId) return;
        session.asking = null;
        if (input.response?.behavior === "allow") asking.run();
        else asking.deny();
        return;
      }
      case "session.close":
        sessions.delete(input.sessionId);
        emit({ type: "session.closed", sessionId: input.sessionId });
        emit({ type: "request.completed", requestId: input.requestId });
        return;
      default:
        if (typeof input.requestId === "string") emit({ type: "request.failed", requestId: input.requestId, error: { message: `The fake agent doesn't handle ${input.type}` } });
    }
  }

  return {
    version: 1,
    capabilities,
    async send(input: unknown) {
      if (closed) throw new Error("The fake agent's connection is closed");
      queueMicrotask(() => dispatch(input as Record<string, any>));
    },
    onEvent(listener: (event: Record<string, unknown>) => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    async close() {
      closed = true;
      sessions.clear();
      listeners.clear();
    },
  };
}

export default function contribute(server: PluginServerContext) {
  server.registerProvider({
    id: "fake-agent",
    label: "Fake agent",
    description: "Scripted replies for the paseo-multica dev harness",
    async status() {
      return { available: true };
    },
    async connect(request) {
      if (!request.versions.includes(1)) throw new Error("Provider protocol version 1 is required");
      return connection(request.capabilities) as never;
    },
  });
  return () => {};
}
