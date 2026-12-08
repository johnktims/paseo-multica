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
- Colours come from `theme.colors`; never hard-code them.
- Branch on `layout.compact` for phone versus wide layouts, not on screen width.
- Give tappable things an `accessibilityLabel`; the screenshot script and tests find them by it.

## Dev harness

Run the plugin from this working tree in an isolated Paseo daemon, against a fake `multica`:

```sh
npm ci
scripts/dev-daemon.sh start      # prints the web UI URL, e.g. http://127.0.0.1:6800/
scripts/dev-daemon.sh status
scripts/dev-daemon.sh reinstall  # after changing plugin code
node scripts/screenshot.mjs      # PNGs to docs/screenshots/
scripts/dev-daemon.sh stop
```

- The daemon home is `$PASEO_DEV_HOME` (default `$TMPDIR/paseo-multica-dev`, or `/tmp/paseo-multica-dev`). It enables plugins and the web UI there only, turns off agent providers and dictation, and picks the first free port from 6800 (`PASEO_DEV_PORT` to choose).
- `scripts/fake-multica/multica` answers every CLI command the plugin uses from invented fixtures (`fixtures.mjs`). Writes (comments, status, assignment, fields, labels, new tickets, inbox read/done/snooze) persist in `$PASEO_DEV_HOME/fake-multica/state.json`, reseeded on each `start` unless `KEEP_STATE=1`. Every call is logged to `calls.log` beside it; an unsupported command fails with a clear error.
- `scripts/fake-multica/api-server.mjs` serves the HTTP routes the plugin calls directly (project folders, pins, Quick Create) and writes a throwaway config with a random token.
- The plugin finds the fakes through `PASEO_MULTICA_BIN` and `PASEO_MULTICA_CONFIG`, which only the harness sets. A stub `gh` on the daemon's `PATH` refuses to run, so nothing reaches GitHub.
- When the plugin starts using a new CLI command or route, add it to the fake and to `server/harness.test.ts`, which runs the real handlers against the fakes.
- `scripts/screenshot.mjs` uses the pinned `playwright` package; its Chromium build must be installed (`npx playwright install chromium` if it is missing).
