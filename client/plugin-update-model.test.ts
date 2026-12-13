// Issue #189: what each host's row in Settings → Plugin version says, the notice line, and hosts on a
// plugin from before the update RPCs (answered "Unknown plugin RPC", like the inbox filters' old hosts
// in client/inbox-old-host.test.ts): they get the by-hand line and never stop the others.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { PluginVersion } from "../shared/plugin-update.ts";
import { FOLDER_ROW_TEXT, hostRow, LINK_GRACE_MS, MANUAL_TEXT, noticeText, PENDING_TIMEOUT_MS, RELOAD_GRACE_MS, shortDate, updatableHosts, versionLine, type RowInput } from "./plugin-update-model.ts";

const NOW = Date.parse("2026-03-12T15:00:00Z");

function version(extra: Partial<PluginVersion> = {}): PluginVersion {
  return {
    updatable: true,
    reason: null,
    installed: { source: "git", revision: "1a2b3c4", date: "2026-03-10T09:00:00Z", dateKind: "commit" },
    clientCode: "code-1",
    check: { outcome: "current", target: "1a2b3c4", error: null, checkedAt: "2026-03-12T14:59:00Z" },
    update: null,
    ...extra,
  };
}

function input(extra: Partial<RowInput> = {}): RowInput {
  return { hostId: "h1", name: "Laptop", online: true, linked: true, waitedMs: 60_000, version: version(), error: null, pendingSince: null, applyError: null, loadedCode: "code-1", mismatchSince: null, now: NOW, ...extra };
}

const available = () => version({ check: { outcome: "update", target: "9f8e7d6", error: null, checkedAt: "2026-03-12T14:59:00Z" } });

test("up to date, and the version line: short commit, its date, where it came from", () => {
  const row = hostRow(input());
  assert.equal(row.kind, "current");
  assert.equal(row.text, "Up to date");
  assert.equal(row.version, "1a2b3c4 · Mar 10, 2026 · Git");
  assert.equal(row.canUpdate, false);
  assert.equal(hostRow(input({ version: version({ check: { outcome: "installed-newer", target: "0000000", error: null, checkedAt: "x" } }) })).text, "Up to date");
});

test("an update available offers Update and names the newer commit", () => {
  const row = hostRow(input({ version: available() }));
  assert.equal(row.kind, "available");
  assert.equal(row.text, "Update available");
  assert.equal(row.version, "1a2b3c4 · Mar 10, 2026 · Git → 9f8e7d6");
  assert.ok(row.canUpdate);
});

test("an npm install shows its version and when it was installed", () => {
  const v = version({ installed: { source: "npm", revision: "1.4.0", date: "2026-02-01T12:00:00Z", dateKind: "installed" } });
  assert.equal(versionLine(v, false), "1.4.0 · installed Feb 1, 2026 · npm");
  assert.equal(shortDate("not a date"), null);
});

test("a folder install can't be updated from here, and says where to do it", () => {
  const row = hostRow(input({ version: version({ updatable: false, reason: "Installed from a folder on this host; update it there", installed: { source: "directory", revision: "1a2b3c4", date: null, dateKind: null }, check: null }) }));
  assert.equal(row.kind, "cannot");
  assert.equal(row.text, FOLDER_ROW_TEXT);
  assert.equal(row.canUpdate, false);
  assert.equal(row.version, "1a2b3c4 · folder");
});

test("a host that can't run its updater says why", () => {
  const row = hostRow(input({ version: version({ updatable: false, reason: "This host's Paseo didn't tell the plugin which daemon it runs under (no PASEO_HOME)", installed: null, check: null }) }));
  assert.equal(row.kind, "cannot");
  assert.match(row.text, /^Can't be updated from here: .*no PASEO_HOME/);
});

test("a plugin from before the update RPCs: update it once by hand", () => {
  const row = hostRow(input({ version: null, error: "Unknown plugin RPC multica.plugin.version" }));
  assert.equal(row.kind, "manual");
  assert.equal(row.text, MANUAL_TEXT);
  assert.match(MANUAL_TEXT, /paseo plugin update multica/);
  assert.equal(row.canUpdate, false);
  // Paseo 0.20.3's words for it.
  assert.equal(hostRow(input({ version: null, error: "Request failed: Plugin multica does not contribute RPC multica.plugin.version requestType=plugin.rpc.invoke.request code=handler_error" })).kind, "manual");
});

test("offline is unreachable; online without the plugin registered waits, then says to update by hand", () => {
  assert.equal(hostRow(input({ online: false, linked: false, version: null })).text, "Unreachable");
  assert.equal(hostRow(input({ online: false, version: null, error: "Unknown plugin RPC" })).text, "Unreachable", "even one that answered before");
  assert.equal(hostRow(input({ online: false })).text, "Unreachable");
  assert.equal(hostRow(input({ online: false, waitedMs: 1000 })).kind, "loading", "still connecting");
  assert.equal(hostRow(input({ linked: false, version: null, waitedMs: 1000 })).kind, "loading");
  assert.equal(hostRow(input({ linked: false, version: null, waitedMs: LINK_GRACE_MS + 1 })).kind, "manual");
  assert.equal(hostRow(input({ online: false, version: null, error: "socket closed" })).text, "Unreachable");
  assert.equal(hostRow(input({ version: null, error: "socket closed" })).text, "Couldn't check: socket closed");
});

test("a failed check says so and offers nothing", () => {
  const row = hostRow(input({ version: version({ check: { outcome: "error", target: null, error: "Could not read from remote repository", checkedAt: "x" } }) }));
  assert.equal(row.kind, "check-failed");
  assert.equal(row.text, "Couldn't check for updates: Could not read from remote repository");
  assert.equal(row.canUpdate, false);
});

test("updating: asked here, while the host reloads (its calls fail) and while it runs", () => {
  assert.equal(hostRow(input({ version: available(), pendingSince: NOW - 1000 })).text, "Updating…");
  assert.equal(hostRow(input({ version: available(), pendingSince: NOW - 1000, error: "Plugin multica is not running" })).text, "Updating…");
  const running = version({ update: { state: "running", startedAt: "x", finishedAt: null, from: "1a2b3c4", to: null, error: null, recent: true } });
  assert.equal(hostRow(input({ version: running })).text, "Updating…", "started from another device");
  assert.equal(hostRow(input({ version: running, pendingSince: NOW - 1000 })).canUpdate, false);
  const late = hostRow(input({ version: available(), pendingSince: NOW - PENDING_TIMEOUT_MS - 1 }));
  assert.equal(late.text, "Couldn't update: no answer from the host");
  assert.ok(late.canUpdate, "it can be tried again");
});

test("updated, and the page still running the old screens after the grace says Reload to finish", () => {
  const done = version({ installed: { source: "git", revision: "9f8e7d6", date: "2026-03-12T09:00:00Z", dateKind: "commit" }, clientCode: "code-2", update: { state: "updated", startedAt: "x", finishedAt: "y", from: "1a2b3c4", to: "9f8e7d6", error: null, recent: true } });
  assert.equal(hostRow(input({ version: done, loadedCode: "code-2" })).text, "Updated");
  assert.equal(hostRow(input({ version: done, loadedCode: "code-1", mismatchSince: NOW - 1000 })).text, "Updated", "Paseo gets a moment to swap the code in");
  const stale = hostRow(input({ version: done, loadedCode: "code-1", mismatchSince: NOW - RELOAD_GRACE_MS - 1 }));
  assert.equal(stale.kind, "reload");
  assert.equal(stale.text, "Reload to finish");
  assert.equal(hostRow(input({ version: done, loadedCode: undefined })).text, "Updated", "an older copy that never said: no false reload");
  const old = version({ ...done, update: { ...done.update!, recent: false } });
  assert.equal(hostRow(input({ version: old, loadedCode: "code-2" })).text, "Up to date");
});

test("a failed update says why, and offers to try again while the update is still there", () => {
  const failed = version({ check: { outcome: "update", target: "9f8e7d6", error: null, checkedAt: "x" }, update: { state: "failed", startedAt: "x", finishedAt: "y", from: "1a2b3c4", to: null, error: 'Plugin "multica" requires Paseo >=99.0.0.', recent: true } });
  const row = hostRow(input({ version: failed }));
  assert.equal(row.kind, "failed");
  assert.equal(row.text, 'Couldn\'t update: Plugin "multica" requires Paseo >=99.0.0.');
  assert.ok(row.canUpdate);
  assert.equal(hostRow(input({ applyError: "Installed from a folder on this host; update it there" })).text, "Couldn't update: Installed from a folder on this host; update it there");
});

test("the notice: one line for what matters most, and nothing when every host is current", () => {
  const rows = [
    hostRow(input({ hostId: "a", name: "Laptop", version: available() })),
    hostRow(input({ hostId: "b", name: "Build box", version: available() })),
    hostRow(input({ hostId: "c", name: "Old box", version: null, error: "Unknown plugin RPC" })),
  ];
  assert.deepEqual(noticeText(rows), { text: "A Multica plugin update is available for Laptop and Build box.", action: "update", hostIds: ["a", "b"] });
  assert.deepEqual(updatableHosts(rows), ["a", "b"]);
  const updating = [hostRow(input({ hostId: "a", name: "Laptop", version: available(), pendingSince: NOW })), rows[1]!];
  assert.equal(noticeText(updating)?.text, "Updating the Multica plugin on Laptop…");
  assert.equal(noticeText([hostRow(input())]), null);
  assert.equal(noticeText([rows[2]!]), null, "an old host alone is said under the inbox's notes, not as a notice");
});

// The way client/plugin-update-data.ts asks each host: a current host, one whose updater fails and
// one on the old plugin. Each row stands alone; the old host never throws into the others.
test("Update all: every host answers for itself, an old one and a failing one included", async () => {
  type Stub = { id: string; name: string; call(rpc: string): Promise<PluginVersion> };
  const finished = (state: "updated" | "failed", error: string | null = null) => version({ check: null, update: { state, startedAt: "x", finishedAt: "y", from: "1a2b3c4", to: state === "updated" ? "9f8e7d6" : null, error, recent: true } });
  const hosts: Stub[] = [
    { id: "a", name: "Laptop", call: async (rpc) => (rpc === "multica.plugin.update" ? version({ update: { state: "running", startedAt: "x", finishedAt: null, from: "1a2b3c4", to: null, error: null, recent: true } }) : finished("updated")) },
    { id: "b", name: "Build box", call: async (rpc) => (rpc === "multica.plugin.update" ? version({ update: { state: "running", startedAt: "x", finishedAt: null, from: "1a2b3c4", to: null, error: null, recent: true } }) : finished("failed", "The updater exited with code 1")) },
    { id: "c", name: "Old box", call: async (rpc) => { throw new Error(`Unknown plugin RPC ${rpc}`); } },
  ];
  const started = await Promise.allSettled(hosts.map((host) => host.call("multica.plugin.update")));
  assert.deepEqual(started.map((result) => result.status), ["fulfilled", "fulfilled", "rejected"]);
  const answers = await Promise.allSettled(hosts.map((host) => host.call("multica.plugin.version")));
  const rows = hosts.map((host, index) => {
    const answer = answers[index]!;
    return hostRow(input({ hostId: host.id, name: host.name, version: answer.status === "fulfilled" ? answer.value : null, error: answer.status === "rejected" ? (answer.reason as Error).message : null, loadedCode: "code-1" }));
  });
  assert.deepEqual(rows.map((row) => row.text), ["Updated", "Couldn't update: The updater exited with code 1", MANUAL_TEXT]);
});
