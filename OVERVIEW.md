# Multica board

A Multica workspace inside Paseo: project folders with fuzzy search, favorite projects, a Kanban board of issues, issue conversations where you can talk to agents, and what each agent is working on.

## How it works

The plugin server runs the `multica` CLI on the daemon machine with JSON output. Project folders and pins have no CLI command, so the server calls `/api/project-folders` and `/api/pins` on the Multica server directly, using the token from `~/.multica/config.json`. Comments are posted with `multica issue comment add`, with the text on stdin. The token stays in the server process. The screen refreshes every 30 seconds while it is open.

## Setup

- The `multica` CLI installed and logged in on the daemon machine (`/opt/homebrew/bin/multica` or on `PATH`).
- Paseo 0.18.2 or later. Tested on macOS.

## Capabilities and limits

- Picker: Multica project folders (nested when Multica nests them), projects in each folder sorted by last activity, Unfiled projects, and All issues. Choosing a folder shows the issues of every project in it.
- Board: one column per status category. Custom statuses appear on the card. Done is hidden behind a toggle, and Cancelled is never shown.
- Agents: every active run per agent, or the latest finished run, plus an offline mark when the agent's runtime is offline.
- Search: a box in the picker fuzzy-matches folder and project names.
- Favorites: a star pins a project in Multica (the same per-user pins as the Multica web app), and a chip row switches projects in one tap.
- Conversation: an issue shows its comment threads. You can comment, reply in a thread, or mention an agent. Multica routes the comment: top-level comments go to the assignee agent, replies stay with the thread's agent, and mentions go to the named agent. The view refreshes every 5 seconds while an agent works on the issue.
- Queue: one ticket at a time from the current selection, filtered by status chips (In Progress and To Do by default) and ordered by status, then newest activity. Swipe or use the arrows to move. Sending a reply jumps to the next ticket while the comment posts in the background. A failed reply stays in that ticket's composer with the error.
- Tickets open on their own screen, so back returns to the board, and they scroll to the newest comment.
- Assignment: the ticket view can assign an agent or unassign. Multica starts the agent right away unless the ticket is in Backlog.
- Writes: comments, assignment, and project pins, as the logged-in CLI user. No status changes or settings. Only the CLI's default workspace is shown.
- If the folder call fails, the picker lists every project as unfiled and shows the error.
