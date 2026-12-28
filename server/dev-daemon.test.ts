// scripts/dev-daemon.sh keeps the daemon out of the home directory of whoever runs it: Paseo updates
// the skills it finds there at startup. A stand-in `paseo` does the same to whatever home it is
// given, and stand-in `multica` and `gh` record the home they run with.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { test, type TestContext } from "node:test";

const script = resolve(import.meta.dirname, "../scripts/dev-daemon.sh");
const fakeMultica = resolve(import.meta.dirname, "../scripts/fake-multica/multica");

const PASEO = `#!/usr/bin/env node
const fs = require("node:fs");
const { homedir } = require("node:os");
const { join } = require("node:path");
const args = process.argv.slice(2);
const home = args[args.indexOf("--home") + 1];
if (args.includes("run")) {
  for (const root of [".agents", ".claude"]) {
    fs.mkdirSync(join(homedir(), root, "skills", "paseo"), { recursive: true });
    fs.writeFileSync(join(homedir(), root, "skills", "paseo", "SKILL.md"), "bundled");
  }
  const { HOME, PATH, PASEO_CLI, PASEO_GH_BIN, PASEO_MULTICA_BIN, PASEO_MULTICA_CONFIG } = process.env;
  fs.writeFileSync(join(home, "seen.json"), JSON.stringify({ HOME, PATH, PASEO_CLI, PASEO_GH_BIN, PASEO_MULTICA_BIN, PASEO_MULTICA_CONFIG }));
  const [host, port] = process.env.PASEO_LISTEN.split(":");
  require("node:http").createServer((_, response) => response.end("ok")).listen(Number(port), host);
} else if (args.includes("stop")) {
  process.kill(Number(fs.readFileSync(join(home, "daemon.pid"), "utf8")));
}
`;

function setup(t: TestContext) {
  // A space and a quote: the wrappers must quote the paths they carry.
  const dir = mkdtempSync(join(tmpdir(), "multica dev's-"));
  const real = join(dir, "real");
  const home = join(dir, "dev");
  const bin = join(dir, "bin");
  mkdirSync(join(real, ".agents"), { recursive: true });
  mkdirSync(join(real, ".claude/skills/paseo"), { recursive: true });
  mkdirSync(bin);
  writeFileSync(join(real, ".claude/skills/paseo/SKILL.md"), "older copy");
  const tool = (name: string, body: string) => {
    writeFileSync(join(bin, name), body);
    chmodSync(join(bin, name), 0o755);
  };
  tool("paseo", PASEO);
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: real, PATH: `${bin}${delimiter}${process.env.PATH}`, PASEO_DEV_HOME: home };
  for (const name of Object.keys(env)) if (/^(PASEO_(?!DEV_HOME$)|MULTICA_|FAKE_)/.test(name)) delete env[name];
  const dev = (command: string, extra: NodeJS.ProcessEnv = {}) => spawnSync(script, [command], { env: { ...env, ...extra }, encoding: "utf8", timeout: 60_000 });
  t.after(() => {
    dev("stop");
    rmSync(dir, { recursive: true, force: true });
  });
  const seen = () => JSON.parse(readFileSync(join(home, "seen.json"), "utf8")) as Record<string, string>;
  const untouched = () => {
    assert.equal(readFileSync(join(real, ".claude/skills/paseo/SKILL.md"), "utf8"), "older copy");
    assert.equal(existsSync(join(real, ".agents/skills")), false);
  };
  return { real, home, bin, tool, dev, seen, untouched };
}

test("a dev daemon writes its skills in the dev home, never the real one", (t) => {
  const { home, bin, dev, seen, untouched } = setup(t);
  const started = dev("start");
  assert.equal(started.status, 0, started.stderr);
  untouched();
  assert.equal(readFileSync(join(home, "user/.claude/skills/paseo/SKILL.md"), "utf8"), "bundled");
  assert.equal(seen().HOME, join(home, "user"));
  assert.equal(seen().PASEO_CLI, join(bin, "paseo"));
});

test("the opt-ins run the real multica and gh with the real home, the daemon still without it", (t) => {
  const { real, home, bin, tool, dev, seen, untouched } = setup(t);
  const homes = join(home, "../homes.log");
  tool("multica", `#!/bin/sh\necho "$HOME" >>"$HOMES_LOG"\nexec '${fakeMultica}' "$@"\n`);
  const env = {
    PASEO_DEV_REAL_MULTICA: "1", PASEO_DEV_REAL_GH: "1", PASEO_DEV_REAL_WORKSPACE: "ops",
    MULTICA_CLI_PATH: join(bin, "multica"), HOMES_LOG: homes, FAKE_MULTICA_SERVER_URL: "http://localhost:8080",
  };
  // Twice: the second start must not wrap the first one's wrapper.
  for (let i = 0; i < 2; i++) {
    const started = dev("start", env);
    assert.equal(started.status, 0, started.stderr);
    dev("stop", env);
  }
  untouched();
  const daemon = seen();
  assert.equal(daemon.HOME, join(home, "user"));
  assert.equal(daemon.PASEO_MULTICA_CONFIG, join(real, ".multica/config.json"));
  assert.deepEqual(daemon.PATH!.split(delimiter).slice(0, 2), [join(home, "real-gh"), join(home, "real-multica")], "on PATH too");
  assert.deepEqual([...new Set(readFileSync(homes, "utf8").trim().split("\n"))], [real], "the startup check ran the CLI with the real home");
  // Any gh: only the home and the arguments it is given matter.
  const wrapper = readFileSync(daemon.PASEO_GH_BIN!, "utf8");
  writeFileSync(daemon.PASEO_GH_BIN!, wrapper.replace(/^exec .* "\$@"$/m, 'printf "%s\\n" "$HOME" "$@"'));
  assert.equal(execFileSync(daemon.PASEO_GH_BIN!, ["a b"], { encoding: "utf8", env: { ...process.env, HOME: daemon.HOME } }), `${real}\na b\n`);
});

test("the real home's own .paseo is still refused", (t) => {
  const { real, dev } = setup(t);
  for (const home of [real, join(real, ".paseo")]) {
    const refused = dev("start", { PASEO_DEV_HOME: home });
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /refusing to use/);
  }
});
