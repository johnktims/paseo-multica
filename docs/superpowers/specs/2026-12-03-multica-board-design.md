# Multica board plugin for Paseo: design

## Why

The user manages agents and tickets in Multica. When working remotely, they use Paseo (desktop, web, phone), and he wants to follow Multica from inside Paseo. He wants to see which projects and tickets exist and what the agents are doing. He does not need settings or write access. When he must change something, he uses the Multica MCP.

## Goals

- A Multica screen in Paseo, opened from a sidebar row.
- A project picker that shows Multica's project folders, with projects under each folder.
- A Kanban board of the issues in the selected project or folder.
- An Agents view that shows each agent's state and current work.
- Usable on a phone.

## Non-goals

- Any write to Multica: status changes, drag and drop, comments, assignment, quick actions.
- Multica settings, workflows, labels, views, autopilots, skills.
- More than one Multica workspace. The CLI default workspace is the only one.
- Live push updates.

## Anti-goals

- The plugin must never send the Multica token to the Paseo client. Only the plugin server process reads it.
- The plugin must not show stale data as if it were current. If a refresh fails, the screen shows the error and the time of the last good load.

## Constraints

- Paseo 0.18.2 daemon and app, both on this Mac. Plugin rules from the `paseo-plugin` skill apply: React Native primitives only, theme colors, `layout.compact` for phones.
- `multica` CLI 0.14.0 at `/opt/homebrew/bin/multica`, logged in. Config is in `~/.multica/config.json` (`server_url`, `token`, `workspace_id`).
- A CLI call takes about 1.7 s. `issue list` returns at most 100 issues per call. Use `--offset` while `has_more` is true.
- The CLI has no command for project folders. The CLI binary calls `GET /api/project-folders`. That route returns:
  `{ "folders": [{ id, name, workspace_id, ... }], "filed": [{ project_id, folder_id }] }`.
  Folders have no parent field today.

## Approaches

1. **Read through the `multica` CLI (chosen by the user).** The server runs `multica ... --output json`. It uses the existing login, and it is the least code.
2. **Call the Multica HTTP API directly.** This is faster and could stream. It was rejected because the API has no docs for us and the plugin would handle a credential for every call.

**Change after the choice (approved by the user):** project folders are available only from the HTTP API. The server makes one direct call, `GET {server_url}/api/project-folders`, with `Authorization: Bearer {token}` and `X-Workspace-ID: {workspace_id}` from `~/.multica/config.json`. Everything else goes through the CLI. The token stays in the server process. If that call fails (auth error, changed route, bad shape), the picker falls back to a flat project list with a warning, and the board keeps working through the CLI. the user approved this call (A4).

Folders were also considered as a plugin-owned tree or as a prefix in project titles. Both were dropped when we found that Multica already stores folders.

## Design

### Shape

One local plugin, id `multica`, installed by path.

- `shared/`: Zod contracts for the RPCs below.
- `server/`: CLI runner (`execCommand`), folder fetch, RPC handlers.
- `client/`: screen, picker, board, issue detail, agents view.
- `index.client.tsx`: `addScreen` (Multica) and `addSidebarHeaderItem` that opens it.

### RPCs (all read-only)

| RPC | Source | Returns |
|---|---|---|
| `multica.tree` | `/api/project-folders` + `multica project list --output json` | Folders with their projects, plus "Unfiled" |
| `multica.statuses` | `multica issue-status list --output json` | Status catalog (name, category, position) |
| `multica.issues` | `multica issue list --project <id> --output json`, paged, one call per project in parallel for a folder | Issues for one project or one folder |
| `multica.issue` | `multica issue get` + `multica issue runs` | Issue detail and its recent runs |
| `multica.agents` | `multica agent list` + `multica agent tasks <id>` (recent page, filtered) | Agents with their active runs and latest finished run |

A CLI failure (exit code, bad JSON, not logged in) becomes an RPC error with the CLI's stderr message. The client shows it.

### Picker

A dropdown at the top of the screen:

```
[ Project Alpha  v ]
  All issues
  v Folder A
      Project Alpha   <
  > Folder B
  > Folder C
  > Folder D
  Unfiled (10)
```

- Folders come from Multica. Each folder expands and collapses. The folder of the selected project starts expanded.
- You can select a folder. The board then shows the issues of every project in it.
- Projects in a folder are sorted by last activity.
- Multica folders are one level deep today. The tree code draws nested folders anyway (indent per level, no depth cap), so nothing changes if Multica adds nesting. This costs nothing extra because a flat list is a tree of depth 1.
- The last selection is kept per device with `useTabState` or equivalent.

### Board

- One column per status category, in this order: Backlog, Todo, In Progress, In Review, Blocked, Done. A custom status such as Drafting goes in the column of its category, and the card shows the status name.
- Done and Cancelled are hidden by default, and a toggle shows Done. (My call: the Done column grows forever and you came to see work in flight.) `issue list` already returns Done issues, so the toggle filters on the client.
- Sub-issues show as normal cards. The board does not nest them.
- Issues with no project (7 today) show only under "All issues".
- A card shows the identifier, title, assignee (agent or member name), priority, and a "blocked by N" mark.
- Desktop: columns side by side in a horizontal scroll. Phone (`layout.compact`): one column at a time, with category chips and counts to switch.
- When you tap a card, the issue detail opens: description (rendered with the `Markdown` component from `@getpaseo/plugin/client/ui`), status, assignee, project, and the last 5 runs with agent, state, and start time.

### Agents view

A second tab on the screen. Agents run up to 4 or 6 tasks at once, so each agent lists all of its active runs (queued, dispatched, or running): issue identifier, title, state, and when it started. An agent with no active run shows its latest finished run instead. If you tap an issue, its detail opens.

An agent counts as working when it has at least one active run. The plugin does not trust `agent.status`, because it reads `idle` for every agent, even agents whose runtime is offline. An agent whose runtime is offline shows an "offline" mark. (My call: the user wants to see what the agents are doing, and one run per agent would hide parallel work.)

### Refresh

TanStack Query. The screen refetches every 30 s while it is open and on pull to refresh. The header shows the time of the last good update ("Updated 07:05 PM"), or the error and that time.

## Left to the builder

- Exact JSON fields for agent runs and issue runs. Read them from the CLI output.
- How to resolve assignee ids to names (agent list and workspace members, cached).
- Component layout and styling inside the plugin rules.
- `requirements.paseo` range for the APIs used.

## Verification

- `npm run typecheck` passes. `paseo plugin ls` shows `multica` running.
- On desktop and in a compact window, with a dark theme: the picker shows the 4 Multica folders and "Unfiled", the board shows the issues of the largest project in the right columns, and the Agents tab lists every agent. Compare the counts against `multica` CLI output at test time, because the counts change.
- With the CLI logged out or offline, the screen shows the error and does not show stale cards as current.
- The client audit from the `paseo-plugin` skill finds no DOM use outside `client/web.ts`.

---

# Addendum (2026-12-03): search, chat with agents, favorites

The user asked for three more things: fuzzy search over folders and projects, chatting with agents from a ticket "just like the Multica UI", and favorite projects for one-tap switching.

## What changes in scope

The plugin is no longer read-only. It makes two kinds of writes, both as the user: it posts issue comments, and it pins or unpins projects. It still has no settings, status changes, assignment, or drag and drop. MCP covers those.

## Fuzzy search

- A search box at the top of the open picker. Typing filters folders and projects together by fuzzy subsequence match on the name, and shows a flat, ranked result list. A project result shows its folder path under the name.
- An empty box shows the normal tree.
- Matching is a pure function `fuzzyScore(query, text): number | null` on the client. It is case-insensitive, with consecutive and word-start matches ranked higher.

## Chat with agents on a ticket

How it works in Multica (from `e2e/comment-agent-routing.spec.ts` in multica-ai/multica): the server routes comments. A top-level comment starts a run for the assignee agent. A reply stays with the agent that owns the thread. A `[@Name](mention://agent/<id>)` link in the content starts a run for that agent.

- The issue detail shows the comment threads in order: each root comment with its replies, author name, time, and Markdown body. Source: `multica issue comment list <id>`.
- A composer at the bottom posts a new top-level comment. Each thread has a Reply action that posts with `--parent`. Both use `multica issue comment add` with `--content-stdin`, so the content never appears in `ps`.
- An "@ Agent" button lists the workspace agents and inserts the mention link for the chosen one.
- A strip above the composer shows which agents are working on this issue now, from `multica issue runs <id> --active`.
- While an agent is working on the issue, the thread refreshes every 5 s. Otherwise it refreshes every 30 s.
- (My call) No steering in the first version. A comment sent during a run is queued by Multica and handled when the run ends, as the CLI help says. Live run transcripts (`issue run-messages`) are also left out. Both can come later.

## Favorites

- Favorites are Multica pins: `GET /api/pins`, `POST /api/pins` with `{ item_type: "project", item_id }`, and `DELETE /api/pins/project/<id>`. Source: `server/internal/handler/pin.go` in multica-ai/multica. Pins are per user, so the user's favorites sync with the "Pinned" list in the Multica web app, and nobody else sees them.
- These use the same token path as the folder call (A4).
- A star on each project row in the picker, and on the current project, toggles the pin.
- A row of favorite chips under the picker. One tap switches the board to that project.

## Not in this addendum

Favorite folders, issue pins, steering a running agent, live run transcripts, attachments in comments.
