# Multica board

A Multica workspace inside Paseo: project folders with fuzzy search, favorite projects, a Kanban board of issues, issue conversations where you can talk to agents, and what each agent is working on.

## How it works

The plugin server runs the `multica` CLI on the daemon machine with JSON output. Project folders and pins have no CLI command, so the server calls `/api/project-folders` and `/api/pins` on the Multica server directly, using the token from `~/.multica/config.json`. Comments are posted with `multica issue comment add`, with the text on stdin. The token stays in the server process. The screen refreshes every 30 seconds while it is open.

## Setup

- The `multica` CLI installed and logged in on the daemon machine (`/opt/homebrew/bin/multica` or on `PATH`).
- Paseo 0.18.2 or later. Tested on macOS.

## Capabilities and limits

- Picker: Multica project folders (nested when Multica nests them), projects in each folder sorted by last activity, Unfiled projects, and All issues. Choosing a folder shows the issues of every project in it.
- Pull requests: a ticket lists the PRs linked in Multica or posted in its description and comments, with state, size, and checks. Tapping one opens a PR screen with the diff (tap a line to comment on it), checks, and conversation, plus actions: tell the ticket's agent, comment, approve, request changes, admin merge or auto-merge when GitHub allows it, and mark a draft ready for review or convert a PR back to draft. Every GitHub action shows the exact `gh` command and needs a second tap. In Checks, tapping a GitHub Actions job loads its steps, and tapping a step loads the last 150 lines of that step's log, with earlier lines on request. The full job log is downloaded and split on the daemon machine, so only the visible slice reaches the phone. Needs `gh` logged in on the daemon machine.
- Inbox: the board's Inbox button, with the unread count, opens a queue of tickets with an unread reply in your Multica inbox, newest reply first. Each shows who replied and how long ago. Replying marks it read and moves to the next ticket. Skipping leaves it unread. Done archives its notifications, and Snooze hides it for 3 hours, until tomorrow, or for a week. All of these use Multica's own inbox state, so the web app stays in sync.
- Search: a search bar sits hidden above the board, and a small pull down reveals it. It searches every ticket's title, description, and comments, and ticket numbers, through Multica's own search, including closed tickets. Results show where each one matched, and tapping one opens the ticket.
- Assignee filter: multi-select chips on the board and ticket screen (Me, My agents, Unassigned · mine for tickets you or your agents created, Unassigned · others, and every other assignee in view), defaulting to Me, My agents, and Unassigned · mine.
- Remembers your place on each device: the selected project or folder, the status and assignee chips, and the last ticket you were on. Opening Multica from the sidebar returns to that ticket, with the board behind it.
- Board: one column per status category. On wide screens you can drag a card to another column, which sets the ticket to that category's first status in its project workflow. Custom statuses appear on the card. Done is hidden behind a toggle, and Cancelled is never shown.
- New ticket: the + button on the board opens a form. By default you pick one of your agents and describe the ticket in a sentence, and Multica's Quick Create has that agent write it. The result arrives in your inbox. The last agent you picked is remembered on each device. "Write it myself" takes a title and an optional description and opens the new ticket. A project dropdown with filter-as-you-type picks where the ticket goes. It starts on the project selected on the board, or No project.
- Agents: every active run per agent, or the latest finished run, plus an offline mark when the agent's runtime is offline.
- Search: a box in the picker fuzzy-matches folder and project names.
- Favorites: a star pins a project in Multica (the same per-user pins as the Multica web app), and a chip row switches projects in one tap.
- Conversation: an issue shows its comment threads. You can comment, reply in a thread, or mention an agent. Multica routes the comment: top-level comments go to the assignee agent, replies stay with the thread's agent, and mentions go to the named agent. The view refreshes every 5 seconds while an agent works on the issue.
- Ticket view: on a phone, tapping a ticket opens it on its own screen (back returns to the board). On wide screens it opens in a centered dialog over the board, and clicking outside it or pressing Esc closes it. Either way it opens, scrolled to the newest comment. Swipe or use the arrows to move through tickets from the same selection, filtered by status chips (In Progress and To Do by default, plus the tapped ticket's status) and ordered by status, then newest activity. The list wraps: past the last ticket comes the first, and before the first comes the last. Sending a reply jumps to the next ticket while the comment posts in the background. A failed reply stays in that ticket's composer with the error. The ticket's ID, status, title, assignee, and arrows stay pinned at the top while the body scrolls.
- Mentions: typing @ in a reply suggests the agents you can invoke (your own, plus shared agents that target you or the workspace), and picking one inserts the mention.
- Details: each ticket shows its fields, like Multica's own view: priority, labels, project, parent, sub-issues, blocked by and blocking with their status, stage, start and due dates, custom properties, who created it, and when it was created and updated. Tapping priority, labels, project, parent, blocked by, start, or due opens an editor under the panel. Labels and projects filter as you type. Parent and blocked by search tickets by title or ID. Dates take Today, Tomorrow, In a week, Clear, or a typed YYYY-MM-DD. Only blockers you added by hand can be removed. Blockers that come from stages follow the parent. These edits never start an agent run. Custom properties are read-only, since the workspace defines none yet.
- Status: the ticket header can change the status to any status in the ticket's project workflow.
- Assignment: the ticket header can assign one of the agents you can invoke, or unassign. Multica starts the agent right away unless the ticket is in Backlog.
- Writes: new tickets, comments, status, assignment, ticket fields (priority, labels, project, parent, blockers, dates), and project pins, as the logged-in CLI user. No settings. Only the CLI's default workspace is shown.
- If the folder call fails, the picker lists every project as unfiled and shows the error.
