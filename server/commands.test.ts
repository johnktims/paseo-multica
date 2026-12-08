import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { commandExtendRpc, commandRunSubscription, commandStopRpc, ticketWorkDirRpc, type CommandEvent } from "../shared/contracts.ts";
import { COMMANDS_OFF, commandHandlers } from "./command-handlers.ts";
import { CommandRunner, LIMITS, loginShell, OutputTail, type CommandLimits } from "./commands.ts";

const dir = realpathSync(mkdtempSync(join(tmpdir(), "multica-commands-")));
after(() => rmSync(dir, { recursive: true, force: true }));

const quiet = () => {};
const limits = (over: Partial<CommandLimits> = {}): CommandLimits => ({ ...LIMITS, flushMs: 10, ...over });

async function collect(runner: CommandRunner, command: string, options: { key?: string; signal?: AbortSignal; during?: () => void } = {}) {
  const events: CommandEvent[] = [];
  const done = runner.run({ key: options.key ?? "k", label: "LUM-1", cwd: dir, command, emit: (event) => void events.push(event), signal: options.signal });
  options.during?.();
  await done;
  const output = events.flatMap((event) => (event.type === "output" ? [event.text] : [])).join("");
  const exit = events.find((event) => event.type === "exit") as Extract<CommandEvent, { type: "exit" }>;
  return { events, output, exit };
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("loginShell: the user's shell when it's an absolute executable path, else /bin/sh", () => {
  assert.equal(loginShell({ SHELL: "/bin/zsh" }, () => true), "/bin/zsh");
  assert.equal(loginShell({ SHELL: "zsh" }, () => true), "/bin/sh");
  assert.equal(loginShell({ SHELL: "/nope/zsh" }, () => false), "/bin/sh");
  assert.equal(loginShell({}, () => true), "/bin/sh");
});

test("OutputTail keeps the last characters and counts what it dropped", () => {
  const tail = new OutputTail(5);
  tail.push("abc");
  tail.push("defg");
  assert.deepEqual(tail.take(), { text: "cdefg", dropped: 2 });
  assert.deepEqual(tail.take(), { text: "", dropped: 0 });
});

test("runs in the given directory, merges stderr, reports the exit code", async () => {
  const runner = new CommandRunner(limits(), () => "/bin/sh", quiet);
  const { events, output, exit } = await collect(runner, "pwd; printf 'to stderr\\n' >&2; printf '%s\\n' \"$TERM\"; exit 3");
  assert.equal(events[0]?.type, "started");
  assert.equal((events[0] as { dir: string }).dir, dir);
  assert.equal(output, `${dir}\nto stderr\ndumb\n`);
  assert.equal(exit.code, 3);
  assert.equal(exit.truncated, false);
  assert.equal(exit.timedOut, false);
});

test("stdin is closed", async () => {
  const runner = new CommandRunner(limits(), () => "/bin/sh", quiet);
  const { output, exit } = await collect(runner, "cat; echo done");
  assert.equal(output, "done\n");
  assert.equal(exit.code, 0);
});

test("times out: SIGTERM to the group, then SIGKILL", async () => {
  const runner = new CommandRunner(limits({ timeoutMs: 200, killGraceMs: 200 }), () => "/bin/sh", quiet);
  const started = Date.now();
  const { exit } = await collect(runner, "trap '' TERM; sleep 30");
  assert.equal(exit.timedOut, true);
  assert.equal(exit.signal, "SIGKILL");
  assert.ok(Date.now() - started < 5_000);
});

test("Stop kills the whole process group, background children included", async () => {
  const runner = new CommandRunner(limits(), () => "/bin/sh", quiet);
  let pid = 0;
  const events: CommandEvent[] = [];
  const done = runner.run({
    key: "k",
    label: "LUM-1",
    cwd: dir,
    command: "sleep 30 & echo $!; wait",
    emit: (event) => {
      events.push(event);
      if (event.type === "output" && !pid) {
        pid = Number(event.text.trim());
        runner.stop("k");
      }
    },
  });
  await done;
  const exit = events.find((event) => event.type === "exit") as Extract<CommandEvent, { type: "exit" }>;
  assert.ok(pid > 0);
  assert.equal(exit.stopped, true);
  await wait(100);
  assert.equal(alive(pid), false);
});

test("the subscriber going away stops the command", async () => {
  const runner = new CommandRunner(limits(), () => "/bin/sh", quiet);
  const controller = new AbortController();
  const { exit } = await collect(runner, "sleep 30", { signal: controller.signal, during: () => setTimeout(() => controller.abort(), 100) });
  assert.equal(exit.stopped, true);
});

test("output over the cap keeps the tail and says it was truncated", async () => {
  const runner = new CommandRunner(limits({ capChars: 1000 }), () => "/bin/sh", quiet);
  const { output, exit, events } = await collect(runner, "i=0; while [ $i -lt 2000 ]; do echo line-$i; i=$((i+1)); done");
  assert.equal(exit.truncated, true);
  assert.ok(output.endsWith("line-1999\n"));
  assert.ok(output.length <= 1000 * events.length);
  assert.ok(events.some((event) => event.type === "output" && event.dropped > 0));
});

test("one command per ticket; Keep running moves the deadline up to the limit", async () => {
  const runner = new CommandRunner(limits({ timeoutMs: 1_000, extendMs: 60_000, maxMs: 5_000 }), () => "/bin/sh", quiet);
  const done = collect(runner, "sleep 30");
  assert.equal(runner.reserve("k"), false);
  await assert.rejects(runner.run({ key: "k", label: "x", cwd: dir, command: "true", emit: quiet }), /already running/);
  const extended = runner.extend("k");
  assert.ok(extended && extended.remainingMs <= 5_000 && extended.remainingMs > 4_000);
  assert.equal(runner.extend("other"), null);
  runner.stop("k");
  const { exit } = await done;
  assert.equal(exit.stopped, true);
  assert.equal(runner.reserve("k"), true);
});

test("logs the ticket, status and duration, never the command or its output", async () => {
  const lines: string[] = [];
  const runner = new CommandRunner(limits(), () => "/bin/sh", (line) => lines.push(line));
  await collect(runner, "echo s3cr3t-output # s3cr3t-command");
  assert.equal(lines.length, 1);
  assert.match(lines[0]!, /^\[multica\] command on LUM-1: exit 0 after \d+\.\ds$/);
  assert.ok(!lines[0]!.includes("s3cr3t"));
});

test("no command input carries a directory", () => {
  for (const contract of [commandRunSubscription, commandStopRpc, commandExtendRpc, ticketWorkDirRpc]) {
    const parsed = contract.input.parse({ issueId: "LUM-1", command: "pwd", cwd: "/etc", dir: "/etc", path: "/etc" }) as Record<string, unknown>;
    assert.equal(parsed.cwd, undefined);
    assert.equal(parsed.dir, undefined);
    assert.equal(parsed.path, undefined);
  }
  assert.throws(() => commandRunSubscription.input.parse({ issueId: "LUM-1", command: "  " }));
  assert.throws(() => commandRunSubscription.input.parse({ issueId: "../etc", command: "pwd" }));
});

// A fake server: records the handlers so the test can call them.
function fakeServer(allow: boolean) {
  const handlers = new Map<string, (input: unknown, context: unknown) => unknown>();
  return {
    handlers,
    registerSettings: () => ({ read: async () => ({ status: "ready", revision: "1", values: { allow } }), subscribe: () => () => {} }),
    handle: (contract: { name: string }, handler: (input: unknown, context: unknown) => unknown) => void handlers.set(contract.name, handler),
  };
}

test("the run subscription: refused when the setting is off, else runs in the server's directory", async () => {
  const resolve = async () => ({ id: "default", label: "Default", profile: null, workspaceId: null });
  const off = fakeServer(false);
  const offHandlers = commandHandlers(off as never, { resolve, runner: new CommandRunner(limits(), () => "/bin/sh", quiet), workDir: async () => ({ path: dir, rawPath: dir, runId: "r", active: false, reason: null }) });
  await assert.rejects(off.handlers.get("multica.command.run")!({ issueId: "LUM-1", command: "pwd" }, { push: async () => {}, signal: new AbortController().signal }) as Promise<unknown>, new RegExp(COMMANDS_OFF));
  assert.equal(await offHandlers.allowed(), false);
  offHandlers.stop();

  const on = fakeServer(true);
  let asked: unknown = null;
  const handlers = commandHandlers(on as never, {
    resolve,
    runner: new CommandRunner(limits(), () => "/bin/sh", quiet),
    workDir: async (input) => {
      asked = input;
      return { path: dir, rawPath: dir, runId: "r", active: false, reason: null };
    },
  });
  const events: CommandEvent[] = [];
  await on.handlers.get("multica.command.run")!({ issueId: "LUM-1", command: "pwd", cwd: "/etc" }, { push: async (event: CommandEvent) => void events.push(event), signal: new AbortController().signal });
  assert.deepEqual(asked, { issueId: "LUM-1" });
  assert.equal(events.filter((event) => event.type === "output").map((event) => (event as { text: string }).text).join(""), `${dir}\n`);

  const gone = fakeServer(true);
  commandHandlers(gone as never, { resolve, runner: new CommandRunner(limits(), () => "/bin/sh", quiet), workDir: async () => ({ path: null, rawPath: null, runId: null, active: false, reason: "This ticket's runs ran on another machine" }) }).stop();
  await assert.rejects(gone.handlers.get("multica.command.run")!({ issueId: "LUM-1", command: "pwd" }, { push: async () => {}, signal: new AbortController().signal }) as Promise<unknown>, /another machine/);
  handlers.stop();
});
