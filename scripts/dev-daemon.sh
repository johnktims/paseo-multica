#!/usr/bin/env bash
# Isolated Paseo daemon for developing this plugin against the fake multica CLI and the fake gh.
#
#   scripts/dev-daemon.sh start    # fresh fixtures, daemon + web UI, plugin installed from this tree
#   scripts/dev-daemon.sh status
#   scripts/dev-daemon.sh reinstall # reinstall the plugin after code changes
#   scripts/dev-daemon.sh stop
#
# Everything lives in $PASEO_DEV_HOME (default: $TMPDIR/paseo-multica-dev). It never touches
# ~/.paseo or the daemon on 6767. Real services require explicit opt-in. HOME is $PASEO_DEV_HOME/user
# for the daemon and everything it starts, since Paseo updates the skills it finds in ~/.agents,
# ~/.claude, ~/.gemini and ~/.codex at startup whatever PASEO_HOME says.
# Env: PASEO_DEV_PORT (default: first free port from 6800), KEEP_STATE=1 to keep fixture edits,
# PASEO_DEV_BIN (default: `paseo` on PATH) to run another Paseo release's CLI, daemon and web UI,
# PASEO_DEV_NO_MULTICA=1 for a host without Multica (the plugin's default connection is then local).
# PASEO_DEV_SNOOZE_SECONDS=n makes every local-connection inbox snooze last n seconds (the
# --only local-check browser check watches a snoozed row come back).
#
# Updating the plugin (issue #189): `install-git` installs it from a Git repository under the home
# ($home/plugin-src.git, one commit of this working tree) instead of the tree itself, so Paseo's
# updater has a source to pull from; `bump` adds a commit there (a harness-only client change), so an
# update is available; `break` adds one that needs a newer Paseo than any, so applying it fails.
#
# Opt-ins for verifying against real services, both off by default. Only for the throwaway testbed:
#   PASEO_DEV_REAL_GH=1       the plugin runs your logged-in `gh`, so its review and merge actions
#                             really change GitHub. Use it only with PRs in a throwaway repo.
#   PASEO_DEV_REAL_MULTICA=1  the plugin runs your real `multica` CLI and its config, instead of the
#                             fake CLI and fake API server. Requires localhost and the testbed workspace.
#   PASEO_DEV_REAL_WORKSPACE  workspace slug override for a deliberate read-only walk.
set -euo pipefail

repo=$(cd "$(dirname "$0")/.." && pwd)
fake="$repo/scripts/fake-multica"
fake_gh="$repo/scripts/fake-gh"
real_gh=${PASEO_DEV_REAL_GH:-}
real_multica=${PASEO_DEV_REAL_MULTICA:-}
# The paseo CLI that runs the daemon and installs the plugin. Defaults to the one on PATH; point it at
# another release (e.g. an npm-installed @getpaseo/cli in a temp dir) to try a newer app and daemon.
paseo_bin=${PASEO_DEV_BIN:-paseo}
home=${PASEO_DEV_HOME:-${TMPDIR:-/tmp}/paseo-multica-dev}
case "$home" in /*) ;; *) home="$PWD/$home" ;; esac
if [ "$home" = "$HOME/.paseo" ] || [ "$home" = "$HOME" ]; then
  echo "refusing to use $home as the dev home" >&2
  exit 1
fi

# The home directory of whoever runs this: only the real gh and multica (the opt-ins) get it back.
real_home=$HOME
# With another HOME a version manager's shims (asdf, mise) no longer know which node to run, so the
# node they pick now goes first.
node_dir=$(node -p 'require("node:path").dirname(process.execPath)')
# Found before PATH changes, so it is the one the caller's PATH names.
paseo_bin=$(command -v "$paseo_bin" || echo "$paseo_bin")
case "$paseo_bin" in */*) paseo_bin="$(cd "$(dirname "$paseo_bin")" && pwd)/$(basename "$paseo_bin")" ;; esac
real_multica_bin=$(command -v "${MULTICA_CLI_PATH:-multica}" || true)
# The gh the plugin picks by itself (GH_CANDIDATES in server/gh.ts).
real_gh_bin=
for candidate in /opt/homebrew/bin/gh /usr/local/bin/gh /usr/bin/gh "$(command -v gh || true)"; do
  if [ -x "$candidate" ]; then real_gh_bin=$candidate; break; fi
done
export PATH="$node_dir:$PATH"
export HOME="$home/user"

# Writes $home/real-<name>/<name>, which runs the real CLI with the real home directory (its login).
real_cli() {
  mkdir -p "$home/real-$1"
  printf '#!/usr/bin/env bash\nexport HOME=%q\nexec %q "$@"\n' "$real_home" "$2" >"$home/real-$1/$1"
  chmod +x "$home/real-$1/$1"
}

# Never inherit a selector that points the paseo CLI at another daemon.
unset PASEO_HOST PASEO_PASSWORD
export PASEO_HOME="$home"
export FAKE_MULTICA_STATE="$home/fake-multica/state.json"
export FAKE_MULTICA_LOG="$home/fake-multica/calls.log"
export FAKE_GH_STATE="$home/fake-gh/state.json"
export FAKE_GH_LOG="$home/fake-gh/calls.log"
# The fake agent provider's scripted turns (seed-local installs the provider).
export FAKE_AGENT_SCRIPT="$repo/scripts/fake-agent/script.json"
# Its turn length: {"delayMs": n} in this file makes every turn run n ms (read per turn).
export FAKE_AGENT_CONTROL="$home/fake-agent/control.json"
# Where the fake's agent runs "worked" (fixtures.mjs): the existing ones are created on seeding.
export FAKE_MULTICA_WORKDIRS="$home/multica-runs"
no_multica=${PASEO_DEV_NO_MULTICA:-}
# PASEO_DEV_PERF=1: the plugin logs each RPC's and watcher tick's cost to <home>/perf.jsonl (scripts/perf.mjs).
if [ "${PASEO_DEV_PERF:-}" = 1 ]; then export PASEO_MULTICA_PERF="$home/perf.jsonl"; else unset PASEO_MULTICA_PERF; fi
if [ -n "${PASEO_DEV_SNOOZE_SECONDS:-}" ]; then export PASEO_MULTICA_SNOOZE_SECONDS="$PASEO_DEV_SNOOZE_SECONDS"; else unset PASEO_MULTICA_SNOOZE_SECONDS; fi
unset PASEO_MULTICA_WORKSPACE_ID
if [ "$real_multica" = 1 ]; then
  export PASEO_MULTICA_BIN="$home/real-multica/multica"
  export PASEO_MULTICA_CONFIG="$real_home/.multica/config.json"
  export PATH="$home/real-multica:$PATH"
elif [ "$no_multica" = 1 ]; then
  # A host without Multica: the plugin's CLI and config point at paths that don't exist, so its
  # default connection is the local (Paseo) one. No fake API server either.
  export PASEO_MULTICA_BIN="$home/no-multica/multica"
  export PASEO_MULTICA_CONFIG="$home/no-multica/config.json"
else
  export PASEO_MULTICA_BIN="$fake/multica"
  export PASEO_MULTICA_CONFIG="$home/fake-multica/config.json"
  export PATH="$fake:$PATH"
fi
if [ "$real_gh" = 1 ]; then
  export PASEO_GH_BIN="$home/real-gh/gh"
  export PATH="$home/real-gh:$PATH"
else
  # The plugin prefers PASEO_GH_BIN over /usr/bin/gh and friends; PATH covers anything else.
  export PASEO_GH_BIN="$fake_gh/gh"
  export PATH="$fake_gh:$PATH"
fi

alive() { [ -f "$1" ] && kill -0 "$(cat "$1")" 2>/dev/null; }

free_port() {
  node -e '
    const net = require("node:net");
    const tryPort = (port) => {
      const server = net.createServer().once("error", () => tryPort(port + 1));
      server.listen(port, "127.0.0.1", () => server.close(() => console.log(port)));
    };
    tryPort(Number(process.argv[1]));' "${1:-6800}"
}

url() { echo "http://127.0.0.1:$(cat "$home/port")/"; }

paseo_dev() { "$paseo_bin" --home "$home" "$@"; }

# The plugin's update runs this home's paseo CLI (server/plugin-update.ts takes PASEO_CLI first), so
# with PASEO_DEV_BIN it is that release's, never the one a parent Paseo put in the environment.
case "$paseo_bin" in /*) export PASEO_CLI="$paseo_bin" ;; *) unset PASEO_CLI ;; esac

install_plugin() {
  # Install refuses an ID that is already configured, so drop this home's copy first (a no-op on start).
  paseo_dev plugin remove multica >/dev/null 2>&1 || true
  paseo_dev plugin install "$repo" >/dev/null
  echo "plugin installed from $repo"
}

# The plugin's source repository for install-git, bump and break (issue #189), all under this home:
# invented author and fixed dates so the version line in screenshots stays the same.
src_repo="$home/plugin-src.git"
src_work="$home/plugin-src"
git_dev() { GIT_AUTHOR_NAME=Dev GIT_AUTHOR_EMAIL=dev@example.invalid GIT_COMMITTER_NAME=Dev GIT_COMMITTER_EMAIL=dev@example.invalid git -C "$src_work" "$@"; }

install_git() {
  alive "$home/daemon.pid" || { echo "daemon not running" >&2; exit 1; }
  rm -rf "$src_repo" "$src_work"
  mkdir -p "$src_work"
  # What Paseo needs to build the plugin (package.json "files"), from the working tree as it is.
  (cd "$repo" && cp -R paseo-plugin.json package.json OVERVIEW.md tsconfig.json index.client.tsx index.server.ts client server shared "$src_work"/)
  git init -q -b main "$src_work"
  git_dev add -A
  GIT_AUTHOR_DATE=2026-03-10T09:00:00Z GIT_COMMITTER_DATE=2026-03-10T09:00:00Z git_dev commit -qm "Plugin from the working tree"
  git clone -q --bare "$src_work" "$src_repo"
  git_dev remote add origin "$src_repo"
  git_dev fetch -q origin
  paseo_dev plugin remove multica >/dev/null 2>&1 || true
  paseo_dev plugin install "file://$src_repo" >/dev/null
  echo "plugin installed from $src_repo ($(git_dev rev-parse --short HEAD))"
}

push_src() {
  [ -d "$src_work/.git" ] || { echo "no plugin source repository; run install-git first" >&2; exit 1; }
  git_dev push -q origin HEAD:main
  echo "$1: $(git_dev rev-parse --short HEAD) in $src_repo"
}

# A commit whose client code differs: it sets globalThis.__multicaHarnessBump, which the screenshot
# check reads to see that the page runs the new code without a reload.
bump() {
  local n
  n=$(( $(git_dev rev-list --count HEAD 2>/dev/null || echo 1) ))
  printf 'globalThis.__multicaHarnessBump = "%s";\n' "$n" >"$src_work/shared/harness-bump.ts"
  grep -q 'harness-bump' "$src_work/index.client.tsx" || printf 'import "./shared/harness-bump";\n%s\n' "$(cat "$src_work/index.client.tsx")" >"$src_work/index.client.tsx"
  git_dev add -A
  GIT_AUTHOR_DATE=2026-03-12T09:00:00Z GIT_COMMITTER_DATE=2026-03-12T09:00:00Z git_dev commit -qm "Harness update $n"
  push_src bumped
}

# A commit Paseo refuses to apply: it requires a Paseo no daemon is.
break_src() {
  node -e 'const f=process.argv[1];const m=JSON.parse(require("fs").readFileSync(f,"utf8"));m.requirements={paseo:">=99.0.0"};require("fs").writeFileSync(f,JSON.stringify(m,null,2)+"\n")' "$src_work/paseo-plugin.json"
  git_dev add -A
  GIT_AUTHOR_DATE=2026-03-12T10:00:00Z GIT_COMMITTER_DATE=2026-03-12T10:00:00Z git_dev commit -qm "Needs a newer Paseo"
  push_src broken
}

start() {
  mkdir -p "$home/fake-multica" "$home/fake-gh" "$home/fake-agent" "$HOME"
  # Without one, zsh opens its first-run questions in every terminal.
  touch "$HOME/.zshrc"
  if [ "$real_multica" = 1 ]; then
    # Use the same executable for discovery and for the plugin, even on a host with several CLIs.
    [ -n "$real_multica_bin" ] || { echo "multica CLI not found" >&2; exit 1; }
    real_cli multica "$real_multica_bin"
    PASEO_MULTICA_WORKSPACE_ID=$(MULTICA_CLI_PATH="$PASEO_MULTICA_BIN" node "$repo/scripts/real-multica.mjs")
    [ -n "$PASEO_MULTICA_WORKSPACE_ID" ] || { echo "Refusing real Multica mode without a workspace id." >&2; exit 1; }
    export PASEO_MULTICA_WORKSPACE_ID
    echo "Real Multica on localhost, workspace ${PASEO_DEV_REAL_WORKSPACE:-testbed}" >&2
  fi
  if [ "$real_gh" = 1 ]; then
    [ -n "$real_gh_bin" ] || { echo "gh not found" >&2; exit 1; }
    real_cli gh "$real_gh_bin"
  fi
  if alive "$home/daemon.pid"; then
    if [ "${PASEO_MULTICA_WORKSPACE_ID:-}" != "$(cat "$home/real-workspace" 2>/dev/null || true)" ]; then
      echo "A daemon is already running with a different Multica workspace. Stop it first." >&2
      exit 1
    fi
    echo "already running: $(url)"
    exit 0
  fi
  if [ "${KEEP_STATE:-}" != 1 ]; then rm -rf "$src_repo" "$src_work" "$home/plugin-data/multica/update.json" "$home/perf.jsonl" "$FAKE_AGENT_CONTROL" "$FAKE_MULTICA_STATE" "${FAKE_MULTICA_STATE%.json}"-*.json "$FAKE_MULTICA_LOG" "$FAKE_GH_STATE" "$FAKE_GH_LOG" "$FAKE_MULTICA_WORKDIRS" "$home/code" "$home/plugin-data/multica/inbox-presets.json"; fi
  [ "$real_gh" = 1 ] && echo "PASEO_DEV_REAL_GH=1: the plugin will run your real gh; its actions change GitHub" >&2
  port=${PASEO_DEV_PORT:-$(free_port 6800)}
  if [ "$port" = 6767 ]; then
    echo "refusing port 6767 (the default daemon port)" >&2
    exit 1
  fi
  echo "$port" >"$home/port"
  # Plugins are enabled for this home only. Agent providers are off: the harness runs no agents,
  # and this keeps the sidebar from showing your real accounts' usage in screenshots.
  # Dictation is off so the daemon doesn't download speech models into the temp home.
  providers=""
  for id in claude codex copilot opencode pi omp antigravity muse; do
    providers="$providers${providers:+, }\"$id\": { \"enabled\": false }"
  done
  # The web UI of one dev daemon may connect to another (two-host testing), so loopback origins on
  # the dev port range are allowed. Nothing else is.
  origins=""
  for p in $(seq 6800 6899); do
    origins="$origins${origins:+, }\"http://127.0.0.1:$p\", \"http://localhost:$p\""
  done
  cat >"$home/config.json" <<JSON
{
  "version": 1,
  "pluginsEnabled": true,
  "daemon": { "listen": "127.0.0.1:$port", "relay": { "enabled": false }, "cors": { "allowedOrigins": [$origins] } },
  "agents": { "providers": { $providers } },
  "features": { "webUi": { "enabled": true }, "dictation": { "enabled": false } }
}
JSON

  if [ "$real_multica" != 1 ] && [ "$no_multica" != 1 ]; then
    rm -f "$PASEO_MULTICA_CONFIG"
    nohup node "$fake/api-server.mjs" --config "$PASEO_MULTICA_CONFIG" >"$home/fake-multica/api.log" 2>&1 &
    echo $! >"$home/api.pid"
    for _ in $(seq 50); do [ -f "$PASEO_MULTICA_CONFIG" ] && break; sleep 0.1; done
    [ -f "$PASEO_MULTICA_CONFIG" ] || { echo "fake API server did not start, see $home/fake-multica/api.log" >&2; exit 1; }
  fi

  PASEO_WEB_UI_ENABLED=true PASEO_LISTEN="127.0.0.1:$port" PASEO_RELAY_ENABLED=false \
    nohup "$paseo_bin" --home "$home" daemon run >"$home/daemon.out" 2>&1 &
  echo $! >"$home/daemon.pid"
  for _ in $(seq 120); do
    curl -fsS "http://127.0.0.1:$port/api/health" >/dev/null 2>&1 && break
    alive "$home/daemon.pid" || { echo "daemon exited, see $home/daemon.out" >&2; exit 1; }
    sleep 0.5
  done
  curl -fsS "http://127.0.0.1:$port/api/health" >/dev/null || { echo "daemon did not become healthy, see $home/daemon.out" >&2; exit 1; }

  install_plugin
  # perf.mjs runs separately and must never write to a different workspace from the page.
  if [ "$real_multica" = 1 ]; then
    echo "$PASEO_MULTICA_WORKSPACE_ID" >"$home/real-workspace"
  else
    rm -f "$home/real-workspace"
  fi

  echo "dev home: $home"
  [ "$real_multica" = 1 ] || echo "fake multica calls: $FAKE_MULTICA_LOG"
  [ "$real_gh" = 1 ] || echo "fake gh calls: $FAKE_GH_LOG"
  echo "web UI: $(url)"
}

stop() {
  if alive "$home/daemon.pid"; then
    paseo_dev daemon stop >/dev/null 2>&1 || true
    for _ in $(seq 40); do alive "$home/daemon.pid" || break; sleep 0.5; done
    alive "$home/daemon.pid" && kill "$(cat "$home/daemon.pid")" 2>/dev/null || true
  fi
  if alive "$home/api.pid"; then kill "$(cat "$home/api.pid")" 2>/dev/null || true; fi
  rm -f "$home/daemon.pid" "$home/api.pid" "$home/real-workspace"
  # Anything still holding this home (plugin workers, terminal workers) goes too.
  pkill -f -- "--paseo-home $home( |$)" 2>/dev/null || true
  echo "stopped"
}

# Paseo workspaces and terminals for the navigation's Paseo section (issue #63), in this dev daemon
# only: plain directories under $home/code, a git checkout on a fixture PR's branch, and the folder
# the fake's run directories live in, so tickets link to it. Invented names; no agents (providers
# are off). Run after start; again after a restart (the daemon keeps its workspaces in its home).
seed_paseo() {
  alive "$home/daemon.pid" || { echo "daemon not running" >&2; exit 1; }
  local host="127.0.0.1:$(cat "$home/port")" slug=lumen
  [ "${FAKE_MULTICA_FIXTURES:-}" = ops ] && slug=ops
  # Seeding the fake's state creates the run directories that still exist.
  "$fake/multica" issue list --output json >/dev/null
  mkdir -p "$home/code/notes" "$home/code/checkout-web" "$FAKE_MULTICA_WORKDIRS/$slug"
  if [ ! -d "$home/code/checkout-web/.git" ]; then
    git -C "$home/code/checkout-web" init -q -b lum-1-retry-timeouts
    echo "# checkout-web" >"$home/code/checkout-web/README.md"
    git -C "$home/code/checkout-web" -c user.name=Dev -c user.email=dev@example.invalid add README.md
    git -C "$home/code/checkout-web" -c user.name=Dev -c user.email=dev@example.invalid commit -qm "Initial commit"
  fi
  ws() { "$paseo_bin" --host "$host" workspace create --isolation local --path "$1" --title "$2" --json | node -pe 'JSON.parse(require("fs").readFileSync(0)).workspaceId'; }
  local notes runs
  notes=$(ws "$home/code/notes" "Release notes")
  ws "$home/code/checkout-web" "Retry timeouts" >/dev/null
  runs=$(ws "$FAKE_MULTICA_WORKDIRS/$slug" "Agent runs")
  "$paseo_bin" --host "$host" terminal create --workspace "$notes" --name "dev server" --json >/dev/null
  "$paseo_bin" --host "$host" terminal create --workspace "$runs" --name "logs" --json >/dev/null
  # A Paseo that makes managed workspaces (0.22 and later) also gets one in no project, which the
  # Paseo section lists under "No project"; the marker tells `screenshot.mjs --only paseo` to check it.
  rm -f "$home/paseo-no-project"
  if "$paseo_bin" workspace create --help 2>/dev/null | grep -q managed; then
    if ! "$paseo_bin" --host "$host" workspace ls --json | node -e 'process.exit(JSON.parse(require("fs").readFileSync(0)).some((w) => w.name === "Scratch pad") ? 0 : 1)'; then
      "$paseo_bin" --host "$host" workspace create --title "Scratch pad" --json >/dev/null
    fi
    touch "$home/paseo-no-project"
  fi
  echo "seeded Paseo workspaces and terminals in $home"
}

# Local-mode tickets (issue #88), in this dev daemon only: installs the harness's fake agent provider
# (scripts/fake-agent, deterministic scripted replies, no model) into this home and seeds invented
# git projects under $home/local with workspaces, labels, ticket metadata and agents that are
# finished, running, failed or not started. Idempotent. Add the "Local (Paseo)" connection in the
# plugin settings (or `node scripts/screenshot.mjs --only local`) to see them as tickets.
seed_local() {
  alive "$home/daemon.pid" || { echo "daemon not running" >&2; exit 1; }
  if ! paseo_dev plugin ls 2>/dev/null | grep -q '^fake-agent '; then
    paseo_dev plugin install "$repo/scripts/fake-agent" >/dev/null
    echo "fake agent provider installed in $home"
  fi
  node "$repo/scripts/seed-local.mjs" "$home" "$(cat "$home/port")"
}

status() {
  if alive "$home/daemon.pid"; then echo "daemon running: $(url) (home $home)"; else echo "daemon stopped"; fi
  if alive "$home/api.pid"; then echo "fake API running: $(node -p "require('$home/fake-multica/config.json').server_url")"; else echo "fake API stopped"; fi
}

case "${1:-}" in
  start) start ;;
  stop) stop ;;
  status) status ;;
  reinstall) install_plugin ;;
  url) url ;;
  seed-paseo) seed_paseo ;;
  seed-local) seed_local ;;
  install-git) install_git ;;
  bump) bump ;;
  break) break_src ;;
  *) echo "usage: $0 start|stop|status|reinstall|url|seed-paseo|seed-local|install-git|bump|break" >&2; exit 2 ;;
esac
