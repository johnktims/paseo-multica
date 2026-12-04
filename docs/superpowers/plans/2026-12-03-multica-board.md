# Multica board plugin Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A read-only Paseo screen that shows Multica project folders, a Kanban board of issues, issue detail, and agent activity.

**Architecture:** The plugin server reads Multica through the `multica` CLI (JSON output) and one direct `GET /api/project-folders` call. It exposes four read-only RPCs. The client is one screen with a picker, a board, an issue detail view, and an agents tab, refreshed by TanStack Query every 30 s.

**Tech Stack:** Paseo plugin SDK 0.18.2, React Native, TanStack Query 5, Zod 4, Node 22 `node --test` with type stripping.

**Spec:** `docs/superpowers/specs/2026-12-03-multica-board-design.md`

## Global Constraints

- Plugin id `multica`. `requirements.paseo` is `>=0.18.2`.
- Read-only: no command that writes to Multica.
- The Multica token is read only in server code and never appears in an RPC output or a log line.
- Client code: React Native primitives, `theme.colors` for every color, `layout.compact` for phone layout, no DOM outside `client/web.ts`.
- Pure logic lives in files with no Paseo or React Native imports, so `node --test` can load them.

## Review Focus

1. The folder call fails (401, changed route, bad JSON): the tree must still list every project as unfiled and set `foldersError`. Test in Task 1.
2. The CLI fails (not logged in, not on the daemon PATH): the RPC rejects with the CLI's stderr text, and the screen shows it with the last good update time. Covered by `runMultica` and the screen header.
3. A project with more than 100 issues: `listIssues` pages with `--offset` while `has_more` is true. Test in Task 2.
4. An agent with several active runs: every active run is listed, not only the newest. Test in Task 2.
5. A project id in `filed` that no longer exists, or a folder with no projects: no crash, empty folders still show. Test in Task 1.

---

### Task 1: Server data access and the folder tree

**Files:**
- Create: `server/cli.ts`, `server/folders.ts`, `server/tree.ts`, `server/tree.test.ts`
- Create: `shared/contracts.ts`
- Modify: `tsconfig.json` (add `"allowImportingTsExtensions": true`)
- Delete: `server/greeting.ts`, `shared/greeting.ts`, `client/greeting.tsx`

**Interfaces:**
- Produces: `runMultica(args: string[]): Promise<unknown>` runs `multica <args> --output json` and rejects with stderr on a non-zero exit.
- Produces: `fetchFolders(): Promise<RawFolders>` where `RawFolders = { folders: { id: string; name: string; parent_id?: string | null }[]; filed: { project_id: string; folder_id: string }[] }`.
- Produces: `buildTree(projects: RawProject[], raw: RawFolders | null, error: string | null): Tree` in `server/tree.ts`.
- Produces in `shared/contracts.ts`: `Tree = { folders: { id; name; parentId: string | null; projects: ProjectSummary[] }[]; unfiled: ProjectSummary[]; foldersError: string | null }`, `ProjectSummary = { id; title; issueCount; lastActivityAt }`, and `treeRpc` (`multica.tree`, input `{}`, output `Tree`).

- [ ] **Step 1: Write the failing tests** in `server/tree.test.ts`:
  - `files projects under their folder and sorts by last activity`: 2 folders, 3 projects, 2 filed. Expect each folder's projects newest first and 1 unfiled.
  - `keeps empty folders and ignores filings for unknown projects`: a folder with no projects shows with `projects: []`. A filing whose `project_id` is not in the project list is dropped.
  - `lists every project as unfiled when folders failed`: `raw = null`, `error = "401"`. Expect `folders: []`, all projects in `unfiled`, `foldersError: "401"`.
- [ ] **Step 2:** Run `node --test server/` and confirm that it fails because `buildTree` is missing.
- [ ] **Step 3:** Implement `buildTree`. Implement `runMultica` with `execCommand` from `@getpaseo/plugin/server`, binary `/opt/homebrew/bin/multica` when it exists, else `multica`, timeout 30 s, `maxBuffer` 32 MB. Implement `fetchFolders` by reading `~/.multica/config.json` (`server_url`, `token`, `workspace_id`) and calling `GET {server_url}/api/project-folders` with `Authorization: Bearer` and `X-Workspace-ID`. Reject on a non-2xx status with `HTTP <status>`. Never include the token in an error.
- [ ] **Step 4:** Run `node --test server/` and confirm 3 passing tests.

### Task 2: Issues, issue detail, and agents RPCs

**Files:**
- Create: `server/issues.ts`, `server/agents.ts`, `server/people.ts`, `server/agents.test.ts`, `server/issues.test.ts`
- Modify: `shared/contracts.ts`, `index.server.ts`

**Interfaces:**
- Consumes: `runMultica`, `fetchFolders`, `buildTree`, `treeRpc`.
- Produces in `shared/contracts.ts`:
  - `IssueCard = { id; identifier; title; statusCategory; statusName; priority; assigneeName: string | null; blockedCount: number; projectId: string | null }`
  - `issuesRpc` (`multica.issues`, input `{ projectIds: string[] | null }`, null meaning all issues, output `IssueCard[]`)
  - `Run = { id; agentName; status; issueId: string | null; issueIdentifier: string | null; issueTitle: string | null; startedAt: string | null; summary: string | null }`
  - `issueRpc` (`multica.issue`, input `{ id }`, output `IssueCard & { description: string; runs: Run[] }` with the last 5 runs)
  - `AgentSummary = { id; name; runtimeOnline: boolean; working: boolean; activeRuns: Run[]; lastRun: Run | null }`
  - `agentsRpc` (`multica.agents`, input `{}`, output `AgentSummary[]`)
- Produces: `listIssues(run: (args: string[]) => Promise<unknown>, projectId: string | null): Promise<RawIssue[]>`, `summarizeAgent(agent, runs, runtimeOnline): Omit<AgentSummary, ...>` using `ACTIVE_RUN_STATUSES = ["queued", "dispatched", "running"]`.
- Produces: `loadPeople(): Promise<Map<string, string>>` that maps agent ids, member ids, and member user ids to names.

- [ ] **Step 1: Write the failing tests:**
  - `issues.test.ts`, `pages until has_more is false`: a fake `run` returns 100 issues with `has_more: true`, then 20 with `has_more: false`. Expect 120 issues and a second call with `--offset 100`.
  - `agents.test.ts`, `lists every active run and marks the agent working`: runs with statuses `running`, `queued`, `completed`. Expect 2 active runs, `working: true`, `lastRun` = the completed run.
  - `agents.test.ts`, `idle agent shows its latest finished run`: only `completed` and `failed` runs. Expect `working: false`, `activeRuns: []`, `lastRun` = the newest by `created_at`.
- [ ] **Step 2:** Run `node --test server/` and confirm that the new tests fail.
- [ ] **Step 3:** Implement. `issuesRpc` with project ids runs `listIssues` for each id in parallel. `agentsRpc` runs `agent list`, `runtime list` (online when `status === "online"`), and `agent tasks <id> --limit 20` for each agent in parallel. It resolves issue identifiers from one `issue list` page cache. Register `treeRpc`, `issuesRpc`, `issueRpc`, and `agentsRpc` in `index.server.ts`.
- [ ] **Step 4:** Run `node --test server/` (all pass) and `npm run typecheck` (clean).

### Task 3: Client screen

**Files:**
- Create: `client/board.ts`, `client/board.test.ts`, `client/screen.tsx`, `client/picker.tsx`, `client/board-view.tsx`, `client/issue-detail.tsx`, `client/agents-view.tsx`
- Modify: `index.client.tsx`, `OVERVIEW.md`, `client/web.ts` (keep only what is used)

**Interfaces:**
- Consumes: all RPCs and types from `shared/contracts.ts`.
- Produces: `COLUMNS = ["backlog", "todo", "in_progress", "in_review", "blocked", "done"]` and `groupByCategory(issues: IssueCard[], showDone: boolean): { category: string; issues: IssueCard[] }[]` in `client/board.ts`.

- [ ] **Step 1: Write the failing test** `client/board.test.ts`, `groups by category, hides done and cancelled by default`: issues in `todo`, `in_progress` (status name "Drafting"), `done`, and `cancelled`. With `showDone = false`, expect columns without `done`, and no cancelled issue anywhere. With `showDone = true`, expect a `done` column. Cancelled is never shown.
- [ ] **Step 2:** Run `node --test client/board.test.ts` and confirm that it fails.
- [ ] **Step 3:** Implement `groupByCategory`. Then build the UI from the spec's Picker, Board, Issue detail, and Agents sections. The screen holds the selection (`all`, a folder id, or a project id), the tab (Board or Agents), the selected issue, and the Done toggle in React state. Queries use `refetchInterval: 30_000`. The header shows "Updated Ns ago" from `dataUpdatedAt`, or the error message with the last good time. Phone: one column at a time with category chips. Register `addScreen({ id: "board", title: "Multica" })` and a sidebar header row with icon `KanbanSquare` that opens it.
- [ ] **Step 4:** Run `node --test client/ server/`, `npm run typecheck`, and the DOM audit `rg -n "document\.|window\.|localStorage|navigator\.|<[a-z]+[ >]|className=|onClick=" client/` (hits only in `client/web.ts`).

### Task 4: Install and verify

- [ ] **Step 1:** Run `paseo plugin install /absolute/path/to/paseo-multica` and `paseo plugin ls`. Expect `multica` to be `running` with no error.
- [ ] **Step 2:** Open the screen in the Paseo app in a wide window and a compact window, with a dark theme. Check that the picker shows the Multica folders and Unfiled, and that the board counts match `multica issue list --project <id>`. Check that the Agents tab lists every agent from `multica agent list`.
- [ ] **Step 3:** Read `paseo plugin logs multica` and confirm that no token appears.

## Changes made during the build

- `summarizeAgent` became `summarizeRuns(runs)`, generic over the run shape. The RPC handlers, people lookup, and agent assembly live in `server/handlers.ts`, so the pure modules stay loadable by `node --test`.
- `fetchFolders` uses `node:https` with `getCACertificates("default")` plus `getCACertificates("system")`. Node's `fetch` rejected the corporate TLS inspection root CA (`SELF_SIGNED_CERT_IN_CHAIN`). The macOS keychain trusts that CA, so `curl` and the Go CLI work with it.
- The header shows the time of day of the last update, not "N s ago", so the header does not need a ticking timer.
- On a phone, the board opens on In Progress when it has issues, and otherwise on the first column that has issues.
- `client/format.ts` holds the shared time formatter. `client/web.ts` was removed because nothing used it.

---

# Addendum plan: search, chat, favorites

Spec: the Addendum section of `docs/superpowers/specs/2026-12-03-multica-board-design.md`.

## Review Focus (addendum)

1. A reply to a reply: Multica nests replies more than one level (seen on a real ticket). Every reply must land under its root thread. Test `buildThreads`.
2. Comment content with quotes, newlines, or `$`: it is passed on stdin, never in argv. Covered by `addComment` using `--content-stdin`.
3. An empty or whitespace-only comment: the client disables Send and the server rejects it.
4. The pins call fails: the favorites row hides and the board still works. The star shows an error toast.
5. A search query that matches nothing: the list shows "No matches", not an empty box.

### Task 5: Server: comments, pins, shared HTTP client

- `server/api.ts` replaces `server/folders.ts`: `multicaApi(method, path, body?)` with the system-CA HTTPS client, plus `fetchFolders`, `listPinnedProjectIds`, `setProjectPin(projectId, pinned)`.
- `server/comments.ts`: pure `buildThreads(comments)` that flattens nested replies under their root, ordered by `created_at`. Test in `server/comments.test.ts`.
- `server/cli.ts`: `runMulticaWithStdin(args, input)` using `spawnProcess`.
- `ACTIVE_RUN_STATUSES` gains `waiting_local_directory`.
- RPCs in `shared/contracts.ts`: `commentsRpc` (`multica.comments`: threads, active agent names, agents for mentions), `addCommentRpc` (`multica.comment.add`: issueId, content, parentId), `pinsRpc` (`multica.pins`), `setPinRpc` (`multica.pin.set`).

### Task 6: Client: search, favorites, chat

- `client/fuzzy.ts`: pure `fuzzyScore(query, text)` and `searchTree(tree, query)`. Test in `client/fuzzy.test.ts`.
- Picker: a search box, ranked flat results, a star on project rows.
- Screen: a favorites chip row under the picker.
- `client/issue-chat.tsx`: threads, Reply, composer, "@ Agent" picker, a working-agents strip, refresh every 5 s while an agent is active.

### Task 7: Reload and verify against live Multica

- Search returns the expected project. Pin and unpin a project, and confirm with `GET /api/pins`. Post one comment on a test issue and confirm with `multica issue comment list`. Then delete the test comment only if the user agrees, because the comment may start an agent run.

## Changes made during the addendum build

- The current-project star sits on the picker row, so it doesn't take a row of its own on a phone.
- `ACTIVE_RUN_STATUSES` includes `waiting_local_directory`, from the `issue runs --active` help.
- A posted comment was not tested live, because a comment may start an agent run and is visible to the team. `runMulticaWithStdin` was tested with a read-only command, with quotes, `$`, and newlines on stdin.

---

# Queue plan

- `IssueCard` gains `lastActivityAt` from `last_activity_at`.
- `client/queue.ts`: pure `buildQueue(issues, categories)`. Filter to the selected status categories, order by `QUEUE_ORDER = ["in_progress", "in_review", "todo", "blocked", "backlog", "done"]`, newest `lastActivityAt` first inside a status. Test in `client/queue.test.ts`.
- `client/queue-view.tsx`: status chips (multi-select, default In Progress + To Do), "n of N", left and right arrows, horizontal swipe (`PanResponder`, core React Native), Refresh, an end-of-queue message. The list freezes on the first arrow, swipe, or send, so a ticket you just answered stays behind you.
- Background send: `MulticaScreen` owns `sendInBackground(issueId, content, parentId)`. Send clears the composer and advances at once. A pending counter shows replies in flight. A failure keeps the text per issue, shows a toast, and prefills that ticket's composer with a Retry banner.
- `IssueChat` gains optional `onSendInBackground` and `failedReply` props. Without them it keeps its current blocking send.
