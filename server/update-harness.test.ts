// Issue #189 for real: a dev daemon (scripts/dev-daemon.sh, its own home and port) with the plugin
// installed from a Git repository under that home, one commit behind. The plugin's own RPCs apply the
// update (it reloads the plugin that asked), read the outcome back from the new instance, then apply a
// commit that needs a newer Paseo and report that failure. It needs the `paseo` CLI and starts a
// daemon, so it runs only with PASEO_DEV_UPDATE_TEST=1 (PASEO_DEV_PORT picks the port, else the
// first free one from 6800). Never against the default home: the home is a fresh temp directory.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import type { PluginVersion } from "../shared/plugin-update.ts";

const enabled = process.env.PASEO_DEV_UPDATE_TEST === "1";
const repo = resolve(import.meta.dirname, "..");

test("an update applied for real on a dev home: survives its own reload, then a failing one is reported", { skip: enabled ? false : "set PASEO_DEV_UPDATE_TEST=1 to start a dev daemon for it", timeout: 300_000 }, async () => {
  const home = mkdtempSync(join(process.env.PASEO_DEV_UPDATE_HOME ?? tmpdir(), "multica-update-"));
  const env = { ...process.env, PASEO_DEV_HOME: home, ...(process.env.PASEO_DEV_PORT ? { PASEO_DEV_PORT: process.env.PASEO_DEV_PORT } : {}) };
  const dev = (command: string) => execFileSync(join(repo, "scripts", "dev-daemon.sh"), [command], { env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const { DaemonClient } = await import("@getpaseo/client/internal/daemon-client");
  let client: InstanceType<typeof DaemonClient> | null = null;
  try {
    dev("start");
    dev("install-git");
    dev("bump");
    const port = readFileSync(join(home, "port"), "utf8").trim();
    client = new DaemonClient({ url: `ws://127.0.0.1:${port}/ws`, clientId: "multica-update-harness" });
    await client.connect();
    const call = (method: string, input: object) => client!.invokePluginRpc("multica", method, input) as Promise<PluginVersion>;
    const settled = async (from: string) => {
      // The plugin reloads: calls fail for a moment; ask until the run has finished.
      for (let i = 0; i < 180; i++) {
        const answer = await call("multica.plugin.version", {}).catch(() => null);
        if (answer?.update && answer.update.state !== "running" && answer.update.startedAt === from) return answer;
        await new Promise((done) => setTimeout(done, 500));
      }
      throw new Error("the update never finished");
    };

    const before = await call("multica.plugin.version", { check: true });
    assert.equal(before.updatable, true);
    assert.equal(before.installed?.source, "git");
    assert.equal(before.check?.outcome, "update");
    const target = before.check?.target;
    const started = await call("multica.plugin.update", {});
    assert.equal(started.update?.state, "running");
    const again = await call("multica.plugin.update", {});
    assert.equal(again.update?.startedAt, started.update?.startedAt, "a second call joins the run");
    const after = await settled(started.update!.startedAt);
    assert.equal(after.update?.state, "updated");
    assert.equal(after.update?.to, target);
    assert.equal(after.installed?.revision, target, "the new instance runs the new commit");
    assert.notEqual(after.clientCode, before.clientCode, "and serves the new client code");
    const listed = JSON.parse(spawnSync("paseo", ["--home", home, "plugin", "ls", "multica", "--json"], { encoding: "utf8", env: { ...process.env, PASEO_HOST: "" } }).stdout);
    assert.equal(listed[0].installation.currentRevision.slice(0, 7), target);

    dev("break");
    const offered = await call("multica.plugin.version", { check: true });
    assert.equal(offered.check?.outcome, "update");
    const failing = await call("multica.plugin.update", {});
    const failed = await settled(failing.update!.startedAt);
    assert.equal(failed.update?.state, "failed");
    assert.match(failed.update?.error ?? "", /requires Paseo >=99/);
    assert.equal(failed.installed?.revision, target, "the old version keeps running");
  } finally {
    await client?.close().catch(() => {});
    try {
      dev("stop");
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  }
});
