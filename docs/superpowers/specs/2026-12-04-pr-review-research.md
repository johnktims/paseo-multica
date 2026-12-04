# PR review inside the Multica plugin: research and options

## The ask

Click a diff from a ticket and view it. Ideally, in one place: chat with the agent, leave comments, approve, admin merge. Support several PRs per ticket, because agents often open more than one. Keep the UI from getting cluttered.

## What the data looks like

- Multica can link PRs to issues (`multica issue pull-requests`), but no ticket in the workspace uses it.
- Agents post PR URLs in their comments instead. 10 of 200 tickets reference PRs that way. Five of those have two or three PRs each, across several repos.
- So a ticket's PRs = PR URLs found in its description and comments, plus any PRs Multica has linked. Deduplicated, in the order they first appeared.
- The daemon machine has `gh` logged in, and it can read those repos. Diffs come from `gh pr diff`. Status, checks, reviews, and merge permissions come from one GraphQL query.

## What the Reviews plugin already does (and what can be reused)

The Reviews plugin (`paseo-review`) runs everything through `gh`:

- **Reusable as-is:** the `gh` wrapper, the diff parser and per-file truncation, the action command builders (approve, request changes, admin merge, auto-merge, comment, inline comment), the PR key parser.
- **Reusable with light work:** the Composer, Checks, and Conversation views, and the diff row renderer.
- **Not reusable:** the main screen (one 1,200-line component), and the PR store. Every Reviews action requires the PR to already be in its polled inbox, so it can't act on an arbitrary PR from a ticket.
- **Its safety model is worth keeping:** every action takes two taps. The first tap shows the exact `gh` command. Admin merge only appears when GitHub says you can admin merge.

## Options

1. **Link out to the Reviews plugin.** This is blocked: a Paseo plugin can only open its own screens (`openScreen` throws on others), and a `paseo://` link didn't navigate in testing. It would also send you to a separate inbox that may not hold the PR at all.
2. **Port the PR review pieces into the Multica plugin (recommended).** The ticket shows its PRs as a compact list, and tapping one opens a PR screen: Files (the diff), Checks, and Conversation tabs, plus actions. The ticket screen stays as it is. The PR screen is one tap away, and back returns to the ticket. Chatting with the agent stays where it already works, in the ticket's comments, and the PR screen gets a "Tell the agent" box that posts to the ticket.
3. **Extract a shared package used by both plugins.** That's cleaner long term, but it means restructuring the Reviews plugin first. Worth doing once option 2 settles which pieces both plugins actually need.

## Why option 2 keeps the UI simple

- The ticket screen gets one small "Pull requests" section, which you only see when the ticket has PRs. Each row shows repo#number, state, checks, and +/- lines.
- Everything PR-specific lives on its own screen, so the ticket view doesn't grow tabs.
- Talking to the agent keeps one home: the ticket conversation. Multica routes those comments to the agent. A GitHub PR comment, by contrast, may never reach the Multica agent.

## Safety

- Approve, request changes, admin merge, auto-merge, and PR comments write to GitHub as the `gh` user. Each takes two taps and shows the exact command first.
- Admin merge only shows when GitHub reports `viewerCanMergeAsAdmin`.
- The prototype was tested read-only: listing PRs, diffs, checks, and conversation. The write actions were not run against real PRs.

---

# Inbox queue (decided 2026-12-04)

- Source: the user's unread Multica inbox (`multica inbox list --unread`), one entry per ticket, keyed by its newest notification. It is synced with the Multica web app.
- Order: newest notification first (the user's choice). Each entry shows how long it has waited and who it's from.
- It opens in the existing ticket screen (arrows, swipe, background send) with a fixed list instead of status and assignee chips. The list is frozen when the queue opens.
- Reply: posts in the background, marks that ticket's notifications read (`inbox read --issue`), and jumps to the next ticket.
- Skip: arrows or swipe. The ticket stays unread and sinks as others get newer replies.
- Done: archives the ticket's notifications (`inbox archive <id>`) until something new arrives.
- Snooze: 3 hours, tomorrow (9:00), or 1 week (`inbox snooze <id> --until ...`).
- Entry: an Inbox button with the unread count on the board. The sidebar's resume also covers the inbox queue, through the saved scope `inbox`.
