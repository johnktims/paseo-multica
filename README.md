# Multica for Paseo

A [Paseo](https://github.com/getpaseo/paseo) plugin that puts your [Multica](https://github.com/multica-ai/multica) workspace inside Paseo, on desktop and on your phone: one search across all your hosts, the Kanban board, tickets with live agent runs, the inbox, pull request review, phone push when an agent needs you, and a Paseo section that lists your Paseo workspaces, agents and terminals beside the tickets opens a terminal in a ticket's run directory, and a box on the ticket that runs one command in that directory on its host. Multica stays the system of record and keeps running the agents; the plugin is a view onto it.

![Inbox across two hosts](docs/screenshots/desktop-hosts-all-inbox.png)

See [OVERVIEW.md](OVERVIEW.md) for everything it does. On a Paseo app newer than 0.19.2 it has keyboard shortcuts that follow Multica's (press ? on a Multica screen).

## Quick start

You need, on each machine that runs a Paseo daemon:

- Paseo 0.18.2 or newer.
- The `multica` CLI, logged in (`multica issue list` should print your issues).
- Optional, for pull request review: the GitHub CLI `gh`, logged in (`gh auth status`).

Then:

1. In Paseo, open **Settings → Plugins** on the host and turn on **Enable plugins**.
2. Install the plugin on that host:

   ```sh
   paseo plugin add github:johnktims/paseo-multica
   ```

   Or paste `github:johnktims/paseo-multica` into **Plugin source** on the same settings page and select **Install plugin**.

   Type the source exactly: `github:` followed by `johnktims/paseo-multica`, with one colon and no slashes after it. `git://johnktims/...` is read as a server named "johnktims" and fails with "unable to look up johnktims (port 9418)". The full URL `https://github.com/johnktims/paseo-multica.git` also works.
3. Check that it is running:

   ```sh
   paseo plugin ls
   ```

   `multica` should show `running`.
4. Open **Multica** in the Paseo sidebar.

Plugins are trusted code: the server half runs unsandboxed on the daemon machine, with your `multica` and `gh` logins.

### More than one host

Install the plugin on every Paseo host you want to see; each host talks to its own Multica. A row of host buttons then appears at the top of the Multica navigation (with one host there is no row). Each button turns that host on or off in the merged inbox; at least one stays on. Each host has its own colour, which you can change under **Settings → Plugins → Multica → Navigation**.

### More than one Multica on a host

Open **Settings → Plugins → Multica → Connections** and add a connection for each CLI profile or workspace.

### Phone notifications

Paseo sends the pushes, so the Paseo phone app must be paired with the host. Choose which kinds of inbox item notify you under **Settings → Plugins → Multica → Notifications**.

## Updating and removing

```sh
paseo plugin update multica
paseo plugin remove multica
```

## If something is wrong

- **No Multica entry in the sidebar:** check that **Enable plugins** is on, that `paseo plugin ls` shows `running`, and that the app is viewing the host you installed into.
- **Errors loading the board:** run `multica issue list --output json` on the daemon machine as the user that runs Paseo. The plugin uses the same CLI and login.
- **Pull requests don't load:** run `gh auth status` on the daemon machine.
- **Logs:** `paseo plugin logs multica`.

## Developing

[AGENTS.md](AGENTS.md) describes the dev harness, which runs the plugin in an isolated Paseo daemon against a fake `multica` and a fake `gh`:

```sh
npm ci
scripts/dev-daemon.sh start
npm run typecheck && npm test
scripts/dev-daemon.sh stop
```
