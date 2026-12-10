# Multica for Paseo

A [Paseo](https://github.com/getpaseo/paseo) plugin that puts your [Multica](https://github.com/multica-ai/multica) workspace inside Paseo, on desktop and on your phone: one search across all your hosts, the Kanban board, tickets with live agent runs, the inbox, pull request review, phone push when an agent needs you, and a Paseo section that lists your Paseo workspaces, agents and terminals beside the tickets opens a terminal in a ticket's run directory, and a box on the ticket that runs one command in that directory on its host. Multica stays the system of record and keeps running the agents; the plugin is a view onto it.

![Inbox across two hosts](docs/screenshots/desktop-hosts-all-inbox.png)

It also has a side chat with an agent, outside any ticket, backed by Multica's own chat: a panel beside the board or a ticket on wide screens (Mod+J), a screen of its own on a phone, and "Make this a ticket" when the conversation turns into work.

See [OVERVIEW.md](OVERVIEW.md) for everything it does. On a Paseo app newer than 0.19.2 it has keyboard shortcuts that follow Multica's (press ? on a Multica screen).

## Quick start

You need, on each machine that runs a Paseo daemon:

- Paseo 0.18.2 or newer.
- The `multica` CLI, logged in (`multica issue list` should print your issues). Without it, the plugin shows the host's own Paseo workspaces as tickets instead; see [Without Multica](#without-multica).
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

### Colours

The Multica screens use Multica's own colours, light or dark to match your Paseo theme. To have them follow your Paseo theme instead, turn off **Multica theme** under **Settings → Plugins → Multica → Appearance** (per device). For Paseo's own chrome to match as well, pick **Multica Light** or **Multica Dark** under **Settings → Appearance → Theme**.

### More than one host

Install the plugin on every Paseo host you want to see; each host talks to its own Multica. A row of host buttons then appears at the top of the Multica navigation (with one host there is no row). Each button turns that host on or off in the merged inbox; at least one stays on. Each host has its own colour, which you can change under **Settings → Plugins → Multica → Navigation**.

### More than one Multica on a host

Open **Settings → Plugins → Multica → Connections** and add a connection for each CLI profile or workspace.

### Links to pull requests and tickets

A GitHub pull request URL, a Multica ticket URL or a ticket key such as `LUM-12` in a description, comment or chat message gets a chip under the text that opens it in the plugin (long-press for the browser). Turn it off under **Settings → Plugins → Multica → Navigation → Open pull requests and tickets in Multica**.

A ticket's **…** menu copies its Multica link (Mod+Shift+,), its key or a Markdown link; each comment has a link button, and a chat's **…** menu copies its link. On a phone, **Share…** opens the system share sheet.

### Without Multica

A host with no `multica` CLI (or no CLI login) still gets the board, ticket page, inbox and phone push, backed by Paseo itself: the plugin's default connection there is **Local (Paseo)**, with nothing to set up. A host that has Multica can add it under **Settings → Plugins → Multica → Connections**.

- **A ticket is a Paseo workspace.** Every workspace on the host is one, in its Paseo project, with its Paseo labels. A new ticket gets its own worktree workspace in the project you pick; one written without an agent is a draft until you assign it. Keys (`LW-3`), status, priority, description and notes live in the workspace's metadata.
- **The assignee is an agent provider and model** (for example "Claude · Opus"). Assigning starts a Paseo agent in the ticket's workspace, prompted with the ticket. The last one you picked is the next new ticket's default.
- **A run is one agent turn**, with its transcript; Stop stops the turn. **A thread is an agent's conversation**: your comments go to the agent (queued behind a running turn, never interrupting it), its answers come back as replies.
- **Status follows the agents** unless you set it: working is In Progress, a finished turn is In Review, a merged pull request or an archived workspace is Done.
- **An inbox row** is the ticket's newest agent event (finished, asked a question, failed, waiting for a permission you can Allow or Deny on the ticket) or what its pull request needs (a review, failing checks). Read, archive and snooze work as on Multica.
- **Agents can talk back** through plugin tools: set the ticket's status, add a note, create a ticket in the same project.

Not there without Multica: teammates and shared servers, autopilots, skills, tickets an agent writes from a prompt (Quick Create), cloud runtimes, parent tickets and blockers, and moving a ticket to another project. Pull request inbox rows are not pushed to the phone.

It needs Paseo 0.20 or newer. The plugin checks for the SDK calls it uses rather than the version number: a Paseo that can list workspaces and agents but not create them shows the board read only and says so; one that can't list them doesn't offer the connection.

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
