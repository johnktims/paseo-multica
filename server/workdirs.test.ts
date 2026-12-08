import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { checkDir, localRuntimeIds, pickRun, type RawRunWithDir } from "./workdirs.ts";

const root = mkdtempSync(join(tmpdir(), "workdirs-test-"));
after(() => rmSync(root, { recursive: true, force: true }));

test("checkDir accepts an existing absolute directory and resolves symlinks", async () => {
  const dir = join(root, "run", "workdir");
  mkdirSync(dir, { recursive: true });
  assert.deepEqual(await checkDir(dir), { ok: true, path: dir });
  const link = join(root, "link");
  symlinkSync(dir, link);
  assert.deepEqual(await checkDir(link), { ok: true, path: dir });
  assert.deepEqual(await checkDir(`${dir}/../workdir`), { ok: true, path: dir });
});

test("checkDir refuses what is not an existing absolute directory", async () => {
  const file = join(root, "file.txt");
  writeFileSync(file, "x");
  assert.deepEqual(await checkDir(file), { ok: false, reason: "The run's directory is not a directory" });
  assert.deepEqual(await checkDir(join(root, "gone")), { ok: false, reason: "The run's directory no longer exists" });
  for (const bad of ["relative/dir", "", null, 42, `${root}\nrm -rf /`, `${root}\0`]) {
    assert.equal((await checkDir(bad)).ok, false, String(bad));
  }
  const dangling = join(root, "dangling");
  symlinkSync(join(root, "nowhere"), dangling);
  assert.equal((await checkDir(dangling)).ok, false);
});

test("local runtimes come from the daemon status", () => {
  assert.deepEqual([...localRuntimeIds({ status: "running", workspaces: [{ id: "w", runtimes: ["r1", "r2"] }, { id: "v", runtimes: ["r3", 7] }] })], ["r1", "r2", "r3"]);
  assert.equal(localRuntimeIds(null).size, 0);
  assert.equal(localRuntimeIds({ status: "stopped" }).size, 0);
});

test("pickRun takes the newest run with a directory on this host, one in flight first", () => {
  const run = (id: string, status: string, minutesAgo: number, dir: string | null, runtime = "here"): RawRunWithDir => ({
    id,
    status,
    created_at: new Date(Date.UTC(2026, 0, 1, 12, 0) - minutesAgo * 60_000).toISOString(),
    work_dir: dir,
    runtime_id: runtime,
  });
  const here = new Set(["here"]);
  assert.equal(pickRun([run("a", "completed", 5, "/a"), run("b", "running", 50, "/b")], here).run?.id, "b");
  assert.equal(pickRun([run("a", "completed", 5, "/a"), run("b", "completed", 50, "/b")], here).run?.id, "a");
  assert.equal(pickRun([run("a", "queued", 1, null), run("b", "completed", 50, "/b")], here).run?.id, "b");
  assert.equal(pickRun([run("a", "running", 1, "/a", "elsewhere"), run("b", "completed", 50, "/b")], here).run?.id, "b");
  assert.deepEqual(pickRun([run("a", "running", 1, "/a", "elsewhere")], here), { run: null, reason: "This ticket's runs ran on another machine" });
  assert.deepEqual(pickRun([run("a", "queued", 1, null)], here), { run: null, reason: "No run of this ticket has a working directory" });
});
