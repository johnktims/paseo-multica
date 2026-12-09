import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import type { AgentHandle } from "./paseo-api.ts";
import { NO_DAEMON_HOME, stopAgent, stopSupport, type Exec } from "./local-stop.ts";

const home = mkdtempSync(join(tmpdir(), "local-stop-test-"));
writeFileSync(join(home, "paseo.pid"), "1");
after(() => rmSync(home, { recursive: true, force: true }));

const AGENT = "22222222-2222-4222-8222-222222222222";
const plain = { timeline: { refetch: async () => ({ entries: [], hasOlder: false, startCursor: null }) } } as AgentHandle;

function recorder(inspectId = AGENT) {
  const calls: { command: string; args: string[]; env: NodeJS.ProcessEnv }[] = [];
  const exec: Exec = async (command, args, options) => {
    calls.push({ command, args, env: options.env });
    return { stdout: args.includes("inspect") ? JSON.stringify({ Id: inspectId }) : "{}", stderr: "" };
  };
  return { calls, exec };
}

test("an SDK stop is used when the handle has one", async () => {
  let stopped = 0;
  const handle = { ...plain, stop: async () => void stopped++ } as AgentHandle;
  assert.deepEqual(stopSupport(handle, {}), { available: true, reason: null });
  assert.equal(await stopAgent(handle, AGENT, { env: {} }), "sdk");
  assert.equal(stopped, 1);
});

test("otherwise the paseo CLI stops it, in this daemon's home only", async () => {
  const env = { PASEO_HOME: home, PASEO_HOST: "elsewhere:6767", PASEO_PASSWORD: "secret" };
  assert.deepEqual(stopSupport(plain, env), { available: true, reason: null });
  const { calls, exec } = recorder();
  assert.equal(await stopAgent(plain, AGENT, { env, exec }), "cli");
  assert.deepEqual(
    calls.map((call) => [call.command, ...call.args]),
    [
      ["paseo", "--home", home, "inspect", AGENT, "--json"],
      ["paseo", "--home", home, "stop", AGENT, "--json"],
    ],
  );
  for (const call of calls) {
    assert.equal(call.env.PASEO_HOST, undefined);
    assert.equal(call.env.PASEO_PASSWORD, undefined);
  }
});

test("a CLI that reaches another daemon stops nothing", async () => {
  const { calls, exec } = recorder("33333333-3333-4333-8333-333333333333");
  await assert.rejects(stopAgent(plain, AGENT, { env: { PASEO_HOME: home }, exec }), /doesn't have this agent/);
  assert.equal(calls.length, 1);
});

test("without a known daemon home Stop is off, with the reason", async () => {
  assert.deepEqual(stopSupport(plain, {}), { available: false, reason: NO_DAEMON_HOME });
  assert.equal(stopSupport(plain, { PASEO_HOME: "relative/home" }).available, false);
  assert.equal(stopSupport(plain, { PASEO_HOME: join(home, "missing") }).available, false);
  const { calls, exec } = recorder();
  await assert.rejects(stopAgent(plain, AGENT, { env: {}, exec }), new RegExp(NO_DAEMON_HOME.slice(0, 30)));
  assert.equal(calls.length, 0);
});
