# Working on this repo

A Paseo plugin (id `multica`) that shows a Multica workspace inside Paseo. The server half runs the `multica` CLI and calls two Multica HTTP routes; the client half is React Native. See OVERVIEW.md for what it does.

## Hard rules

- The only remote is `github.com/johnktims/paseo-multica`. Never push to any other remote.
- Never touch a live Paseo daemon: don't install into, reload, restart or reconfigure the default home (`~/.paseo`, port 6767), and don't modify the copy of this plugin it has installed. All daemon work goes through `scripts/dev-daemon.sh`, which uses its own home and port. Stop every dev daemon you start.
- Never run a mutating `multica` command against a real Multica instance, and never read or print the real Multica or Paseo config files (`~/.multica/config.json`, `~/.paseo/config.json`). They hold tokens, and the instances hold real company data. Read-only real calls (`list`/`get` with `--output json`) are fine only to learn output shapes.
- Fixtures are invented. Never copy real tickets, names, comments or URLs into fixtures, tests, screenshots or docs.
- No secrets in the repo, logs, commit messages or PR text.
- No AI co-author trailers. Do not add `Co-authored-by` lines for Claude, Codex or any other assistant to commits or squash-merge messages. `.githooks/commit-msg` strips them locally (`npm ci` enables the hooks); for `gh pr merge --squash`, check the message GitHub proposes and pass `--body` without them if needed.
- Never copy code from the Multica source tree. Learn the CLI from `multica --help` and its JSON output.

## Workflow

- One GitHub issue per branch, named `issue-<n>-<slug>` and branched from `origin/main`.
- Push over HTTPS. Open a PR whose body says `Closes #<n>`.
- Before merging: `npm run typecheck` and `npm test` pass locally and in CI.
- Squash-merge (`gh pr merge --squash --delete-branch`).
- A PR that changes the UI includes desktop (1440x900) and phone (390x844) screenshots from `scripts/screenshot.mjs`, committed under `docs/screenshots/` and embedded in the PR description. The repo is private, so embed them as `https://github.com/johnktims/paseo-multica/blob/<branch>/docs/screenshots/<file>.png?raw=true`.

## Client rules

The client runs on phones as well as in browsers.

- React Native primitives only (`View`, `Text`, `Pressable`, `TextInput`, `ScrollView`, ...). No DOM elements, `document` or `window`.
- Colours come from `theme.colors`; never hard-code them. The only exceptions live in `client/fixed-colors.ts` (for example the purple of a merged pull request), each with the reason a theme token would be wrong.
- Branch on `layout.compact` for phone versus wide layouts, not on screen width.
- Give tappable things an `accessibilityLabel`; the screenshot script and tests find them by it.

## Dev harness

Run the plugin from this working tree in an isolated Paseo daemon, against a fake `multica` and a fake `gh`:

```sh
npm ci
scripts/dev-daemon.sh start      # prints the web UI URL, e.g. http://127.0.0.1:6800/
scripts/dev-daemon.sh status
scripts/dev-daemon.sh reinstall  # after changing plugin code
node scripts/screenshot.mjs      # PNGs to docs/screenshots/
scripts/dev-daemon.sh stop
```

- The daemon home is `$PASEO_DEV_HOME` (default `$TMPDIR/paseo-multica-dev`, or `/tmp/paseo-multica-dev`). It enables plugins and the web UI there only, turns off agent providers and dictation, and picks the first free port from 6800 (`PASEO_DEV_PORT` to choose).
- `scripts/fake-multica/multica` answers every CLI command the plugin uses from invented fixtures (`fixtures.mjs`). Writes (comments, status, assignment, fields, labels, new tickets, inbox read/done/snooze) persist in `$PASEO_DEV_HOME/fake-multica/state.json`, reseeded on each `start` unless `KEEP_STATE=1`. Every call is logged to `calls.log` beside it; an unsupported command fails with a clear error, and so does `--profile`, `--workspace-id` or `--output` placed after `--` (the real CLI would read it as an argument). With `FAKE_MULTICA_PARSED_LOG` set it also logs each call's parsed command and global flags as JSON, which `server/harness.test.ts` uses to check that every command family gets the connection's flags.
- Run directories: the fake's runs carry `runtime_id` and a `work_dir` under `$FAKE_MULTICA_WORKDIRS` (the harness sets `<home>/multica-runs`); some exist on disk, one is gone and one ran on a "cloud" runtime. `multica daemon status` returns the local runtimes. `scripts/dev-daemon.sh seed-paseo` (after `start`, DEV homes only) adds plain-directory Paseo workspaces under `<home>/code` and `<home>/multica-runs` ("Release notes", "Retry timeouts" on branch `lum-1-retry-timeouts`, "Agent runs") with a terminal or two, for the Paseo section. `node scripts/screenshot.mjs --only paseo --second-home <home-b>` needs both daemons seeded and shoots at scale 1 (headless Chromium draws Paseo's terminal blank at scale 2). `node scripts/screenshot.mjs --only command --second-home <home-b>` drives the ticket command prompt for real: `pwd` in LUM-1's run directory, a `sleep` it keeps running and stops, `seq 1 300000` for the output cap, OPS-1 on the second host (its line lands in that daemon's `daemon.log`), and the host setting turned off; restart both daemons before each size.
- Local connection (issue #88): `scripts/dev-daemon.sh seed-local` (after `start`, DEV homes only) installs `scripts/fake-agent`, a harness-only Paseo plugin that contributes a deterministic agent provider (`fake-agent`, no model; never install it anywhere else), into the dev home, then `scripts/seed-local.mjs` creates invented git projects under `<home>/local` (`lumen-web`, `status-api`) with worktree workspaces, labels, `multica.ticket` metadata and agents that finished, are still running, failed or never started. What each prompt does (tool call, output, reply, hold or fail) is scripted in `scripts/fake-agent/script.json` (`FAKE_AGENT_SCRIPT`, set by `dev-daemon.sh`). It is idempotent per title; for clean keys start from a fresh home. `node scripts/screenshot.mjs --only local` adds the "Local (Paseo)" connection in the settings and shoots the board and tickets (a fresh daemon per size). `server/paseo-backend.test.ts` runs the real handlers for a local connection against a stubbed SDK (`server/paseo-fixtures.ts`, invented records in the daemon's shapes); `server/paseo-model.test.ts` covers the mapping.
- Sending comments: the fake's `issue comment add` takes `--idempotency-key` like the real CLI (a repeat returns the comment already posted and says so on stderr), and queues a run for the agent the comment is for (the ticket's agent assignee, a mentioned agent, or an agent in the replied-to thread), as Multica does. Its latency and failures come from a `comment-control.json` beside the state file, read on every call: `{"delayMs": 8000}` waits before answering, `{"fail": "before"}` fails without posting, `{"fail": "after"}` posts and then fails (an unknown outcome), `{"times": n}` limits it to the next n calls, and `{"readDelayMs": 2000}` slows every other command. `node scripts/screenshot.mjs --only outbox` uses it to check order, exactly-once, Retry, a reload mid-send and the alert after moving on (a fresh daemon per size).
- `scripts/fake-multica/api-server.mjs` serves the HTTP routes the plugin calls directly (project folders, pins, Quick Create) and writes a throwaway config with a random token.
- `scripts/fake-gh/gh` answers every `gh` command and GraphQL operation the plugin uses (`pr diff|comment|review|merge|update-branch|ready|close|reopen|edit`, `run rerun --failed`, `api` for file contents and job logs, and `api graphql` by operation name: `PrPage`, `PrSummaries`, `PrOptions` and the review mutations) from invented PRs in `scripts/fake-gh/fixtures.mjs`: `lumen-demo/checkout-web#101` (needs review, threads, mixed checks, behind base), `#102` (draft, 3,000-line file), `lumen-demo/status-page#7` (yours, approved, mergeable) and `lumen-demo/mobile-app#31` (conflicts). Diffs are real `git diff --no-index` output of the fixture files. Writes persist in `$PASEO_DEV_HOME/fake-gh/state.json`, reseeded with the multica state; calls go to `fake-gh/calls.log`; an unsupported command or operation fails with a clear error.
- The plugin finds the fakes through `PASEO_MULTICA_BIN`, `PASEO_MULTICA_CONFIG` and `PASEO_GH_BIN`, which only the harness sets. `PASEO_GH_BIN` wins over `/usr/bin/gh` and the other install paths, so the real `gh` is never picked up by accident.
- Another Paseo release: `PASEO_DEV_BIN=<path to paseo>` makes `dev-daemon.sh` run that CLI, daemon and bundled web UI instead of the `paseo` on `PATH`. Keyboard shortcuts need a Paseo app after 0.19.2, so to see them install a newer CLI outside the repo (`npm i --prefix /tmp/paseo-020 @getpaseo/cli@0.20.2`) and start with `PASEO_DEV_BIN=/tmp/paseo-020/node_modules/.bin/paseo`; `node scripts/screenshot.mjs --only keys` then takes the shortcut shots. Start without it to check the plugin on the older app too.
- Real services only by explicit opt-in, for the throwaway testbed repo: `PASEO_DEV_REAL_GH=1` gives the dev daemon your logged-in `gh` (its actions really change GitHub), `PASEO_DEV_REAL_MULTICA=1` uses your real `multica` CLI and its server (check `multica config show` says localhost first). Both default off.
- Connections: the fake knows two invented workspaces, Lumen (LUM-) and Operations (OPS-), each with its own state file (`state.json` for the default one, `state-<slug>.json` beside it). `--workspace-id` picks one; `--profile ops` is the only configured profile and opens Operations (any other profile fails like an unconfigured one). `workspace list` returns both. The fake API server picks the workspace from `X-Workspace-ID` and writes `profiles/ops/config.json` next to the main config. `node scripts/screenshot.mjs --only connections` adds an "Operations" connection (profile `ops`) in the settings and switches to it.
- When the plugin starts using a new CLI command, `gh` command, GraphQL operation or route, add it to the fake and to `server/harness.test.ts`, which runs the real handlers against the fakes.
- `scripts/screenshot.mjs` uses the pinned `playwright` package; its Chromium build must be installed (`npx playwright install chromium` if it is missing). It relabels the host "Laptop" so the machine's name stays out of the PNGs. Every set except `--only latest` turns "Open tickets at the latest update" off in the browser, so ticket shots open at the top. Its inbox and rapid-review steps (`--only rapid`) archive, snooze, approve and merge in the fake for real, so restart the daemon before each size (`--size desktop|phone`). A full run (no `--only`) takes both sizes; the wide pass ends by picking the Multica sidebar view (Settings → Sidebar) and checks that it replaces the screen's rail. The other `--only` sets (`ticket`, `latest`, `rapid`, `outbox`, `send`, `pr`, `pr-actions`, `pr-list`, `push`, `keys`, `hosts`, `down`, `connections`, `search`) each need a fresh daemon too; a step that times out is usually the daemon still warming up, so rerun it against a fresh one before suspecting the code. Delete PNGs the script no longer writes.
- Two hosts: start a second daemon with its own home, port and fixture set, then let the screenshot script add it to the web client as "Build box":

  ```sh
  PASEO_DEV_HOME=/tmp/pm-a PASEO_DEV_PORT=6800 scripts/dev-daemon.sh start
  FAKE_MULTICA_FIXTURES=ops PASEO_DEV_HOME=/tmp/pm-b PASEO_DEV_PORT=6801 scripts/dev-daemon.sh start
  PASEO_DEV_HOME=/tmp/pm-a node scripts/screenshot.mjs --only hosts --second-home /tmp/pm-b
  ```

  `FAKE_MULTICA_FIXTURES=ops` makes the invented "Operations" workspace (OPS- keys) the default one so merged lists show which host a row came from. The harness config lets any `127.0.0.1:6800-6899` origin connect, which a web client served by one dev daemon needs to reach the other. By hand, a host is added in the browser by appending `{serverId, label, connections: [{id: "direct:127.0.0.1:<port>", type: "directTcp", endpoint: "127.0.0.1:<port>"}], preferredConnectionId, createdAt, updatedAt}` to the `@paseo:daemon-registry` localStorage entry and reloading; the server id is in `<home>/server-id`. `paseo --home <home> plugin disable multica` makes a host "without the plugin". `--only down --second-home <home>` opens the inbox on both hosts, stops the second daemon (checking the "Can't reach Build box" banner shows within 8 s over its dimmed rows), loads the page afresh with it down, then starts it again (keeping its state) and waits for the banner to go (`*-host-down*.png`, `*-host-back.png`). `--only hop --second-home <home> --size phone` archives a Lumen inbox ticket whose next row is on the second host, checks the Undo row survives the hop and reaches the first host, and logs the 44x44 tap boxes. `--only search --second-home <home>` takes the Search shots the same way; for its failing-host shot it creates a `fail-search` file beside the second host's fake state, which makes that host's `issue search` fail until the file is removed (the script removes it). Stop both daemons afterwards.
