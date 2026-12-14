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
//   CALL: <tool> <json input>
//                   calls a plugin agent tool (e.g. multica_add_note) before it replies, as a real
//                   agent would: through the MCP server Paseo hands every agent session (its
//                   "paseo" entry, which carries the plugins' tools). One per line; a script entry's
//                   `calls` list does the same. The tool's answer is the tool call's output.
//
// A reply that ends with a question mark is how the plugin's inbox tells a question (issue #90).
//
// $FAKE_AGENT_CONTROL (dev-daemon.sh sets <home>/fake-agent/control.json) is read at the start of
// every turn: {"delayMs": 8000} keeps each turn running that long (a running tool call) before it
// answers (an [ask] turn: that long after it is allowed), so comments sent meanwhile queue behind it; {"failAfterPost": "<text>"} takes a prompt
// with that text and then reports it failed (once per text); a missing file means neither. Stop cancels a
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
  // Plugin agent tools to call, in order, before the reply.
  calls?: { name: string; input: Record<string, unknown> }[];
}

type McpServer = { type: string; url?: string; headers?: Record<string, string> };

// Calls a tool on the agent's MCP server (streamable HTTP): initialize, then tools/call. Returns the
// tool's text, or throws with what went wrong.
async function callTool(server: McpServer | undefined, name: string, input: Record<string, unknown>): Promise<string> {
  if (!server?.url) throw new Error("this session has no MCP server to call tools on");
  const headers: Record<string, string> = { "content-type": "application/json", accept: "application/json, text/event-stream", ...(server.headers ?? {}) };
  const post = async (body: Record<string, unknown>) => {
    const response = await fetch(server.url!, { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", ...body }) });
    const session = response.headers.get("mcp-session-id");
    if (session) headers["mcp-session-id"] = session;
    const text = await response.text();
    if (!response.ok) throw new Error(`MCP ${response.status}: ${text.slice(0, 200)}`);
    const data = text.split("\n").filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trim()).at(-1) ?? text;
    return data ? (JSON.parse(data) as { result?: { content?: { type: string; text?: string }[]; isError?: boolean }; error?: { message: string } }) : {};
  };
  await post({ id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "fake-agent", version: "1" } } });
  await post({ method: "notifications/initialized" });
  const answer = await post({ id: 2, method: "tools/call", params: { name, arguments: input } });
  if (answer.error) throw new Error(answer.error.message);
  const text = (answer.result?.content ?? []).map((part) => part.text ?? "").join("\n");
  if (answer.result?.isError) throw new Error(text || "the tool failed");
  return text;
}

function callsIn(text: string, scripted: Scripted | undefined): { name: string; input: Record<string, unknown> }[] {
  const marked = [...text.matchAll(/^CALL:\s*(\S+)\s*(\{.*\})?\s*$/gm)].map((match) => ({ name: match[1]!, input: match[2] ? (JSON.parse(match[2]) as Record<string, unknown>) : {} }));
  return [...(scripted?.calls ?? []), ...marked];
}

interface Asking {
  permissionId: string;
  run: () => void;
  deny: () => void;
}

function control(): { delayMs?: unknown; failAfterPost?: unknown } {
  const path = process.env.FAKE_AGENT_CONTROL;
  if (!path) return {};
  try {
    return JSON.parse(readFileSync(path, "utf8")) as { delayMs?: unknown; failAfterPost?: unknown };
  } catch {
    return {};
  }
}

function delayMs(): number {
  const value = control().delayMs;
  return typeof value === "number" && value > 0 ? Math.min(value, 120_000) : 0;
}

// {"failAfterPost": "<text>"}: a prompt containing that text is taken (it shows in the conversation)
// and then reported failed, once per prompt text: a send that got through but whose answer was
// lost, as a retry then sees it.
const failedOnce = new Set<string>();
function failsAfterPost(text: string): boolean {
  const match = control().failAfterPost;
  if (typeof match !== "string" || !match || !text.includes(match) || failedOnce.has(text)) return false;
  failedOnce.add(text);
  return true;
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
  mcp: McpServer | undefined;
  activeTurnId: string | null;
  timer: ReturnType<typeof setTimeout> | null;
  asking: Asking | null;
  // Images with the prompt of the turn in flight.
  images?: number;
}

const MODELS = [
  { id: "echo-1", label: "Echo 1", isDefault: true },
  { id: "echo-mini", label: "Echo mini" },
];
// Image prompts (SWE-1658), unless FAKE_AGENT_NO_IMAGES=1 makes a provider without them.
const CAPABILITIES = ["prompt.message", "session.configure", "session.persistence", "permission", ...(process.env.FAKE_AGENT_NO_IMAGES === "1" ? [] : ["prompt.image"])];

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
    // How many images came with it: the reply says so, so a check can see they arrived.
    session.images = (input.input.content ?? []).filter((part) => part.type === "image").length;
    const shown = text.replace(/^(REPLY|TOOL|CALL):.*$/gm, "").replace(/\[(hold|fail|ask)\]/g, "").trim();
    session.activeTurnId = turnId;
    emit({ type: "timeline.item", sessionId, item: { type: "user_message", id: `user-${n}`, text: shown, clientMessageId: input.clientMessageId } });
    if (failsAfterPost(text)) {
      session.activeTurnId = null;
      emit({ type: "session.prompt_result", sessionId, clientMessageId: input.clientMessageId, result: { type: "failed", error: { message: "The fake agent lost the answer on purpose" } } });
      return;
    }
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
        // Allowed: with a delayMs control, the tool call keeps running that long first, so the
        // ticket is seen working again after waiting on you (issue #96).
        run: () => {
          const delay = delayMs();
          if (delay === 0) return finish(sessionId, session, n, turnId, text, shown, scripted, command);
          session.timer = setTimeout(() => {
            session.timer = null;
            if (session.activeTurnId === turnId) finish(sessionId, session, n, turnId, text, shown, scripted, command);
          }, delay);
        },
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
    const calls = callsIn(text, scripted);
    if (calls.length === 0) return answer(sessionId, session, n, turnId, text, shown, scripted, command);
    void (async () => {
      for (const [i, call] of calls.entries()) {
        const id = `plugin-${n}-${i}`;
        const detail = (output?: string) => ({ type: "plain_text", label: call.name, text: output ?? JSON.stringify(call.input), icon: "wrench" });
        emit({ type: "timeline.item", sessionId, item: { type: "tool_call", id, callId: id, name: call.name, status: "running", error: null, detail: detail() } });
        try {
          const output = await callTool(session.mcp, call.name, call.input);
          emit({ type: "timeline.item", sessionId, item: { type: "tool_call", id, callId: id, name: call.name, status: "completed", error: null, detail: detail(output) } });
        } catch (error) {
          emit({ type: "timeline.item", sessionId, item: { type: "tool_call", id, callId: id, name: call.name, status: "failed", error: { message: (error as Error).message }, detail: detail((error as Error).message) } });
        }
      }
      if (session.activeTurnId === turnId) answer(sessionId, session, n, turnId, text, shown, scripted, command);
    })();
  }

  function answer(sessionId: string, session: Session, n: number, turnId: string, text: string, shown: string, scripted: Scripted | undefined, command: string) {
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
    const seen = session.images ? ` (saw ${session.images} image${session.images === 1 ? "" : "s"})` : "";
    const reply = (scripted?.reply ?? marker(text, "REPLY") ?? `Done: ${shown.split("\n")[0]}`) + seen;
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
        const session: Session = { cwd: input.config.cwd, model: input.config.model ?? "echo-1", turn: 0, mcp: input.config.mcpServers?.paseo, activeTurnId: null, timer: null, asking: null };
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
