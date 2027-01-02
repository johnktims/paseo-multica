// Screenshots of the plugin in the dev daemon's web UI, at desktop and phone sizes.
//
//   scripts/dev-daemon.sh start
//   node scripts/screenshot.mjs [--url http://127.0.0.1:6800/] [--out docs/screenshots]
//
// Without --url it reads the port of the dev daemon from $PASEO_DEV_HOME (the same default as
// dev-daemon.sh). Uses the Playwright Chromium build that matches the pinned playwright package.
// The inbox shots archive and snooze tickets and finally archive everything, so restart the dev daemon before each
// run (and between sizes, with --size) to reseed the fixtures.
import { boardInbox, phoneNavigation } from "./board-inbox.mjs";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import zlib from "node:zlib";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { chromium } from "playwright";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const { values } = parseArgs({ options: { url: { type: "string" }, out: { type: "string" }, only: { type: "string" }, size: { type: "string" }, "second-home": { type: "string" }, "third-home": { type: "string" } } });
// --only reply-row: the ticket's Reply action, with a touch check at phone size.
// --only ticket|pr|pr-actions|pr-list|rapid|push: just the ticket page, pull request or rapid review shots (faster while
// working on them). --only hosts: the several-hosts shots (needs --second-home). --only connections: adding a
// connection and switching to it (run against a fresh dev daemon: the connection is saved on the host).
// --only local-help: the local agent tools on Connections and local pushes' routing on Notifications (a fresh
// plain daemon; local-help-local on a PASEO_DEV_NO_MULTICA=1 one, not seeded).
// --only latest: a ticket opened at its latest update, Jump to latest and the setting (every other set turns
// that setting off, so tickets open at the top as their shots expect).
// --only enter: the send key (issue #121; desktop only, a fresh daemon): Enter sends in the ticket comment box, a
// thread reply, the chat panel and a PR comment box, Shift+Enter makes a new line, Enter picks a mention, and
// the setting switched to Cmd/Ctrl+Enter restores the old behaviour.
// --only links: pull requests and tickets named in text open in the plugin (issue #126): chips under a
// description, comments and a chat message, Back to the same scroll offset, no browser tab; the plain
// link and the setting turned off still open the browser. A fresh daemon per size, phone first.
// --only loading: the ticket and the inbox while a slow host is still answering (skeletons).
// --only search: Search across two hosts (needs --second-home, like hosts).
// --only sidebar-view: Inbox in Paseo's desktop sidebar, workspace ticket, collapse and fallback.
// --only sidebar-build: build identity on the main sidebar at both sizes.
// --only sidebar-search: the Inbox sidebar's Search session across ticket jumps (SWE-2523; needs
// --second-home, like search): sources in place, All / Tickets, Back to the same results, Close.
// --only issues-host: switch the Issues header between two hosts and back (needs --second-home).
// --only local: the "Local (Paseo)" connection (issue #88): adds it in the settings, then the board and a
// ticket read from the host's own Paseo workspaces and agents. Run `scripts/dev-daemon.sh seed-local`
// on a fresh dev daemon first.
// --only local-write: the writes on a local connection (issue #89) on a host without Multica: start the
// dev daemon with PASEO_DEV_NO_MULTICA=1 and run `seed-local` first; a fresh daemon per size.
// --only local-inbox: the inbox of a local connection (issue #90) on a host without Multica (start the
// dev daemon with PASEO_DEV_NO_MULTICA=1 and run `seed-local` first; a fresh daemon per size): the
// seeded events (finished, question, failed, permission), replying, allowing a permission, archive
// and Undo, snooze, an agent finishing while the list is open (timed, and the rows on screen must not
// move), the rail count, Jump to next walking the unread rows, and the Working badge on the board.
// With --second-home (a Multica fake host, FAKE_MULTICA_FIXTURES=ops) also the merged inbox.
// --only local-empty: a host without Multica and without any Paseo project (start the dev daemon
// with PASEO_DEV_NO_MULTICA=1 and don't seed it): the board, New ticket and Agents say how to start.
// --only local-waiting: an agent waiting on a permission (issue #96) on a host without Multica
// (PASEO_DEV_NO_MULTICA=1, then `seed-local`; a fresh daemon per size): "Waiting on you" on the board
// card, first in the Working list, on the inbox row and in the ticket header; Allow, and it works again.
// --only local-check: browser checks on a local connection (PASEO_DEV_NO_MULTICA=1 and
// PASEO_DEV_SNOOZE_SECONDS=20, then `seed-local`; a fresh daemon per size): assigning an agent and
// model from the grouped picker; an agent calling the plugin's tools (its note and status show on
// the ticket); Deny on a permission; a snoozed row coming back when the snooze runs out; a comment
// whose answer is lost on the way back, retried and delivered exactly once.
// --only hop: archiving an inbox ticket whose next one is on the other host keeps Undo (needs
// --second-home), then measures the small controls' tap areas.
// --only chat-everywhere: the Chat button on every Multica screen (issue #105): same place, opens the
// chat; the wide panel kept across screens; the phone's sheet over a ticket mid-thread (scroll and
// draft kept); the settings tabs' button; Mod+J, the Command Center and the sidebar from outside
// Multica. A fresh daemon per size.
// --only theme: the Multica theme (issue #103): the board, a ticket, the inbox and a chat in dark mode;
// the board and a ticket with the setting off (the Paseo theme); the setting, checking that turning it
// off recolours the plugin at once, without a reload. A fresh daemon per size.
// --only keys: keyboard shortcuts (needs a Paseo app after 0.19.2, so start the dev daemon with PASEO_DEV_BIN).
// --only outbox: sending comments (issue #68) with the fake's latency and failures; checks order, exactly
// once, Retry, a reload mid-send and the alert after moving on. A fresh daemon per size.
// --only update: Settings → Plugin version across three hosts (issue #189): this one installed from a
// Git repository one commit behind (`dev-daemon.sh install-git` then `bump`), --second-home on a folder
// install that the script moves to Git and then to a commit Paseo refuses (`break`), and --third-home
// on the plugin from before #189. Update all hosts updates this host for real (the page keeps
// running and picks up the new client code without a reload) and reports the other's failure.
// A fresh trio per size.
// --only send: sending while scrolled up (issue #71), with an 8 s send: measures that the page scrolls
// once so your comment's bottom sits above the composer, and stays put when the send completes. Also
// a thread reply. A fresh daemon per size.
const only = values.only ?? null;
// --size desktop|phone: one size only. The inbox shots archive and snooze for real, so for a clean set run each size
// against a freshly started dev daemon.
const sizes = values.size ? [values.size] : ["desktop", "phone"];
const home = process.env.PASEO_DEV_HOME || join(process.env.TMPDIR || tmpdir(), "paseo-multica-dev");
const url = values.url ?? `http://127.0.0.1:${readFileSync(join(home, "port"), "utf8").trim()}/`;
const out = resolve(values.out ?? join(repo, "docs/screenshots"));
mkdirSync(out, { recursive: true });

// SHOT_SCHEME=dark takes the sets in dark mode (use another --out so the light PNGs stay).
const SCHEME = process.env.SHOT_SCHEME === "dark" ? "dark" : "light";
const SIZES = {
  desktop: { width: 1440, height: 900 },
  phone: { width: 390, height: 844 },
};
const TICKET = /^LUM-1: /;

// The board has loaded: a card shows (its header has no "Updated" line since issue #111).
async function boardReady(page) {
  await page.getByRole("button", { name: /^[A-Z]+-\d+: / }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
}

async function settle(page, ms = 800) {
  // Rotation waits for the visible screen and its draft fields while live requests keep running.
  if (only !== "rotate") await page.waitForLoadState("networkidle").catch(() => {});
  await page.waitForTimeout(ms);
}

// First run in a fresh browser: skip onboarding and allow the plugin, in whatever order they show.
// The host is relabelled "Laptop" so the machine's own name stays out of the screenshots.
// Every set but --only latest opens tickets at the top, as its shots were framed: "Open tickets at
// the latest update" (on by default) is turned off on this browser's device settings.
async function openApp(page, compact) {
  await page.goto(url);
  await passOnboarding(page, compact);
  const relabelled = await page.evaluate(({ atLatest, splitInbox }) => {
    let changed = false;
    const registry = JSON.parse(localStorage.getItem("@paseo:daemon-registry") || "[]");
    if (registry[0] && registry[0].label !== "Laptop") {
      registry[0].label = "Laptop";
      localStorage.setItem("@paseo:daemon-registry", JSON.stringify(registry));
      changed = true;
    }
    const key = "@paseo:plugin-device-settings:multica/navigation";
    const saved = JSON.parse(localStorage.getItem(key) || '{"version":1,"values":{}}');
    if ((saved.values.openTicketsAtTop ?? false) === atLatest || (saved.values.splitInbox ?? true) !== splitInbox) {
      localStorage.setItem(key, JSON.stringify({ version: saved.version, values: { ...saved.values, openTicketsAtTop: !atLatest, splitInbox: splitInbox ? undefined : false } }));
      changed = true;
    }
    return changed;
  }, { atLatest: only === "latest" || only === "attachments", splitInbox: ["inbox-home", "sidebar-search", "phone-inbox-poc", "priority-inbox", "needs-me", "inbox-density", "inbox-filters", "inbox-usability", "sidebar-chat", "sidebar-build"].includes(only) });
  if (relabelled) {
    await page.reload();
    await passOnboarding(page, compact);
  }
}

async function passOnboarding(page, compact) {
  const sidebarItem = page.getByTestId("plugin-sidebar-multica-board");
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    const skip = page.getByText("Skip setup", { exact: true });
    const allow = page.getByTestId("plugin-execution-approval-allow");
    if (await skip.isVisible().catch(() => false)) await skip.click({ timeout: 2000 }).catch(() => {});
    else if (await allow.isVisible().catch(() => false)) await allow.click({ timeout: 2000 }).catch(() => {});
    // Paseo adds the item once the plugin is allowed to run. A phone keeps it in the closed drawer, so
    // there it only has to exist: no approval on screen yet can mean its sheet is still to come. The
    // Multica sidebar view, once picked, takes the item's place.
    else if (compact ? (await sidebarItem.or(page.getByTestId("plugin-sidebar-view")).count()) > 0 : await sidebarItem.isVisible().catch(() => false)) {
      await page.waitForTimeout(500);
      if (!(await skip.isVisible().catch(() => false)) && !(await allow.isVisible().catch(() => false))) return;
    }
    await page.waitForTimeout(250);
  }
  throw new Error("Paseo web UI did not get past onboarding and plugin approval");
}

async function openMultica(page, compact) {
  if (compact) {
    // A workspace keeps its own menu button in the page beside the hidden ones of other screens.
    const menu = page.getByTestId("menu-button").filter({ visible: true }).first();
    if (await menu.isVisible().catch(() => false)) await menu.click();
  }
  await page.getByTestId("plugin-sidebar-multica-board").click();
}

// The Multica navigation is in the desktop rail and the phone's Multica menu.
async function navTo(page, compact, name, { track = false } = {}) {
  const inbox = name instanceof RegExp && name.test("Inbox, 1 unread");
  const inboxList = page.getByRole("tab", { name: "Show Archived", exact: true }).filter({ visible: true }).first();
  if (compact && inbox && await inboxList.isVisible()) return;
  if (inbox) await boardInbox(page, compact);
  else if (compact) await phoneNavigation(page);
  await page.getByRole("button", { name }).filter({ visible: true }).first().click();
  if (track) {
    await page.waitForTimeout(150);
    await page.evaluate(() => window.__moves.seen.clear());
  }
  await settle(page, 500);
}

async function phoneHomeFromInbox(page) {
  await phoneNavigation(page);
  await settle(page, 600);
}

async function openBoard(page, compact) {
  await openMultica(page, compact);
  if (compact) {
    await phoneNavigation(page);
    await settle(page, 800);
    await shoot(page, "phone-nav");
  }
  await navTo(page, compact, /^Issues/);
  await boardReady(page);
  await settle(page);
}

async function closeTicket(page, compact) {
  if (compact) await page.goBack();
  else await page.getByRole("button", { name: "Back to board" }).click();
  await settle(page, 500);
}

async function openTicket(page, name, waitForText) {
  await page.getByRole("button", { name }).filter({ visible: true }).first().click();
  await page.getByText(waitForText, { exact: false }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
  await settle(page);
}

// Slow loads (issue on loading states): the fake answers reads 2.5 s late, so the ticket and the inbox
// are shot while they show their skeletons (and, on the ticket, the key and title the board knew).
async function shootLoading(page, label, compact) {
  const control = join(home, "fake-multica", "comment-control.json");
  writeFileSync(control, JSON.stringify({ readDelayMs: 2500 }));
  try {
    await page.getByRole("button", { name: TICKET }).first().click();
    await page.getByRole("button", { name: "Loading ticket" }).or(page.getByLabel("Loading ticket")).first().waitFor({ timeout: 10_000 });
    await shoot(page, `${label}-loading-ticket`);
    // A phone keeps the board mounted behind the ticket, and its card previews this comment hidden.
    await page.getByText("Understood, timeouts only", { exact: false }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
    await closeTicket(page, compact);
    // A reload empties the client's cache, so the inbox has to be asked for again.
    await page.reload();
    await passOnboarding(page, compact);
    await navTo(page, compact, /^Inbox/);
    await page.getByLabel("Loading", { exact: true }).first().waitFor({ timeout: 10_000 }).catch(async () => {
      await shoot(page, `${label}-loading-debug`);
      throw new Error("the inbox skeleton never showed");
    });
    await shoot(page, `${label}-loading-inbox`);
    console.log(`${label}: shot the slow ticket and inbox`);
  } finally {
    rmSync(control, { force: true });
  }
}

async function expectInViewport(locator, description) {
  await locator.waitFor({ timeout: 15_000 });
  const visible = await locator.evaluate((node) => new Promise((resolve) => {
    const finish = (result) => {
      clearTimeout(timer);
      observer.disconnect();
      resolve(result);
    };
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.intersectionRatio >= 0.5) finish(true);
    }, { threshold: 0.5 });
    const timer = setTimeout(() => finish(false), 4000);
    observer.observe(node);
  }));
  if (!visible) throw new Error(`${description} did not scroll into view`);
}

// Make the opening target far enough down its own thread that jumping to the card fails.
function seedLatestTargets() {
  const path = join(home, "fake-multica", "state.json");
  const state = JSON.parse(readFileSync(path, "utf8"));
  const comment = (prefix) => state.comments.find((row) => row.content.startsWith(prefix));
  const runRoot = comment("Only timeouts please.");
  const runTrigger = comment("Understood, timeouts only");
  const olderComment = comment("@Builder please pick this up.");
  const reviewRoot = comment("Review notes:");
  for (const row of [runRoot, reviewRoot]) {
    row.content += Array.from({ length: 27 }, (_, i) => `\n\nTest note ${i + 1}. Follow up on the cases listed above before the next pass.`).join("");
  }
  state.runs.find((run) => run.issue_id === runRoot.issue_id && run.status === "running").trigger_comment_id = runTrigger.id;
  state.notifications.find((notice) => notice.comment_id === runTrigger.id).comment_id = olderComment.id;
  writeFileSync(path, JSON.stringify(state));
}

// Opening at the latest update (issue #57), on by default: LUM-1 opens at its live run with the
// context bar in the header; scrolled up, Jump to latest floats over the page; and the setting.
async function shootLatest(page, label, compact) {
  const visibleText = (text) => page.getByText(text, { exact: false }).filter({ visible: true }).first();
  const openDelayed = async (ticket, description) => {
    commentControl({ listDelayMs: 2000 });
    try {
      await page.getByRole("button", { name: ticket }).first().click();
      await visibleText(description).waitFor({ timeout: 15_000 });
      await page.getByLabel("Loading ticket", { exact: true }).first().waitFor({ timeout: 1000 });
      await page.getByLabel("Loading ticket", { exact: true }).first().waitFor({ state: "hidden", timeout: 15_000 });
    } finally {
      commentControl(null);
    }
  };
  const runRow = page.getByLabel("Builder is working", { exact: true })
    .filter({ has: page.getByRole("button", { name: "Show transcript", exact: true }), visible: true }).first();
  await openDelayed(TICKET, "Card declines caused by network blips");
  await expectInViewport(runRow, "The delayed live run row");
  const bar = page.getByRole("button", { name: /Scroll to the top$/ }).filter({ visible: true }).first();
  await bar.waitFor({ timeout: 15_000 });
  await settle(page, 1500);
  await shoot(page, `${label}-ticket-latest`);
  await page.mouse.move(compact ? 195 : 850, compact ? 420 : 450);
  await page.mouse.wheel(0, -500);
  await page.getByRole("button", { name: /^Jump to latest/ }).waitFor({ timeout: 10_000 });
  await settle(page, 800);
  await shoot(page, `${label}-ticket-jump-latest`);
  await page.getByRole("button", { name: /^Jump to latest/ }).click();
  await expectInViewport(runRow, "The live run row after tapping Jump to latest");
  await page.getByRole("button", { name: /^Jump to latest/ }).waitFor({ state: "hidden", timeout: 10_000 });
  await bar.click();
  if (compact) {
    // The phone's context row is always on (the page's own title names the list, not the ticket), so
    // it never hides; tapping it scrolls to the top, which brings the Latest pill back.
    await page.getByRole("button", { name: /^Jump to latest/ }).waitFor({ timeout: 10_000 });
  } else {
    await page.getByRole("button", { name: /Scroll to the top$/ }).filter({ visible: true }).first().waitFor({ state: "hidden", timeout: 10_000 });
  }
  await closeTicket(page, compact);
  if (compact) await page.getByRole("tab", { name: /^In Review, /i }).first().click();
  await openDelayed(/^LUM-3: /, "Shipping, payment, review.");
  await expectInViewport(visibleText("Yes, pushing a fix for the coupon."), "The delayed newest reply");
  await closeTicket(page, compact);

  const openNavigationSettings = async () => {
    await page.goto(`${url}settings`);
    await page.getByText("Plugins", { exact: true }).first().click();
    await page.getByText("multica", { exact: true }).first().click();
    await page.getByTestId("plugin-settings-tab-navigation").click();
  };
  await openNavigationSettings();
  const setting = page.getByTestId("multica-open-at-latest").first();
  await setting.waitFor({ timeout: 30_000 });
  await setting.scrollIntoViewIfNeeded();
  await settle(page, 1000);
  await shoot(page, `${label}-ticket-latest-setting`);
  const openAtLatest = (checked) => page.getByRole("switch", { name: "Open tickets at the latest update", checked }).first();
  await openAtLatest(true).click();
  await openAtLatest(false).waitFor({ timeout: 10_000 });
  await openNavigationSettings();
  await openAtLatest(false).waitFor({ timeout: 10_000 });
  await page.goto(url);
  await passOnboarding(page, compact);
  await openBoard(page, compact);
  await openTicket(page, TICKET, "Understood, timeouts only");
  await expectInViewport(visibleText("Card declines caused by network blips"), "The description with opening at the latest switched off");
  console.log(`${label}: the off setting persisted after reload and a board open stayed at the top`);

  await closeTicket(page, compact);
  await navTo(page, compact, /^Inbox, \d+ unread$/);
  await page.getByRole("button", { name: /^Retry failed card payments.*?, (un)?read$/ }).filter({ visible: true }).first().click();
  await expectInViewport(runRow, "The latest activity after opening from Inbox");
  await shoot(page, `${label}-inbox-latest`);

  const state = fakeState();
  const ticket = state.issues.find((issue) => issue.identifier === "LUM-1");
  const serverId = readFileSync(join(home, "server-id"), "utf8").trim();
  const params = new URLSearchParams({ "param.issueId": ticket.id, "param.scope": "all", "param.connection": "default", "param.latest": "push-lum-1" });
  await page.goto(`${url}h/${serverId}/plugin/multica/surface/issue?${params}`);
  await expectInViewport(runRow, "The latest activity after following a push deep link");
  await shoot(page, `${label}-push-ticket-latest`);
  console.log(`${label}: Inbox and push deep links reach latest activity with the board preference off`);

  const comment = state.comments.find((row) => row.content.startsWith("@Builder please pick this up."));
  params.delete("param.latest");
  params.set("param.comment", comment.id);
  await page.goto(`${url}h/${serverId}/plugin/multica/surface/issue?${params}`);
  await expectInViewport(visibleText("please pick this up. The retry should reuse"), "The comment named in an explicit link");

  const review = state.issues.find((issue) => issue.identifier === "LUM-3");
  state.activities.push({
    id: "latest-test-priority", issue_id: review.id, type: "activity", action: "priority_changed",
    actor_type: "member", actor_id: state.me, actor_name: "Team member",
    details: { to: "urgent" }, created_at: new Date().toISOString(),
  });
  writeFileSync(join(home, "fake-multica", "state.json"), JSON.stringify(state));
  params.delete("param.comment");
  params.set("param.issueId", review.id);
  params.set("param.latest", "push-lum-3");
  await page.goto(`${url}h/${serverId}/plugin/multica/surface/issue?${params}`);
  await expectInViewport(visibleText("set priority to Urgent"), "The latest field change after an older reply");
  console.log(`${label}: an explicit comment link kept its target and a newer timeline event took precedence over an older reply`);
}

// Use FAKE_MULTICA_HEAVY=1 and FAKE_MULTICA_SCALE=80 with --only comment-paging.
async function shootCommentPaging(page, label) {
  const long = fakeState().issues.find((issue) => issue.title === "Long thread: roll out payment retries");
  if (!long) throw new Error("Start the dev daemon with FAKE_MULTICA_HEAVY=1 and FAKE_MULTICA_SCALE=80");
  const visibleText = (text) => page.getByText(text, { exact: false }).filter({ visible: true }).first();
  const serverId = readFileSync(join(home, "server-id"), "utf8").trim();
  const log = join(home, "fake-multica", "calls.log");
  const offset = readFileSync(log, "utf8").length;
  const params = new URLSearchParams({ "param.issueId": long.id, "param.scope": "all", "param.connection": "default" });
  await page.goto(`${url}h/${serverId}/plugin/multica/surface/issue?${params}`);
  await visibleText("Update 3:").waitFor({ timeout: 15_000 });
  if (await visibleText("Update 242:").count()) throw new Error("Opening at the top loaded the latest comment");
  await page.getByRole("button", { name: /^Jump to latest/ }).filter({ visible: true }).first().click();
  await expectInViewport(visibleText("Update 242:"), "The newest comment after jumping across a 240-comment ticket");
  if (await visibleText("Update 3:").count()) throw new Error("Jump to latest kept the first comment window mounted");
  await shoot(page, `${label}-ticket-paged-latest`);
  await page.getByRole("button", { name: "Load older comments" }).click();
  await visibleText("Update 210:").waitFor({ timeout: 15_000 });
  const reads = readFileSync(log, "utf8").slice(offset).split("\n")
    .filter((line) => line.includes(`issue comment list ${long.id}`));
  if (reads.length === 0 || reads.some((line) => !line.includes("--roots-only --summary") && !line.includes("--tail"))) {
    throw new Error("The long ticket made an unbounded comment read");
  }
  console.log(`${label}: a 240-comment ticket opened with a bounded window, jumped to the newest one and loaded an older page`);
}

// The execution log on a ticket with 40 finished runs, one running and one queued (SWE-3029): every
// row whole, with its time, and no two alike. Use FAKE_MULTICA_HEAVY=1 and FAKE_MULTICA_SCALE=80.
async function shootRunLog(page, label, compact) {
  const state = fakeState();
  const long = state.issues.find((issue) => issue.title === "Long thread: roll out payment retries");
  if (!long) throw new Error("Start the dev daemon with FAKE_MULTICA_HEAVY=1 and FAKE_MULTICA_SCALE=80");
  const finished = state.runs.filter((run) => run.issue_id === long.id);
  const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();
  const live = (id, status, started) => ({ ...finished[0], id, status, usage: [], created_at: ago(3), started_at: started, completed_at: null });
  state.runs.push(live("run-log-running", "running", ago(2)), live("run-log-queued", "queued", null));
  writeFileSync(join(home, "fake-multica", "state.json"), JSON.stringify(state));
  const serverId = readFileSync(join(home, "server-id"), "utf8").trim();
  const params = new URLSearchParams({ "param.issueId": long.id, "param.scope": "all", "param.connection": "default" });
  await page.goto(`${url}h/${serverId}/plugin/multica/surface/issue?${params}`);
  if (compact) await page.getByRole("button", { name: "Show properties" }).click({ timeout: 30_000 });
  const heading = page.getByText("Execution log", { exact: true }).filter({ visible: true }).first();
  await heading.waitFor({ timeout: 30_000 });
  const rows = page.getByLabel(/, (Builder|Reviewer), (completed|failed|running|queued)$/).filter({ visible: true });
  await waitUntil(async () => (await rows.count()) === finished.length + 2, `the log lists ${finished.length + 2} runs`);
  const seen = await rows.evaluateAll((items) => items.map((row) => ({
    text: row.innerText.replace(/\s+/g, " "),
    cut: [row, ...row.querySelectorAll("*")].some((el) => el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0 || el.scrollHeight > el.clientHeight + 1 && el.clientHeight > 0),
  })));
  const cut = seen.filter((row) => row.cut);
  if (cut.length) throw new Error(`${cut.length} of ${seen.length} execution log rows are cut, such as ${JSON.stringify(cut[0].text)}`);
  const timeless = seen.filter((row) => !/\d{1,2}:\d{2}/.test(row.text));
  if (timeless.length) throw new Error(`${timeless.length} execution log rows don't say when they ran, such as ${JSON.stringify(timeless[0].text)}`);
  if (new Set(seen.map((row) => row.text)).size !== seen.length) throw new Error("two execution log rows read the same");
  console.log(`${label}: ${seen.length} execution log rows, each whole and different: ${JSON.stringify(seen.slice(0, 3).map((row) => row.text))}`);
  await heading.evaluate((el) => el.scrollIntoView({ block: "start" }));
  await settle(page, 600);
  await shoot(page, `${label}-run-log`);
}

// The ticket page: LUM-1 has a running agent, LUM-3 older activities and a review thread.
async function checkReplyRow(page, label, compact) {
  await openTicket(page, TICKET, "Understood, timeouts only");
  const first = page.getByRole("button", { name: "Reply to Alex Rivera", exact: true });
  const firstBox = page.getByRole("textbox", { name: "Reply to Alex Rivera", exact: true });
  await first.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await shoot(page, `${label}-ticket-reply-row`);
  if (!compact) return;

  const scroller = await markScroller(page, first, "reply-row");
  const before = await scrollTopNow(scroller);
  const row = await first.boundingBox();
  if (row.height < 44 || row.width < 160) throw new Error("Expected a full-width, 44 px Reply action");
  const x = row.x + row.width * 0.7;
  const y = row.y + row.height / 2;
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    for (let step = 1; step <= 8; step++) {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y + step * 15 }] });
      await page.waitForTimeout(16);
    }
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await page.waitForFunction((top) => document.querySelector('[data-scroll-check="reply-row"]').scrollTop < top - 20, before, { timeout: 5000 });
    if (await page.getByRole("textbox", { name: /^Reply to / }).count()) throw new Error("Swiping Reply opened a composer");
  } finally {
    await cdp.detach();
  }

  await first.tap({ position: { x: row.width * 0.7, y: row.height / 2 } });
  await firstBox.waitFor({ timeout: 5000 });
  await firstBox.blur();
  await first.waitFor({ timeout: 5000 });

  await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: new URL(url).origin });
  const copyLink = page.getByRole("button", { name: "Copy link to Sam Okafor's comment", exact: true });
  await copyLink.tap();
  await page.waitForFunction(async () => (await navigator.clipboard.readText()).includes("/issues/LUM-1#comment-"), undefined, { timeout: 5000 });
  if (await page.getByRole("textbox", { name: /^Reply to / }).count()) throw new Error("Copy link opened a reply composer");

  const second = page.getByRole("button", { name: "Reply to Sam Okafor", exact: true });
  const secondBox = page.getByRole("textbox", { name: "Reply to Sam Okafor", exact: true });
  await second.getByText("Reply", { exact: true }).tap();
  await secondBox.waitFor({ timeout: 5000 });
  await secondBox.blur();
  await second.waitFor({ timeout: 5000 });
  console.log("phone: swiping Reply scrolls, its blank space and label open their own threads, and Copy link works");
}

async function shootTicket(page, label, compact) {
  await openTicket(page, TICKET, "Understood, timeouts only");
  await shoot(page, `${label}-ticket`);
  const runRow = page.getByLabel("Builder is working", { exact: true }).last();
  await runRow.scrollIntoViewIfNeeded();
  await settle(page, 1200);
  await shoot(page, `${label}-ticket-run`);
  await page.getByRole("button", { name: "Show transcript", exact: true }).click();
  await page.getByText('rg -n "isRetryable"', { exact: false }).first().waitFor({ timeout: 15_000 });
  await page.getByRole("button", { name: "Hide transcript", exact: true }).evaluate((el) => el.scrollIntoView({ block: "center" }));
  await settle(page, 800);
  await shoot(page, `${label}-ticket-transcript`);
  await page.getByRole("button", { name: "Hide transcript", exact: true }).click();
  await page.getByRole("button", { name: "Stop run", exact: true }).click();
  await page.getByRole("button", { name: "Confirm stop run" }).waitFor({ timeout: 10_000 });
  await settle(page, 600);
  await shoot(page, `${label}-ticket-stop`);
  // Only looks: the run keeps going.
  await page.getByRole("button", { name: "Keep running" }).click();
  await settle(page, 600);

  // LUM-3 is LUM-1's sub-issue.
  await page.getByRole("button", { name: "Open sub-issue LUM-3" }).click();
  await page.getByText("Review notes", { exact: false }).first().waitFor({ timeout: 30_000 });
  await page.getByRole("button", { name: /^Show \d+ activities$/ }).first().waitFor({ timeout: 15_000 });
  await page.getByText("Review notes", { exact: false }).first().scrollIntoViewIfNeeded();
  await settle(page, 600);
  await shoot(page, `${label}-ticket-thread`);
  await page.getByRole("button", { name: /^Show \d+ activities$/ }).first().click();
  await settle(page, 600);
  await shoot(page, `${label}-ticket-activities`);
  if (compact) {
    const toggle = page.getByRole("button", { name: "Show properties" });
    await toggle.scrollIntoViewIfNeeded();
    await toggle.click();
    await page.getByText("Execution log", { exact: true }).waitFor({ timeout: 10_000 });
    await page.getByRole("button", { name: "Hide properties" }).evaluate((el) => el.scrollIntoView({ block: "center" }));
  } else {
    await page.getByRole("button", { name: "Change status" }).click();
    await page.getByRole("button", { name: "Set status Done" }).waitFor({ timeout: 10_000 });
  }
  await settle(page, 600);
  await shoot(page, `${label}-ticket-properties`);
  await closeTicket(page, compact);
}

// Mentions in the comment box (issue #153): picking Reviewer shows "@Reviewer" in the box, not its
// Markdown link; deleting into it removes it whole; the draft keeps it across leaving the ticket; the
// comment Multica gets has the link.
async function shootMention(page, label, compact) {
  await openTicket(page, TICKET, "Understood, timeouts only");
  const box = page.getByRole("textbox", { name: "Comment", exact: true });
  const value = () => box.inputValue();
  const expectValue = async (expected, what) => {
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline && (await value()) !== expected) await page.waitForTimeout(100);
    const seen = await value();
    if (seen !== expected) throw new Error(`${what}: the box has ${JSON.stringify(seen)}, wanted ${JSON.stringify(expected)}`);
  };
  await box.click();
  await page.getByRole("button", { name: "Mention an agent", exact: true }).click();
  await page.getByRole("button", { name: "Mention Reviewer", exact: true }).click();
  await page.keyboard.type("can you double-check the layout?");
  await expectValue("@Reviewer can you double-check the layout?", "after picking Reviewer");
  await settle(page, 400);
  await shoot(page, `${label}-ticket-mention`);
  // Delete on its first character takes the whole mention. Control+Home, not Home: on a phone the
  // text wraps and Home only goes to the start of the caret's visual line.
  await box.press("Control+Home");
  await page.keyboard.press("Delete");
  await expectValue(" can you double-check the layout?", "Delete on the mention");
  // "@rev" and the first suggestion: Enter on desktop, a tap on a phone (Return types a new line).
  await box.press("ControlOrMeta+a");
  await page.keyboard.press("Backspace");
  await page.keyboard.type("@rev");
  if (compact) await page.getByRole("button", { name: "Mention Reviewer", exact: true }).click();
  else await page.keyboard.press("Enter");
  await page.keyboard.type("please check");
  await expectValue("@Reviewer please check", "after @rev");
  // Backspace into it from the end removes it whole too, and the text after it stays.
  await box.press("Control+End");
  for (let i = 0; i < "please check".length + 1; i++) await page.keyboard.press("Backspace");
  await expectValue("@Reviewer", "Backspace up to the mention");
  await page.keyboard.press("Backspace");
  await expectValue("", "Backspace into the mention");
  await page.keyboard.type("@rev");
  if (compact) await page.getByRole("button", { name: "Mention Reviewer", exact: true }).click();
  else await page.keyboard.press("Enter");
  await page.keyboard.type("please check");
  // The draft survives leaving the ticket.
  await closeTicket(page, compact);
  await openTicket(page, TICKET, "Understood, timeouts only");
  await expectValue("@Reviewer please check", "the draft after leaving the ticket");
  await page.getByRole("button", { name: "Send comment", exact: true }).click();
  await expectValue("", "after sending");
  await waitUntil(() => {
    const state = JSON.parse(readFileSync(join(home, "fake-multica", "state.json"), "utf8"));
    return state.comments.some((comment) => /^\[@Reviewer\]\(mention:\/\/agent\/[0-9a-f-]+\) please check$/.test(comment.content));
  }, "the comment reaches the fake with the mention's link");
  console.log(`${label}: mention shown as @Reviewer, removed whole, kept in the draft, sent as its link`);
  await closeTicket(page, compact);
}

// The PR review screen against the fake gh: lumen-demo/checkout-web#101, linked to LUM-1.
// Every step clicks the real control, so this doubles as a walk through the review flow.
async function shootPr(page, label, compact) {
  const button = (name) => page.getByRole("button", { name, exact: true });
  await openTicket(page, TICKET, "Understood, timeouts only");
  await page.getByRole("button", { name: "Open pull request lumen-demo/checkout-web number 101" }).click();
  await page.getByText("Retry card payments once on a gateway timeout").filter({ visible: true }).first().waitFor({ timeout: 30_000 });
  // Issue #152: a PR opens on Conversation, whose first card says what needs the reader (checks, review
  // state, open threads), in view without a tap.
  const overview = page.getByLabel("Pull request overview").filter({ visible: true }).first();
  await overview.waitFor({ timeout: 30_000 });
  if (await page.getByText("Outdated, or outside the lines shown").filter({ visible: true }).first().isVisible()) throw new Error("a PR must open on Conversation, not Files");
  for (const text of [/checks? failed/, /review/i, /unresolved thread/]) {
    if (!(await overview.getByText(text).first().isVisible())) throw new Error(`overview lacks ${text}`);
  }
  const overviewBox = await overview.boundingBox();
  if (!overviewBox || overviewBox.y + overviewBox.height > SIZES[compact ? "phone" : "desktop"].height) throw new Error(`overview not in view: ${JSON.stringify(overviewBox)}`);
  await settle(page, 600);
  await shoot(page, `${label}-pr-overview`);
  console.log(`${label}: a PR opens on its overview`);
  if (!compact) {
    // Issue #152: opened from a ticket, the PR keeps the rail and has a Back to that ticket, where
    // the ticket page's own Back sits (first in the header's row).
    await page.getByRole("button", { name: /^Pull requests, \d+ need your review$/ }).filter({ visible: true }).first().waitFor({ timeout: 10_000 });
    const back = page.getByRole("button", { name: "Back to ticket", exact: true });
    const box = await back.boundingBox();
    if (!box || box.y > 80) throw new Error(`Back must sit in the top row: ${JSON.stringify(box)}`);
    await back.click();
    await page.getByText("Understood, timeouts only", { exact: false }).first().waitFor({ timeout: 30_000 });
    await page.getByRole("button", { name: "Open pull request lumen-demo/checkout-web number 101" }).click();
    await overview.waitFor({ timeout: 30_000 });
    console.log(`${label}: the PR has the rail and a Back to its ticket`);
    // A and M focus what the keyboard acts on, never the dialog's Close button: typing a summary
    // keeps the sheet open, Mod+Enter shows the command, Esc closes.
    const focused = () => page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.tagName ?? "");
    await page.keyboard.press("a");
    await page.getByRole("textbox", { name: "Review summary" }).waitFor({ timeout: 10_000 });
    await settle(page, 600);
    if ((await focused()) !== "Review summary") throw new Error(`A must focus the summary, not ${await focused()}`);
    await page.keyboard.type("ok then");
    await settle(page, 300);
    if ((await page.getByRole("textbox", { name: "Review summary" }).inputValue()) !== "ok then") throw new Error("the summary didn't take what was typed (the sheet closed?)");
    await page.keyboard.press("Control+Enter");
    await page.getByRole("button", { name: /^Confirm / }).first().waitFor({ timeout: 10_000 });
    await page.keyboard.press("Escape");
    await page.getByRole("textbox", { name: "Review summary" }).waitFor({ state: "hidden", timeout: 10_000 });
    await settle(page, 400);
    await page.keyboard.press("m");
    await page.getByText("Update the branch").filter({ visible: true }).first().waitFor({ timeout: 10_000 });
    await settle(page, 600);
    const inMerge = await focused();
    if (!/merge|squash|rebase/i.test(inMerge) || /close/i.test(inMerge)) throw new Error(`M must focus the merge controls, not ${inMerge}`);
    await page.keyboard.press("Escape");
    await settle(page, 600);
    console.log(`${label}: A focused the summary, M the merge method (${inMerge}), Esc closed each`);
  }
  // A row opens the tab behind it (Checks), and the PR comes back to Files for the rest.
  await overview.getByRole("button", { name: /checks? failed/ }).click();
  await button("Review command for Re-run failed jobs").waitFor({ timeout: 10_000 });
  await page.getByRole("tab", { name: /^Show Files/ }).click();
  await page.getByText("Outdated, or outside the lines shown").filter({ visible: true }).first().waitFor({ timeout: 30_000 });
  await settle(page, 1000);
  await shoot(page, `${label}-pr-top`);
  if (compact) {
    await button("Show the file list").click();
    await page.getByRole("button", { name: "Jump to docs/payments.md" }).waitFor({ timeout: 10_000 });
    await settle(page, 500);
    await shoot(page, `${label}-pr-file-list`);
  }
  // Viewed: ticked in the list, the file folds.
  // On a phone the file list is a sheet over the diff, whose own "Viewed" box for the file is also in
  // the page behind it (first in the DOM, covered by the sheet): tick the one in the list.
  const viewed = page.getByRole("checkbox", { name: "Viewed docs/payments.md" });
  await (compact ? viewed.last() : viewed.first()).click();
  await page.getByRole("button", { name: "Jump to src/config/defaults.ts" }).click();
  await page.getByText("Name the unit so nobody reads it as seconds", { exact: false }).filter({ visible: true }).first().waitFor({ timeout: 10_000 });
  await settle(page, 800);
  await shoot(page, `${label}-pr-thread`);
  // Reply in a thread, then resolve and unresolve it.
  await button("Reply to morgan-ops").first().click();
  await page.getByRole("textbox", { name: "Reply", exact: true }).fill("Agreed, adding the unit.");
  await button("Send reply").click();
  await page.getByText("Agreed, adding the unit.").filter({ visible: true }).first().waitFor({ timeout: 15_000 });
  console.log(`${label}: replied in a thread`);
  if (compact) {
    await button("Show the file list").click();
  }
  await page.getByRole("button", { name: "Jump to src/payments/client.ts" }).click();
  await settle(page, 600);
  // More context above the second file's hunk.
  await page.getByRole("button", { name: /^Show 3 hidden lines above in src\/payments\/client\.ts$/ }).click();
  await page.getByText("amountCents: number;", { exact: false }).filter({ visible: true }).first().waitFor({ timeout: 10_000 });
  console.log(`${label}: expanded hidden lines`);
  await button("Resolve thread").first().click();
  await page.getByRole("button", { name: /^Show resolved thread by riley-qa/ }).filter({ visible: true }).first().waitFor({ timeout: 15_000 });
  console.log(`${label}: resolved a thread`);
  // A range comment: tap one line, then shift-click (wide) or long-press then tap (phone) another.
  if (compact) await button("Show the file list").click();
  await page.getByRole("button", { name: "Jump to src/payments/retry.ts" }).click();
  await settle(page, 600);
  await button("Added 10 of src/payments/retry.ts").click();
  if (compact) {
    await button("Added 9 of src/payments/retry.ts").click({ delay: 800 });
    // Let the long press land before the tap that ends the range.
    await settle(page, 500);
    await button("Added 11 of src/payments/retry.ts").click();
  } else await button("Added 11 of src/payments/retry.ts").click({ modifiers: ["Shift"] });
  await page.getByText(compact ? "retry.ts:9–11" : "retry.ts:10–11").filter({ visible: true }).first().waitFor({ timeout: 10_000 });
  await page.getByRole("textbox", { name: "Line comment" }).fill("Spell out the retry rule:");
  await button("Insert a suggestion").click();
  await settle(page, 600);
  await shoot(page, `${label}-pr-compose`);
  await button("Start a review").click();
  await page.getByLabel(/^Pending review with 1 comment$/).waitFor({ timeout: 15_000 });
  // A second queued comment, on a deleted line.
  await button("Removed 6 of src/payments/retry.ts").click();
  await page.getByRole("textbox", { name: "Line comment" }).fill("Keep this TODO's ticket link in the commit message.");
  await button("Add to review").click();
  await page.getByLabel(/^Pending review with 2 comments$/).waitFor({ timeout: 15_000 });
  await settle(page, 600);
  await shoot(page, `${label}-pr-pending`);
  await button("Finish review").click();
  await page.getByRole("textbox", { name: "Review summary" }).fill("Looks right; two small notes.");
  await page.getByRole("radio", { name: "Approve" }).click();
  await settle(page, 500);
  await shoot(page, `${label}-pr-submit`);
  await button("Review command for Approve").click();
  await page.getByText("mutation SubmitReview", { exact: false }).filter({ visible: true }).first().waitFor({ timeout: 15_000 });
  await settle(page, 400);
  await shoot(page, `${label}-pr-submit-confirm`);
  await button("Confirm Approve").click();
  await page.getByLabel(/^Pending review with/).waitFor({ state: "hidden", timeout: 15_000 });
  console.log(`${label}: queued two comments and submitted an approval`);
  if (!compact) {
    await button("Show split diff").click();
    await settle(page, 800);
    await shoot(page, `${label}-pr-split`);
    await button("Show unified diff").click();
  }
  await page.getByRole("tab", { name: "Show Conversation" }).click();
  await page.getByText("Looks right; two small notes.").filter({ visible: true }).first().waitFor({ timeout: 15_000 });
  await settle(page, 600);
  await shoot(page, `${label}-pr-conversation`);
  await page.getByRole("tab", { name: "Show Checks" }).click();
  await settle(page, 600);
  await shoot(page, `${label}-pr-checks`);
  // The agent pushes while the PR is open: the review names the old head, so it is refused, the
  // PR reloads and a notice lists what changed.
  await fakePush("lumen-demo/checkout-web", 101, "docs/payments.md", "Retries are logged at info level.");
  await button("Review changes").click();
  await page.getByRole("textbox", { name: "Review summary" }).fill("One more look.");
  await page.getByRole("radio", { name: "Comment" }).click();
  await button("Review command for Submit review").click();
  await page.getByText("New commits since you loaded it", { exact: false }).filter({ visible: true }).first().waitFor({ timeout: 15_000 });
  await page.keyboard.press("Escape");
  await settle(page, 600);
  await shoot(page, `${label}-pr-new-commits`);
  console.log(`${label}: a push while reviewing was caught`);
  await button("Dismiss the new commits notice").click();
}

// Stands in for an agent pushing a commit: edits a file's head in the fake gh's state.
async function fakePush(repoName, number, path, line) {
  process.env.FAKE_GH_STATE ??= join(home, "fake-gh", "state.json");
  const store = await import("./fake-gh/store.mjs");
  store.mutate((state) => {
    const pr = state.prs.find((p) => p.repo === repoName && p.number === number);
    const file = pr.files.find((f) => f.path === path);
    file.head = `${file.head}${line}\n`;
    pr.revision += 1;
  });
}

// Every action that changes the pull request, on checkout-web#101 against the fake gh, ending in
// an admin merge and moving LUM-1 to Done. Each goes through the two-tap confirmation.
async function shootPrActions(page, label, compact) {
  const button = (name) => page.getByRole("button", { name, exact: true });
  const visible = (text) => page.getByText(text, { exact: false }).filter({ visible: true }).first();
  const confirm = async (action, expectCommand, shotName) => {
    await button(`Review command for ${action}`).last().click();
    await visible(expectCommand).waitFor({ timeout: 15_000 });
    if (shotName) {
      await settle(page, 400);
      await shoot(page, `${label}-${shotName}`);
    }
    await button(`Confirm ${action}`).last().click();
    await button(`Confirm ${action}`).waitFor({ state: "detached", timeout: 15_000 }).catch(() => {});
    await settle(page, 600);
    console.log(`${label}: ${action}`);
  };
  const more = async (item) => {
    await button("More pull request actions").click();
    if (item) await button(item).click();
    await settle(page, 400);
  };
  const closeSheet = async () => {
    await page.keyboard.press("Escape");
    await settle(page, 400);
  };
  await openTicket(page, TICKET, "Understood, timeouts only");
  await page.getByRole("button", { name: "Open pull request lumen-demo/checkout-web number 101" }).click();
  await visible("Retry card payments once on a gateway timeout").waitFor({ timeout: 30_000 });
  await settle(page, 800);

  // Checks: re-run the failed jobs.
  await page.getByRole("tab", { name: "Show Checks" }).click();
  await confirm("Re-run failed jobs", "gh run rerun 9001 --failed");

  // Conversation: dismiss riley-qa's approval.
  await page.getByRole("tab", { name: "Show Conversation" }).click();
  await button("Dismiss review by riley-qa").scrollIntoViewIfNeeded();
  await button("Dismiss review by riley-qa").click();
  await page.getByRole("textbox", { name: "Reason for dismissing" }).fill("The retry delay changed after this approval.");
  await confirm("Dismiss review", "mutation DismissReview");

  // People and labels in one gh pr edit.
  await more("Assignees, reviewers and labels…");
  await page.getByRole("checkbox", { name: "Assign casey-dev" }).last().click();
  await page.getByRole("checkbox", { name: "Request review from lumen-reviewer" }).last().click();
  await page.getByRole("checkbox", { name: "Re-request review from riley-qa" }).last().click();
  await page.getByRole("checkbox", { name: "Label needs-tests" }).last().click();
  await settle(page, 400);
  await shoot(page, `${label}-pr-people`);
  await confirm("Save people and labels", "gh pr edit 101");
  await closeSheet();

  // Title.
  await more("Edit title and description…");
  await page.getByRole("textbox", { name: "Pull request title" }).fill("Retry card payments once on a gateway timeout (250 ms)");
  await confirm("Save title and description", "--title");
  await closeSheet();

  // Draft and back, close and reopen.
  await more();
  await confirm("Convert to draft", "gh pr ready 101");
  await visible("Ready for review").waitFor({ timeout: 15_000 });
  await confirm("Ready for review", "gh pr ready 101");
  await button("Close…").click();
  await page.getByRole("textbox", { name: "Closing comment" }).fill("Closing to check reopen.");
  await confirm("Close pull request", "gh pr close 101");
  await more();
  await confirm("Reopen", "gh pr reopen 101");
  await closeSheet();

  // The merge sheet: behind the base, so update the branch first (by rebase).
  if (compact) await more("Merge…");
  else await button("Merge options").click();
  await visible("Update the branch").waitFor({ timeout: 15_000 });
  await settle(page, 400);
  await shoot(page, `${label}-pr-merge`);
  await page.getByRole("radio", { name: "Update with a rebase" }).last().click();
  await confirm("Rebase branch", "gh pr update-branch 101", "pr-update-branch");
  // Checks are pending after the update, so a plain merge is blocked: auto-merge on, then off.
  await page.getByRole("radio", { name: "Merge automatically when the requirements pass" }).last().click();
  await confirm("Enable auto-merge (squash)", "--auto");
  await visible("Auto-merge is on").waitFor({ timeout: 15_000 });
  await confirm("Turn off auto-merge", "--disable-auto");
  await page.getByRole("radio", { name: "Merge as admin, bypassing the branch rules" }).last().click();
  await page.getByRole("checkbox", { name: /^Delete lum-1-retry-timeouts after merging$/ }).last().click();
  await confirm("Squash and merge as admin", "--admin", "pr-merge-confirm");
  await visible("Merged into main").waitFor({ timeout: 15_000 });
  await button("Move the ticket to Done").last().click();
  await visible("LUM-1 is Done").waitFor({ timeout: 15_000 });
  console.log(`${label}: moved LUM-1 to Done`);
  await settle(page, 400);
  await shoot(page, `${label}-pr-merged`);
  await closeSheet();
}

// PR chips on the board and in the inbox, the Pull requests list, and opening a PR from it.
// A pull request whose text is shaped like real GitHub's (fixture lumen-demo/status-page#9, linked to
// LUM-22): a deleted author, embedded images, raw HTML and comments, a table, task lists, a 6,000
// character line, a link whose fragment has a broken percent escape (which crashed the Conversation tab
// with "Plugin failed: URI malformed"), an approval with no text and a bot comment. Opens on every tab,
// must not crash and must draw its Conversation with no "Couldn't render this" fallback.
async function shootPrNastyText(page, label, compact) {
  if (compact) {
    // Back to the phone's home, then the board.
    await navTo(page, compact, /^Issues/);
    await boardReady(page);
    await page.getByRole("tab", { name: /^Backlog, / }).first().click();
  } else {
    await page.reload();
    await passOnboarding(page, compact);
    await openBoard(page, compact);
  }
  await page.getByRole("button", { name: /^LUM-22: / }).filter({ visible: true }).first().click();
  await page.getByRole("button", { name: "Open pull request lumen-demo/status-page number 9" }).click();
  await page.getByText("Rewrite the uptime banner copy").filter({ visible: true }).first().waitFor({ timeout: 30_000 });
  await page.getByLabel("Pull request overview").filter({ visible: true }).first().waitFor({ timeout: 30_000 });
  await page.getByText("Summary", { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 15_000 });
  await page.getByText("Please link the", { exact: false }).filter({ visible: true }).first().waitFor({ timeout: 15_000 });
  await settle(page, 800);
  const fallback = await page.getByLabel("Couldn't render this").count();
  if (fallback) throw new Error(`${label}: ${fallback} pieces of the nasty PR fell back to raw text (the Markdown should draw)`);
  if (!(await page.getByRole("link", { name: /^Open pull request lumen-demo\/status-page number 7 in Multica$/ }).first().isVisible().catch(() => false))) throw new Error(`${label}: the PR link with a broken escape lost its chip`);
  await shoot(page, `${label}-pr-nasty-text`);
  for (const tab of ["Files", "Checks", "Conversation"]) {
    await page.getByRole("tab", { name: new RegExp(`^Show ${tab}`) }).click();
    await settle(page, 600);
    await assertNoCrash(page, `${label}: ${tab} tab`);
  }
  console.log(`${label}: a PR with images, HTML, a table, a deleted author and a broken link escape drew on every tab`);
}

async function shootPrList(page, label, compact) {
  const chip = page.getByLabel(/^Pull request lumen-demo\/checkout-web number 101: /).filter({ visible: true }).first();
  await chip.waitFor({ timeout: 30_000 });
  await settle(page, 600);
  await shoot(page, `${label}-board-pr-chips`);
  await navTo(page, compact, /^Inbox, \d+ unread$/);
  await page.getByLabel(/^Pull request lumen-demo\/.* number \d+: /).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
  await settle(page, 600);
  await shoot(page, `${label}-inbox-pr-chips`);
  await navTo(page, compact, /^Pull requests, \d+ need your review$/);
  await page.getByText("Needs my review", { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
  await settle(page, 600);
  await shoot(page, `${label}-pr-list`);
  await page.getByRole("button", { name: /^Open pull request lumen-demo\/checkout-web number 101: / }).first().click();
  await page.getByText("Retry card payments once on a gateway timeout").filter({ visible: true }).first().waitFor({ timeout: 30_000 });
  console.log(`${label}: opened a PR from the list`);
  await page.getByLabel("Pull request overview").filter({ visible: true }).first().waitFor({ timeout: 30_000 });
  if (!compact) {
    // Issue #152: from the list, the PR keeps the rail (Pull requests still marked) and Back returns
    // to the list.
    await page.getByRole("button", { name: /^Pull requests, \d+ need your review$/ }).filter({ visible: true }).first().waitFor({ timeout: 10_000 });
    await shoot(page, `${label}-pr-from-list`);
    await page.getByRole("button", { name: "Back to pull requests", exact: true }).click();
    await page.getByText("Needs my review", { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
    console.log(`${label}: Back returned to the list`);
  } else {
    // A phone: mobile-app#31 (conflicts, a failing check) shows both in the first screen.
    await page.goBack();
    await page.getByRole("button", { name: /^Open pull request lumen-demo\/mobile-app number 31: / }).first().click();
    const card = page.getByLabel("Pull request overview").filter({ visible: true }).first();
    await card.waitFor({ timeout: 30_000 });
    for (const text of [/Conflicts with/, /checks? failed/]) {
      const box = await card.getByText(text).first().boundingBox();
      if (!box || box.y + box.height > SIZES.phone.height) throw new Error(`${text} is below the first screen: ${JSON.stringify(box)}`);
    }
    await settle(page, 600);
    await shoot(page, `${label}-pr-overview-conflicts`);
    console.log(`${label}: conflicts and the failing check are in the first screen`);
  }
}

// Every set fails on a crash. Paseo catches an uncaught error in a plugin screen and draws "Plugin
// failed: <message>" instead (no pageerror reaches the page), so both are watched: `crashes` collects
// uncaught page errors from every page of every context (see the browser setup below), and each
// screenshot checks the page isn't showing that failure.
const crashes = [];
async function assertNoCrash(page, name) {
  const failed = await page.getByText(/^Plugin failed: /).filter({ visible: true }).first().textContent({ timeout: 300 }).catch(() => null);
  if (failed) throw new Error(`${name}: the screen crashed: ${failed}`);
  if (crashes.length) throw new Error(`${name}: uncaught page error: ${crashes[0]}`);
}

async function shoot(page, name) {
  const path = join(out, `${name}.png`);
  await assertNoCrash(page, name);
  await page.screenshot({ path });
  console.log(path);
}

// Running cards carry an avatar + "Working" badge with Multica's shimmer (a light crossing the word
// every 2.5 s, issue #104); titles are never faded. Takes two board frames 600 ms apart and checks the
// shimmer's band moved while every title stayed at full opacity (the product of its own and its
// ancestors' opacity).
async function shootActivity(page, label) {
  const card = (name) => page.getByRole("button", { name }).first();
  const running = card(/^LUM-1: /);
  const shimmer = running.getByTestId("working-shimmer");
  await shimmer.waitFor({ timeout: 10_000 });
  const badges = await page.getByTestId("working-shimmer").count();
  if (badges < 1) throw new Error(`${label}: no Working badge on the board`);
  const opacity = (locator) =>
    locator.evaluate((el) => {
      let value = 1;
      for (let node = el; node; node = node.parentElement) value *= Number(getComputedStyle(node).opacity);
      return value;
    });
  const titles = page.getByRole("button", { name: /^LUM-\d+: / });
  const titleOpacities = async () => {
    const values = [];
    for (let i = 0; i < (await titles.count()); i++) {
      const name = await titles.nth(i).getAttribute("aria-label");
      const title = name.slice(name.indexOf(": ") + 2);
      values.push(await opacity(titles.nth(i).getByText(title, { exact: true }).first()));
    }
    return values;
  };
  // The band's window: the shimmer's second child, moved by a transform.
  const band = () => shimmer.evaluate((el) => getComputedStyle(el.children[1]).transform);
  const first = await band();
  const firstTitles = await titleOpacities();
  await shoot(page, `${label}-board-running-1`);
  await page.waitForTimeout(600);
  const second = await band();
  const secondTitles = await titleOpacities();
  await shoot(page, `${label}-board-running-2`);
  console.log(`${label}: ${badges} Working badges; LUM-1 shimmer ${first} -> ${second}; ${firstTitles.length} titles, min opacity ${Math.min(...firstTitles, ...secondTitles)}`);
  if (first === second) throw new Error(`${label}: the Working shimmer does not move`);
  if ([...firstTitles, ...secondTitles].some((value) => value !== 1)) throw new Error(`${label}: a card title is faded`);
}

async function swipeLeft(page, locator, distance = 110) {
  // After a sheet has been opened and closed, the web build's responder needs one click on an empty spot
  // before it takes a mouse drag again (finger input is not affected).
  // The spot is the strip above the screen's header, which holds nothing: a list now runs to the
  // bottom edge (the inbox has more rows since #141), so a click down there opens whatever row is under it.
  await page.mouse.click(Math.round(page.viewportSize().width / 2), 3);
  await page.waitForTimeout(300);
  const box = await locator.boundingBox();
  const y = box.y + box.height / 2;
  const x = box.x + box.width * 0.6;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let step = 1; step <= 8; step++) await page.mouse.move(x - (distance * step) / 8, y);
  await page.mouse.up();
  await page.waitForTimeout(500);
}

// Jump to next: the rapid bar's switch on wide layouts; on a phone a checkable item in the ticket's "…".
function jumpControl(page) {
  return page.getByRole("switch", { name: "Jump to next" }).filter({ visible: true }).or(page.getByRole("button", { name: "More actions", exact: true }).filter({ visible: true })).first();
}
async function toggleJump(page) {
  const toggle = page.getByRole("switch", { name: "Jump to next" }).filter({ visible: true });
  if (await toggle.count()) return toggle.first().click();
  const more = page.getByRole("button", { name: "More actions", exact: true }).filter({ visible: true }).first();
  await more.click();
  await page.getByRole("checkbox", { name: "Jump to next" }).filter({ visible: true }).first().click();
  await more.click();
}
// Next with Jump to next on: the ticket header's › ("Next: LUM-3") or the PR screen's rapid bar.
const NEXT_NEEDING_YOU = /^(Next ticket needing you, |Next: )/;

// Where the content starts at 390x844 (`--only measure --size phone`): the top of the ticket title
// opened from the inbox and from the board, and on a PR's Files tab the bottom of the pinned toolbar
// and the first file header.
async function measureChrome(page, compact) {
  const top = async (locator) => Math.round((await locator.boundingBox()).y);
  const title = (text) => page.getByText(text, { exact: true }).filter({ visible: true }).last();
  await openTicket(page, TICKET, "Understood, timeouts only");
  const board = await top(title("Retry failed card payments once before showing an error"));
  await page.getByRole("button", { name: "Open pull request lumen-demo/checkout-web number 101" }).click();
  // A PR opens on Conversation (issue #152); the diff is under Files.
  await page.getByRole("tab", { name: /^Show Files/ }).click();
  await page.getByText("Outdated, or outside the lines shown").filter({ visible: true }).first().waitFor({ timeout: 30_000 });
  await settle(page, 1000);
  // The diff starts under the Files tab's toolbar.
  const toolbar = await page.getByRole("button", { name: "Show the file list" }).filter({ visible: true }).first().boundingBox();
  const pr = Math.round(toolbar.y + toolbar.height);
  // On a phone the PR title scrolls with the diff, so the first file header sits under it.
  const prFirstFileHeader = await top(page.getByRole("button", { name: /^(Collapse|Expand) / }).filter({ visible: true }).first());
  await navTo(page, compact, /^Inbox, \d+ unread$/);
  const row = page.getByRole("button", { name: /^Add a latency chart to the status page.*, (un)?read$/ }).first();
  await row.click();
  const inbox = await top(title("Add a latency chart to the status page").or(page.getByText("Add a latency chart to the status page", { exact: true }).filter({ visible: true })).last());
  console.log(JSON.stringify({ ticketFromBoard: board, ticketFromInbox: inbox, prFilesToolbarBottom: pr, prFirstFileHeader }));
}

// Back after archiving on a phone (`--only back --size phone`): open the inbox's first ticket,
// archive three in a row, press Back once and report where it lands. Archives for real. The first
// two archives are shot: Paseo's title bar says "Inbox" and the context row names the ticket shown.
async function checkBack(page, label, compact) {
  await navTo(page, compact, /^Inbox, \d+ unread$/);
  const rows = page.getByRole("button", { name: /, (un)?read$/ }).filter({ visible: true });
  await rows.first().click();
  const archive = page.getByRole("button", { name: "Archive this ticket", exact: true }).filter({ visible: true }).first();
  await archive.waitFor({ timeout: 30_000 });
  await settle(page, 800);
  const urls = [page.url()];
  for (let i = 0; i < 3; i++) {
    await archive.click();
    await settle(page, 1500);
    await archive.waitFor({ timeout: 30_000 });
    if (i < 2) await shoot(page, `${label}-inbox-archived-${i + 1}`);
    urls.push(page.url());
  }
  await page.goBack();
  await settle(page, 1500);
  const onList = await rows.first().isVisible().catch(() => false);
  const onTicket = await archive.isVisible().catch(() => false);
  console.log(JSON.stringify({ urls: urls.map((url) => decodeURIComponent(new URL(url).pathname + new URL(url).search)), afterBack: decodeURIComponent(new URL(page.url()).pathname + new URL(page.url()).search), onList, onTicket }));
}

// Undo across hosts (`--only hop --second-home <home> --size phone`): in the merged inbox, archive a
// ticket whose next row is on the other host, so the next ticket opens on that host's screen. The
// "Archived …" row with Undo must be there too, and Undo must reach the first host. Then the tap
// areas of the small controls are measured (they must be at least 44 × 44 on the web, where hitSlop
// does not count). Archives for real.
async function checkHop(context, label, compact) {
  const page = await context.newPage();
  await openApp(page, compact);
  await addSecondHost(page, compact);
  await openMultica(page, compact);
  if (compact) await phoneNavigation(page);
  await (await hostChip(page, "Host Build box")).waitFor({ timeout: 30_000 });
  await navTo(page, compact, /^Inbox, \d+ unread$/);
  const rows = page.getByRole("button", { name: /, (un)?read$/ }).filter({ visible: true });
  await rows.first().waitFor({ timeout: 30_000 });
  await settle(page, 2500);
  const names = await rows.evaluateAll((els) => els.map((el) => el.getAttribute("aria-label") ?? ""));
  // The fixtures interleave the hosts: the first row is Lumen's (this host), the second Operations'.
  const at = 0;
  const gone = names[at].replace(/, (un)?read$/, "");
  const next = names[at + 1].replace(/, (un)?read$/, "");
  const secondId = readFileSync(join(secondHome, "server-id"), "utf8").trim();
  await rows.nth(at).click();
  const archive = page.getByRole("button", { name: "Archive this ticket", exact: true }).filter({ visible: true }).first();
  await archive.waitFor({ timeout: 30_000 });
  await settle(page, 800);
  await archive.click();
  await page.getByText(next, { exact: false }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
  // A phone opens a row on another host's own screen (the URL changes). A wide layout shows the ticket
  // beside the list on whichever host's screen the page is on, fetching it from the row's host, so the
  // URL says nothing there (it follows which host Paseo listed first); the ticket's text is the check.
  if (compact && !page.url().includes(secondId)) throw new Error(`archiving ${gone} did not open ${next} on the second host: ${page.url()}`);
  await page.waitForTimeout(500);
  const undo = page.getByRole("button", { name: "Undo", exact: true }).filter({ visible: true }).first();
  const shown = await undo.isVisible().catch(() => false);
  await shoot(page, `${label}-inbox-archived-hop`);
  if (!shown) throw new Error(`no Undo 500 ms after archiving ${gone} and landing on ${next}`);
  await undo.click();
  // Undo shows the archived ticket again (issue #151), on its own host's screen.
  const reopened = await page.getByText(gone, { exact: false }).filter({ visible: true }).first().waitFor({ timeout: 10_000 }).then(() => true, () => false);
  await settle(page, 1500);
  const calls = readFileSync(join(home, "fake-multica", "calls.log"), "utf8");
  const undoReachedFirstHost = /multica inbox unarchive /.test(calls);
  const ticketOpen = await archive.isVisible().catch(() => false);
  console.log(JSON.stringify({ archived: gone, landedOn: next, undoShown: shown, undoReachedFirstHost, reopened, ticketOpen, onFirstHost: !page.url().includes(secondId) }));
  if (!undoReachedFirstHost || !ticketOpen) throw new Error(`Undo didn't reach the first host or open ${gone} again`);
  if (!reopened || (compact && page.url().includes(secondId))) throw new Error(`Undo didn't reopen ${gone} on its own host: ${page.url()}`);
  await measureTaps(page, compact);
}

async function measureTaps(page, compact) {
  const box = async (name) => {
    const el = page.getByRole("button", { name, exact: true }).filter({ visible: true }).first();
    const b = await el.boundingBox({ timeout: 5_000 }).catch(() => null);
    return b ? `${Math.round(b.width)}x${Math.round(b.height)}` : "not shown";
  };
  const out = {};
  await navTo(page, compact, /^Working/);
  await settle(page, 1500);
  await page.getByRole("button", { name: /^LUM-1/ }).filter({ visible: true }).first().click();
  await page.getByRole("button", { name: "Stop run", exact: true }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
  await settle(page, 800);
  for (const name of ["Stop run", "Show transcript"]) out[name] = await box(name);
  await page.getByRole("textbox", { name: "Comment", exact: true }).filter({ visible: true }).first().fill("A note");
  await settle(page, 300);
  for (const name of ["Send comment", "Mention an agent"]) out[name] = await box(name);
  await page.getByRole("textbox", { name: "Comment", exact: true }).filter({ visible: true }).first().fill("");
  await navTo(page, compact, "Open Search");
  await searchFor(page, "retry");
  await settle(page, 500);
  out["Clear search"] = await box("Clear search");
  await navTo(page, compact, /^Issues/);
  await settle(page, 1500);
  out["New ticket in In Progress"] = await box("New ticket in In Progress");
  console.log(JSON.stringify(out));
}

// Settings → Plugins → multica: the phone push switches.
// Motion (issue #104). A PNG can't move, so each animation is shot as a filmstrip: a few frames of it in
// a row, one row per animation. In the page, a requestAnimationFrame loop samples the animated
// element's opacity, transform and height every frame, which gives each transition's measured length
// and checks it ends where it should. Then the same steps with reduced motion emulated must not
// animate at all. Archives and opens a chat for real: a fresh daemon per size.
async function sampleFrames(page, selector, ms) {
  return page.evaluate(
    ({ selector, ms }) =>
      new Promise((done) => {
        const samples = [];
        const start = performance.now();
        const tick = () => {
          // A phone keeps earlier screens mounted but hidden, so the first match can be one of theirs.
          const el = [...document.querySelectorAll(selector)].find((node) => node.checkVisibility());
          if (el) {
            const style = getComputedStyle(el);
            samples.push({ t: Math.round(performance.now() - start), opacity: Number(style.opacity), transform: style.transform, height: Math.round(el.getBoundingClientRect().height) });
          } else samples.push({ t: Math.round(performance.now() - start), gone: true });
          if (performance.now() - start < ms) requestAnimationFrame(tick);
          else done(samples);
        };
        requestAnimationFrame(tick);
      }),
    { selector, ms },
  );
}

// How long a sampled transition ran: from the first frame that differs from the first sample to the
// last frame that differs from the final one.
function transitionLength(samples, key) {
  const present = samples.filter((sample) => !sample.gone);
  if (present.length < 2) return 0;
  const first = present[0][key];
  const last = present[present.length - 1][key];
  const moving = present.filter((sample) => sample[key] !== last);
  const start = present.find((sample) => sample[key] !== first);
  if (!start || moving.length === 0) return 0;
  return moving[moving.length - 1].t - start.t + 16;
}

async function grab(page, clip, count, gap) {
  const frames = [];
  for (let i = 0; i < count; i++) {
    frames.push(await page.screenshot({ clip }));
    if (i < count - 1) await page.waitForTimeout(gap);
  }
  return frames;
}

// The frames Chromium actually draws while `action` runs and for `ms` after (a DevTools screencast),
// as { t, png } with t in ms from the action. Screenshots are too slow to catch a 150 ms transition.
async function recordFrames(page, action, ms) {
  const cdp = await page.context().newCDPSession(page);
  const frames = [];
  let start = null;
  cdp.on("Page.screencastFrame", (frame) => {
    const at = frame.metadata.timestamp * 1000;
    frames.push({ at, png: Buffer.from(frame.data, "base64") });
    void cdp.send("Page.screencastFrameAck", { sessionId: frame.sessionId }).catch(() => {});
  });
  const viewport = page.viewportSize();
  await cdp.send("Page.startScreencast", { format: "png", everyNthFrame: 1, maxWidth: viewport.width, maxHeight: viewport.height });
  await page.waitForTimeout(150);
  start = Date.now();
  await action();
  await page.waitForTimeout(ms);
  await cdp.send("Page.stopScreencast");
  await cdp.detach();
  return frames.filter((frame) => frame.at >= start - 20).map((frame) => ({ t: Math.round(frame.at - start), png: frame.png }));
}

// The recorded frames nearest to each of `times`.
function pick(frames, times) {
  return times.map((time) => frames.reduce((best, frame) => (Math.abs(frame.t - time) < Math.abs(best.t - time) ? frame : best), frames[0]));
}

// Part of a full-page frame (`crop` in page px), scaled to `width`.
function cropped(png, crop, width, pageWidth) {
  const scale = Math.min(1, width / crop.width);
  return `<div style="width:${Math.round(crop.width * scale)}px;height:${Math.round(crop.height * scale)}px;overflow:hidden;border:1px solid #ccc"><img style="display:block;width:${pageWidth}px;max-width:none;transform-origin:0 0;transform:scale(${scale}) translate(${-crop.x}px,${-crop.y}px)" src="data:image/png;base64,${png.toString("base64")}"></div>`;
}

// Rows of frames, each row with its caption, drawn by the browser into one PNG.
async function filmstrip(context, name, rows) {
  const page = await context.newPage();
  const html = rows
    .map(
      (row) =>
        `<div style="font:13px Inter, Lato, 'DejaVu Sans', Arial;margin:12px 12px 4px">${row.caption}</div><div style="display:flex;gap:8px;margin:0 12px">${row.frames
          .map((png, index) => `<div>${row.crop ? cropped(png, row.crop, row.width ?? 340, row.pageWidth) : `<img style="display:block;border:1px solid #ccc;max-width:${row.width ?? 340}px" src="data:image/png;base64,${png.toString("base64")}">`}<div style="font:11px Inter, Lato, 'DejaVu Sans', Arial;color:#666">${row.times?.[index] ?? ""}</div></div>`)
          .join("")}</div>`,
    )
    .join("");
  await page.setContent(`<body style="margin:0;padding-bottom:12px;background:#fff">${html}</body>`);
  await page.waitForTimeout(300);
  const path = join(out, `${name}.png`);
  await page.screenshot({ path, fullPage: true });
  await page.close();
  console.log(path);
}

async function scrollAllToTop(page) {
  await page.evaluate(() => {
    for (const el of document.querySelectorAll("*")) if (el.scrollHeight > el.clientHeight + 50 && getComputedStyle(el).overflowY !== "visible") el.scrollTop = 0;
  });
  await page.waitForTimeout(800);
}

function addInboxRow(identifier) {
  const path = join(home, "fake-multica", "state.json");
  const state = JSON.parse(readFileSync(path, "utf8"));
  const issue = state.issues.find((candidate) => candidate.identifier === identifier);
  const actor = state.notifications[0];
  state.notifications.push({ ...actor, id: `91000000-0000-4000-8000-${String(Date.now()).slice(-12)}`, issue_id: issue.id, summary: "Picked this up; a first pass is on the branch.", read: false, archived: false, snoozed_until: null, created_at: new Date().toISOString() });
  writeFileSync(path, JSON.stringify(state));
}

async function shootMotion(context, page, label, compact) {
  const working = [];
  const moving = [];
  const timings = [];
  // The board's Working badge: the light crossing "Working".
  const card = page.getByRole("button", { name: /^LUM-1: / }).first();
  const shimmer = card.getByTestId("working-shimmer");
  await shimmer.waitFor({ timeout: 15_000 });
  const badge = await shimmer.boundingBox();
  const badgeClip = { x: Math.max(0, badge.x - 90), y: badge.y - 8, width: 160, height: badge.height + 16 };
  const bands = [];
  const badgeFrames = [];
  for (let i = 0; i < 4; i++) {
    bands.push(await shimmer.evaluate((el) => getComputedStyle(el.children[1]).transform));
    badgeFrames.push(await page.screenshot({ clip: badgeClip }));
    await page.waitForTimeout(250);
  }
  if (new Set(bands).size < 2) throw new Error(`${label}: the Working shimmer did not move`);
  working.push({ caption: "Board card: \"Working\" shimmer (2.5 s, linear)", frames: badgeFrames, times: ["0 ms", "250 ms", "500 ms", "750 ms"], width: 240 });

  // The ticket: the header chip's beam, then the live run row's spinner.
  await page.getByRole("button", { name: /^LUM-1: / }).first().click();
  // A phone keeps the board mounted behind the ticket, and its card previews this comment hidden.
  await page.getByText("Understood, timeouts only", { exact: false }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
  await scrollAllToTop(page);
  const beam = page.getByTestId("beam").filter({ visible: true }).first();
  await beam.waitFor({ timeout: 15_000 });
  const beamBox = await beam.boundingBox();
  const beamTurn = () => beam.evaluate((el) => getComputedStyle(el.children[0]).transform);
  const turns = [await beamTurn()];
  const beamFrames = await grab(page, { x: Math.max(0, beamBox.x - 12), y: Math.max(0, beamBox.y - 8), width: Math.min(beamBox.width + 24, 300), height: beamBox.height + 16 }, 4, 400);
  turns.push(await beamTurn());
  if (turns[0] === turns[1]) throw new Error(`${label}: the working chip's beam is not turning`);
  working.push({ caption: "Ticket header: working chip, beam round the edge (3.2 s a turn, linear)", frames: beamFrames, times: ["0 ms", "400 ms", "800 ms", "1200 ms"], width: 300 });
  const runRow = page.getByLabel("Builder is working", { exact: true }).filter({ visible: true }).last();
  await runRow.scrollIntoViewIfNeeded();
  await page.waitForTimeout(600);
  const spinner = runRow.getByTestId("spinner").first();
  const spin = () => spinner.evaluate((el) => getComputedStyle(el.children[0]).transform);
  const spins = [await spin()];
  const runBox = await runRow.boundingBox();
  const runFrames = await grab(page, { x: runBox.x, y: runBox.y, width: Math.min(runBox.width, 340), height: runBox.height }, 4, 150);
  spins.push(await spin());
  if (spins[0] === spins[1]) throw new Error(`${label}: the run row's spinner is still`);
  working.push({ caption: "Live run row: loader turning (900 ms a turn), elapsed time ticking", frames: runFrames, times: ["0 ms", "150 ms", "300 ms", "450 ms"] });
  await filmstrip(context, `${label}-motion-working`, working);
  if (compact) await page.goBack();
  else await page.getByRole("button", { name: "Back to board" }).click();
  await settle(page, 500);

  // The inbox: a new notification rises in (no list jump); then archive one and its row folds away.
  await navTo(page, compact, /^Inbox, \d+ unread$/);
  await settle(page, 1000);
  const firstRow = page.getByRole("button", { name: /, (un)?read$/ }).filter({ visible: true }).first();
  const before = await firstRow.boundingBox();
  addInboxRow("LUM-17");
  const arrived = page.getByRole("button", { name: /^Tidy up the shared drive, unread$/ }).filter({ visible: true }).first();
  await arrived.waitFor({ timeout: 20_000 });
  const listClip = (box) => ({ x: compact ? 0 : Math.max(0, box.x - 12), y: Math.max(0, box.y - 50), width: compact ? 390 : 440, height: 170 });
  const arriveFrames = await grab(page, listClip(before), 3, 60);
  console.log(`${label}: a new inbox row arrived`);
  const target = page.getByRole("button", { name: /^Rank exact title matches.*, (un)?read$/ }).filter({ visible: true }).first();
  await target.waitFor({ timeout: 15_000 });
  const targetBox = await target.boundingBox();
  const archiveClip = listClip(targetBox);
  // Archive two rows: the first with only the frame sampler running (its timing), the second while
  // the frames are shot (screenshots stall the page, so they would skew the timing).
  // The Archive button for a row (a phone's swipe reveals it; wide layouts open the row's menu).
  const archiveButton = async (title) => {
    if (compact) {
      await swipeLeft(page, page.getByRole("button", { name: new RegExp(`^${title}.*, (un)?read$`) }).first());
      return page.getByRole("button", { name: new RegExp(`^Archive ${title}`) }).first();
    }
    await page.getByRole("button", { name: new RegExp(`^Actions for ${title}`) }).first().click();
    return page.getByRole("button", { name: "Archive", exact: true }).filter({ visible: true }).last();
  };
  // Two archives: the first sampled frame by frame for its timing, the second recorded.
  const firstButton = await archiveButton("Rank exact title matches");
  await firstButton.waitFor();
  const [archiveSamples] = await Promise.all([sampleFrames(page, '[data-testid="leaving-row"]', 700), firstButton.click()]);
  const heights = archiveSamples.filter((sample) => !sample.gone).map((sample) => sample.height);
  if (heights.length < 2 || !(heights[heights.length - 1] < heights[0])) throw new Error(`${label}: the archived row did not fold away (${heights.join(",")})`);
  await target.waitFor({ state: "hidden", timeout: 5_000 });
  timings.push(`archive: row folds away over ${transitionLength(archiveSamples, "height")} ms`);
  const second = page.getByRole("button", { name: /^Push notifications arrive twice.*, (un)?read$/ }).filter({ visible: true }).first();
  const clip = listClip(await second.boundingBox());
  let undoCrop = null;
  let undoFrames = [];
  let archiveFrames;
  const archiveTimes = [0, 60, 120, 200];
  if (compact) {
    const button = await archiveButton("Push notifications arrive twice");
    await button.waitFor();
    archiveFrames = pick(await recordFrames(page, () => button.click(), 400), archiveTimes);
  } else {
    // Wide: from the open ticket's Archive, so the list row folds away beside it and the Undo row
    // slides up over its composer, with no menu closing over either.
    await second.click();
    const button = page.getByRole("button", { name: "Archive this ticket", exact: true }).filter({ visible: true }).first();
    await button.waitFor({ timeout: 15_000 });
    await settle(page, 800);
    const [recorded, undoSamples] = await Promise.all([recordFrames(page, () => button.click(), 900), sampleFrames(page, '[data-testid="undo-row"]', 1000)]);
    archiveFrames = pick(recorded, archiveTimes);
    // The Undo row comes once the next ticket shows: frames from its first sample on.
    const undoStart = recorded.length ? undoSamples.find((sample) => !sample.gone)?.t ?? 0 : 0;
    undoFrames = pick(recorded, [0, 100, 200, 400].map((offset) => undoStart + offset));
    timings.push(`undo row slides in over ${transitionLength(undoSamples, "opacity")} ms`);
    const undo = await page.getByTestId("undo-row").boundingBox();
    if (!undo) throw new Error(`${label}: no Undo row after archiving`);
    undoCrop = { x: undo.x - 8, y: undo.y - 24, width: Math.min(undo.width + 16, 520), height: undo.height + 32 };
  }
  const pageWidth = page.viewportSize().width;
  moving.push({ caption: "Inbox: a notification arrives above the rows in view; the list holds still and \"1 new\" fades in", frames: arriveFrames, times: ["0", "60 ms", "120 ms"], width: compact ? 300 : 420 });
  const frameTimes = archiveFrames.map((frame) => `${frame.t} ms`);
  moving.push({ caption: `Inbox: archive, the row folds away (height + opacity, measured ${transitionLength(archiveSamples, "height")} ms)`, frames: archiveFrames.map((frame) => frame.png), times: frameTimes, width: compact ? 300 : 420, crop: clip, pageWidth });
  if (undoCrop) moving.push({ caption: "Undo row sliding up into place (400 ms)", frames: undoFrames.map((frame) => frame.png), times: undoFrames.map((frame) => `${frame.t} ms`), width: 420, crop: undoCrop, pageWidth });

  // The chat: the panel (wide) or sheet (phone) slides in and fades; a reply in flight.
  const chatButton = chatButtonOf(page, compact);
  const panelId = compact ? "chat-sheet" : "chat-panel";
  const panelClip = compact ? { x: 0, y: 0, width: 390, height: 844 } : { x: 860, y: 0, width: 580, height: 600 };
  // Open it twice: once sampled for its timing, once shot frame by frame.
  const panelSampling = sampleFrames(page, `[data-testid="${panelId}"]`, 600);
  await chatButton.click();
  const panelSamples = await panelSampling;
  await page.getByRole("button", { name: "Close chat", exact: true }).filter({ visible: true }).first().click();
  await page.getByTestId(panelId).waitFor({ state: "detached", timeout: 5_000 });
  const panelFrames = pick(await recordFrames(page, () => chatButton.click(), 300), [0, 50, 100, 200]);
  const opacities = panelSamples.filter((sample) => !sample.gone).map((sample) => sample.opacity);
  if (!(opacities.some((value) => value < 1) && opacities[opacities.length - 1] === 1)) throw new Error(`${label}: the chat panel did not fade in (${opacities.join(",")})`);
  timings.push(`chat ${compact ? "sheet" : "panel"} open: ${transitionLength(panelSamples, "opacity")} ms`);
  const docsBot = page.getByRole("button", { name: /with Docs Bot/ }).filter({ visible: true }).first();
  await docsBot.click();
  const turn = page.getByTestId("replying-shimmer").filter({ visible: true }).first();
  await turn.waitFor({ timeout: 15_000 });
  const turnBox = await turn.boundingBox();
  const spokes = page.getByTestId("spokes").filter({ visible: true }).first();
  const spokeOpacity = () => spokes.evaluate((el) => [...el.querySelectorAll("div > div")].map((d) => getComputedStyle(d).opacity).join(","));
  const spokeStates = [await spokeOpacity()];
  const turnFrames = await grab(page, { x: Math.max(0, turnBox.x - 40), y: turnBox.y - 10, width: 300, height: turnBox.height + 20 }, 4, 200);
  spokeStates.push(await spokeOpacity());
  // The frames take about one 800 ms turn of the spokes, so the first and last samples can be the same
  // phase on a loop that is running; sample again a fraction of a turn apart.
  for (let i = 0; i < 3; i++) {
    await page.waitForTimeout(130);
    spokeStates.push(await spokeOpacity());
  }
  if (new Set(spokeStates).size < 2) throw new Error(`${label}: the replying spokes are still`);
  moving.push({ caption: `Chat ${compact ? "sheet" : "panel"} opening (fade + slide, measured ${transitionLength(panelSamples, "opacity")} ms)`, frames: panelFrames.map((frame) => frame.png), times: panelFrames.map((frame) => `${frame.t} ms`), width: compact ? 170 : 300, crop: panelClip, pageWidth });
  moving.push({ caption: "Chat: reply in flight, spokes fading in turn (800 ms) and shimmer", frames: turnFrames, times: ["0", "200 ms", "400 ms", "600 ms"], width: 300 });
  await page.getByRole("button", { name: "Close chat", exact: true }).filter({ visible: true }).first().click().catch(() => {});
  await settle(page, 400);

  // Skeletons: nothing for 200 ms, then a pulse.
  commentControl({ readDelayMs: 5000 });
  try {
    await page.reload();
    await passOnboarding(page, compact);
    await navTo(page, compact, /^Inbox/);
    const skeleton = page.getByLabel("Loading", { exact: true }).first();
    await skeleton.waitFor({ timeout: 10_000 });
    // The board preloads Inbox. Keep the fake slow enough to sample a full two-second pulse.
    const box = await skeleton.boundingBox();
    const [pulse, frames] = await Promise.all([
      sampleFrames(page, '[aria-label="Loading"] > div', 2100),
      grab(page, { x: box.x, y: box.y, width: Math.min(box.width, 340), height: Math.min(box.height, 120) }, 3, 450),
    ]);
    const values = pulse.filter((sample) => !sample.gone).map((sample) => sample.opacity);
    if (!(Math.min(...values) < 0.9 && Math.max(...values) > 0.9)) throw new Error(`${label}: the skeleton doesn't pulse (${values.join(",")})`);
    moving.push({ caption: "Skeleton: held 200 ms, then pulsing (2 s)", frames, times: ["", "+450 ms", "+900 ms"] });
  } finally {
    commentControl(null);
  }
  await filmstrip(context, `${label}-motion-transitions`, moving);
  for (const line of timings) console.log(`${label}: ${line}`);
}

// Reduced motion emulated: no shimmer band, a still beam and spinner, and the chat opens at once.
async function checkReducedMotion(browser, label, compact) {
  const context = await browser.newContext({ viewport: SIZES[label], deviceScaleFactor: compact ? 2 : 1, locale: "en-US", timezoneId: "UTC", colorScheme: SCHEME, reducedMotion: "reduce" });
  const page = await context.newPage();
  await openApp(page, compact);
  await openBoard(page, compact);
  const shimmer = page.getByRole("button", { name: /^LUM-1: / }).first().getByTestId("working-shimmer");
  await shimmer.waitFor({ timeout: 15_000 });
  const children = await shimmer.evaluate((el) => el.children.length);
  if (children !== 1) throw new Error(`${label}: reduced motion still draws the shimmer band`);
  const box = await page.getByRole("button", { name: /^LUM-1: / }).first().boundingBox();
  const still = [await page.screenshot({ clip: box })];
  const chatButton = chatButtonOf(page, compact);
  await chatButton.click();
  const samples = await sampleFrames(page, `[data-testid="${compact ? "chat-sheet" : "chat-panel"}"]`, 300);
  const partial = samples.filter((sample) => !sample.gone && sample.opacity > 0 && sample.opacity < 1);
  if (partial.length) throw new Error(`${label}: with reduced motion the chat still fades (${partial.map((sample) => sample.opacity).join(",")})`);
  still.push(await page.screenshot({ clip: compact ? { x: 0, y: 0, width: 390, height: 500 } : { x: 900, y: 0, width: 540, height: 500 } }));
  await filmstrip(context, `${label}-motion-reduced`, [{ caption: "Reduced motion: the card's Working stands still; the chat opens without a fade", frames: still, width: compact ? 260 : 420 }]);
  console.log(`${label}: reduced motion: no shimmer band, the chat opens at once`);
  await context.close();
}

// Rapid review (#21) against the fakes: the switch, the banner with Stay, next / previous, the PR
// screen's quick comment jumping to the next ticket, archive from the inbox with Undo, and the setting.
async function shootRapid(page, label, compact) {
  const button = (name) => page.getByRole("button", { name, exact: true });
  const visible = (text) => page.getByText(text, { exact: false }).filter({ visible: true }).first();
  const banner = () => page.getByLabel(/ Next: | You're all caught up\.$/).filter({ visible: true }).first();
  await openTicket(page, TICKET, "Understood, timeouts only");
  await jumpControl(page).waitFor({ timeout: 15_000 });
  await shoot(page, `${label}-rapid-ticket`);
  await toggleJump(page);
  await settle(page, 600);
  // A comment to the agent: the banner names it and the next ticket; Stay keeps this one.
  await page.getByRole("textbox", { name: "Comment", exact: true }).fill("Looks good, please add the changelog entry.");
  await button("Send comment").click();
  await banner().waitFor({ timeout: 15_000 });
  await settle(page, 300);
  await shoot(page, `${label}-rapid-banner`);
  await button("Stay on this ticket").first().click();
  await page.waitForTimeout(3500);
  await visible("Understood, timeouts only").waitFor({ timeout: 5_000 });
  console.log(`${label}: sent to the agent, stayed`);
  // Explicit next, then previous.
  const next = page.getByRole("button", { name: NEXT_NEEDING_YOU }).filter({ visible: true }).first();
  const nextName = (await next.getAttribute("aria-label")).replace(NEXT_NEEDING_YOU, "");
  await next.click();
  await settle(page, 800);
  await button("Previous ticket needing you").first().click();
  await visible("Understood, timeouts only").waitFor({ timeout: 15_000 });
  console.log(`${label}: next went to ${nextName}, previous came back`);
  // The PR screen: quick comment posts on the PR, tells the agent, and jumps after the countdown.
  await page.getByRole("button", { name: "Open pull request lumen-demo/checkout-web number 101" }).click();
  await visible("Retry card payments once on a gateway timeout").waitFor({ timeout: 30_000 });
  // Submitting a review and merging hand the ticket back too: banner, then Stay.
  await button("Review changes").first().click();
  await page.getByRole("radio", { name: "Approve" }).last().click();
  await button("Review command for Approve").last().click();
  await button("Confirm Approve").last().click();
  await page.getByLabel(/^Approved\. Next: /).filter({ visible: true }).first().waitFor({ timeout: 15_000 });
  await button("Stay on this ticket").first().click();
  console.log(`${label}: approved, banner, stayed`);
  if (compact) {
    await button("More pull request actions").click();
    await button("Merge…").click();
  } else await button("Merge options").click();
  await page.getByRole("radio", { name: "Merge as admin, bypassing the branch rules" }).last().click();
  await button("Review command for Squash and merge as admin").last().click();
  await button("Confirm Squash and merge as admin").last().click();
  await page.getByLabel(/^Merged\. Next: /).filter({ visible: true }).first().waitFor({ timeout: 15_000 });
  await page.keyboard.press("Escape");
  await settle(page, 300);
  await button("Stay on this ticket").first().click();
  console.log(`${label}: merged, banner, stayed`);
  // A phone has it in the "…" menu.
  if (compact) await button("More pull request actions").click();
  await button("Quick comment to the PR and the agent").first().click();
  await page.getByRole("textbox", { name: "Quick comment" }).fill("Please cover the decline path in a test.");
  await settle(page, 400);
  await shoot(page, `${label}-rapid-pr`);
  await page.getByRole("textbox", { name: "Quick comment" }).press("Control+Enter");
  await banner().waitFor({ timeout: 15_000 });
  const target = await banner().getAttribute("aria-label");
  await settle(page, 200);
  await shoot(page, `${label}-rapid-pr-banner`);
  await banner().waitFor({ state: "hidden", timeout: 10_000 });
  await settle(page, 1200);
  await shoot(page, `${label}-rapid-jumped`);
  console.log(`${label}: quick comment, then ${target}`);
  // Archive from the inbox: the banner offers Undo, which brings the row back.
  if (!compact) await openBoard(page, compact);
  await navTo(page, compact, /^Inbox, \d+ unread$/);
  const title = compact ? "Add a latency chart to the status page" : "Rank exact title matches";
  const row = () => page.getByRole("button", { name: new RegExp(`^${title}.*, (un)?read$`) }).first();
  await row().click();
  await visible(title).waitFor({ timeout: 30_000 });
  await settle(page, 800);
  await button("Archive this ticket").click();
  await banner().waitFor({ timeout: 15_000 });
  await settle(page, 200);
  await shoot(page, `${label}-rapid-inbox-undo`);
  await button("Undo").first().click();
  await banner().waitFor({ state: "hidden", timeout: 5_000 });
  await navTo(page, compact, /^Inbox, \d+ unread$/);
  await row().waitFor({ timeout: 15_000 });
  console.log(`${label}: archived from the inbox, Undo brought it back`);
}

// The comment outbox (issue #68) against the fake's latency and failure switches (comment-control.json
// beside its state): five fast comments arrive in order exactly once, a failed one keeps its text and
// holds the next until Retry, a reload mid-send resumes without a second post, and a failure after
// moving on shows on the next ticket with a way back. Needs a fresh daemon per size.
function commentControl(value) {
  const path = join(home, "fake-multica", "comment-control.json");
  if (value) writeFileSync(path, JSON.stringify(value));
  else rmSync(path, { force: true });
}

function fakeComments(identifier) {
  const state = JSON.parse(readFileSync(join(home, "fake-multica", "state.json"), "utf8"));
  const issue = state.issues.find((item) => item.identifier === identifier);
  return state.comments.filter((comment) => comment.issue_id === issue.id).map((comment) => comment.content);
}

async function waitForComments(identifier, texts, ms = 30_000) {
  const deadline = Date.now() + ms;
  for (;;) {
    const posted = fakeComments(identifier).filter((text) => texts.includes(text));
    if (posted.length >= texts.length) {
      await new Promise((done) => setTimeout(done, 1500));
      const final = fakeComments(identifier).filter((text) => texts.includes(text));
      if (JSON.stringify(final) !== JSON.stringify(texts)) throw new Error(`expected ${JSON.stringify(texts)} once each in order, got ${JSON.stringify(final)}`);
      return;
    }
    if (Date.now() > deadline) throw new Error(`only ${JSON.stringify(posted)} of ${JSON.stringify(texts)} arrived`);
    await new Promise((done) => setTimeout(done, 250));
  }
}

async function toLatest(page) {
  const jump = page.getByRole("button", { name: /^Jump to latest/ }).filter({ visible: true }).first();
  // The pill comes and goes by itself while the page finishes scrolling to a new comment (and is covered
  // by the sliding Undo/Sent rows meanwhile), so a click aimed at it can find it gone. Let the page
  // settle, tap it only if it is still there, and fail if it stays after three taps.
  await settle(page, 500);
  for (let attempt = 0; attempt < 3 && (await jump.isVisible().catch(() => false)); attempt++) {
    await jump.click({ timeout: 3_000 }).catch(() => {});
    await settle(page, 500);
  }
  if (await jump.isVisible().catch(() => false)) throw new Error("Jump to latest stayed after three taps");
  await settle(page, 200);
}

// Edit on an unsent comment or message (issue #157): the text is back in the box, which has the focus
// with the caret at the end, so Enter (or a phone's keyboard) works at once.
async function expectEditFocused(box, text, where) {
  const deadline = Date.now() + 3_000;
  let seen = null;
  while (Date.now() < deadline) {
    seen = await box.evaluate((el) => ({ focused: el === document.activeElement, value: el.value, caret: el.selectionStart, end: el.selectionEnd, active: document.activeElement?.tagName ?? null }));
    if (seen.focused && seen.value === text && seen.caret === text.length && seen.end === text.length) return;
    await new Promise((done) => setTimeout(done, 100));
  }
  throw new Error(`${where}: after Edit the box is ${JSON.stringify(seen)}, not focused with ${JSON.stringify(text)} and the caret at its end`);
}

async function shootOutbox(page, label, compact) {
  const box = page.getByRole("textbox", { name: "Comment", exact: true });
  const send = page.getByRole("button", { name: "Send comment", exact: true });
  const say = async (text) => {
    await box.fill(text);
    await send.click();
    if ((await box.inputValue()) !== "") throw new Error("the box kept the text after Send");
  };
  await openTicket(page, TICKET, "Understood, timeouts only");
  try {
    // Five in a row while each send takes 1.5 s: the box is free at once, they go one by one.
    commentControl({ delayMs: 1500 });
    const five = [1, 2, 3, 4, 5].map((n) => `Outbox check ${n} of 5 (${label})`);
    for (const text of five) await say(text);
    await toLatest(page);
    await page.getByText("Waiting to send", { exact: true }).first().waitFor({ timeout: 5_000 });
    await shoot(page, `${label}-outbox-pending`);
    await waitForComments("LUM-1", five);
    commentControl(null);
    await page.getByText("Queued · Builder picks this up after", { exact: false }).last().waitFor({ timeout: 20_000 });
    await toLatest(page);
    await shoot(page, `${label}-outbox-queued`);
    console.log(`${label}: five fast comments arrived in order, once each`);

    // Not sent: the text stays with Retry, Edit and Discard, and the next one waits behind it.
    commentControl({ fail: "before" });
    const failing = [`Outbox fails first (${label})`, `Outbox waits behind it (${label})`];
    for (const text of failing) await say(text);
    await page.getByRole("button", { name: "Retry sending" }).waitFor({ timeout: 15_000 });
    await page.getByText("Waiting: the comment above wasn't sent", { exact: true }).waitFor({ timeout: 5_000 });
    await toLatest(page);
    await shoot(page, `${label}-outbox-failed`);
    if (fakeComments("LUM-1").some((text) => failing.includes(text))) throw new Error("a failed comment was posted");
    commentControl(null);
    await page.getByRole("button", { name: "Retry sending" }).click();
    await waitForComments("LUM-1", failing);
    console.log(`${label}: a failed comment kept its text, held the next, and Retry sent both in order`);

    // Edit puts the text back in the box, focused with the caret at the end: Enter sends it again.
    commentControl({ fail: "before", times: 1 });
    const edited = `Outbox edit and send again (${label})`;
    await say(edited);
    await page.getByRole("button", { name: "Edit unsent comment" }).filter({ visible: true }).first().click({ timeout: 15_000 });
    await expectEditFocused(box, edited, "a comment");
    if (compact) await send.click();
    else await page.keyboard.press("Enter");
    await waitForComments("LUM-1", [edited]);
    console.log(`${label}: Edit focused the box with the caret at the end and ${compact ? "Send" : "Enter"} sent it`);

    // Posted, but the answer is lost: Retry gets the same comment back instead of a second one.
    commentControl({ fail: "after", times: 1 });
    const lost = `Outbox answer lost (${label})`;
    await say(lost);
    await page.getByRole("button", { name: "Retry sending" }).waitFor({ timeout: 15_000 });
    await page.getByRole("button", { name: "Retry sending" }).click();
    await page.getByRole("button", { name: "Retry sending" }).waitFor({ state: "hidden", timeout: 15_000 });
    await waitForComments("LUM-1", [lost]);
    console.log(`${label}: a send whose answer was lost was retried without a second post`);

    // A reload in the middle of a 4 s send: the outbox comes back and finishes it, once.
    commentControl({ delayMs: 4000 });
    const reload = `Outbox survives a reload (${label})`;
    await say(reload);
    await page.waitForTimeout(800);
    await page.reload();
    await passOnboarding(page, compact);
    await openMultica(page, compact).catch(() => {});
    if (!(await box.isVisible().catch(() => false))) {
      // Multica opens on the Inbox (SWE-1661), so go to Issues before looking for the ticket.
      await navTo(page, compact, /^Issues/);
      await boardReady(page);
      await openTicket(page, TICKET, "Understood, timeouts only");
    }
    await waitForComments("LUM-1", [reload], 40_000);
    commentControl(null);
    await page.getByText(reload, { exact: true }).first().waitFor({ timeout: 20_000 });
    console.log(`${label}: a reload mid-send resumed the send and posted it once`);

    // Jump to next waits for Multica; a failure after moving on shows on the next ticket.
    await toggleJump(page);
    commentControl({ fail: "before" });
    const moved = `Outbox before moving on (${label})`;
    await say(moved);
    await page.getByRole("button", { name: "Retry sending" }).waitFor({ timeout: 15_000 });
    if (await page.getByLabel(/ Next: /).filter({ visible: true }).count()) throw new Error("jumped before the comment was sent");
    await page.getByRole("button", { name: NEXT_NEEDING_YOU }).filter({ visible: true }).first().click();
    const alert = page.getByLabel("Your comment on LUM-1 wasn't sent.", { exact: true }).filter({ visible: true }).first();
    await alert.waitFor({ timeout: 15_000 });
    await settle(page, 600);
    await shoot(page, `${label}-outbox-alert`);
    commentControl(null);
    await page.getByRole("button", { name: "Open LUM-1" }).filter({ visible: true }).first().click();
    await page.getByRole("button", { name: "Retry sending" }).waitFor({ timeout: 15_000 });
    await page.getByRole("button", { name: "Retry sending" }).click();
    await waitForComments("LUM-1", [moved]);
    await toggleJump(page);
    console.log(`${label}: the failure showed on the next ticket, Open ticket went back, Retry sent it`);
  } finally {
    commentControl(null);
  }
}

// Issue #188: Edit, the up arrow and Cancel on a comment of yours waiting behind a run, against the
// fake's state (which has the real server's shapes: `can_supplement` on running runs, `--steer`,
// `supplements` for what a turn was handed). LUM-1's Builder run takes added messages; LUM-6's Docs
// Bot run doesn't. Needs a fresh daemon per size: it ends Builder's run.
function steerFacts(identifier, ending) {
  const state = fakeState();
  const issue = state.issues.find((item) => item.identifier === identifier);
  const comments = state.comments.filter((comment) => comment.issue_id === issue.id && comment.content.endsWith(ending));
  const ids = new Set(comments.map((comment) => comment.id));
  const runs = state.runs.filter((run) => run.issue_id === issue.id && ids.has(run.trigger_comment_id));
  const handed = (state.supplements ?? []).filter((item) => ids.has(item.comment_id));
  return { comments, runs, handed, running: state.runs.find((run) => run.issue_id === issue.id && run.status === "running") ?? null };
}

async function waitForSteer(check, what, ms = 20_000) {
  const deadline = Date.now() + ms;
  for (;;) {
    const result = check();
    if (result === true) return;
    if (Date.now() > deadline) throw new Error(`${what}: ${result}`);
    await new Promise((done) => setTimeout(done, 250));
  }
}

function streamControl(value) {
  const path = join(home, "fake-multica", "stream-control.json");
  if (value) writeFileSync(path, JSON.stringify(value));
  else rmSync(path, { force: true });
}

async function shootSteer(page, label, compact) {
  const box = page.getByRole("textbox", { name: "Comment", exact: true });
  const send = page.getByRole("button", { name: "Send comment", exact: true });
  const visible = (name) => page.getByRole("button", { name, exact: true }).filter({ visible: true });
  const say = async (text, identifier = "LUM-1") => {
    await box.fill(text);
    await send.click();
    await waitForComments(identifier, [text]);
  };
  const queuedOnce = (identifier, text) => () => {
    const facts = steerFacts(identifier, text);
    if (facts.comments.length !== 1) return `${facts.comments.length} comments`;
    const waiting = facts.runs.filter((run) => run.status === "queued");
    return waiting.length === 1 ? true : `${waiting.length} queued runs`;
  };
  await openTicket(page, TICKET, "Understood, timeouts only");

  // Sent during Builder's run: it queues as before, and its "Queued · …" line ends in Edit, the up
  // arrow and Cancel, each a 44 pt tap box on a phone.
  const first = `Use the staging keys for this (${label})`;
  await say(first);
  const arrow = visible("Send to the current run now").last();
  await arrow.waitFor({ timeout: 20_000 });
  await visible("Edit queued comment").last().waitFor();
  await visible("Cancel queued comment").last().waitFor();
  await toLatest(page);
  if (compact) {
    const boxes = [];
    for (const name of ["Edit queued comment", "Send to the current run now", "Cancel queued comment"]) boxes.push(await visible(name).last().boundingBox());
    for (const [index, tap] of boxes.entries()) {
      if (tap.width < 44 || tap.height < 44) throw new Error(`a queued comment's button is ${tap.width}x${tap.height}, under 44 pt`);
      const next = boxes[index + 1];
      if (next && next.x < tap.x + tap.width - 0.5) throw new Error("the queued comment's tap boxes overlap");
    }
    console.log(`${label}: Edit, the arrow and Cancel are ${boxes.map((tap) => `${Math.round(tap.width)}x${Math.round(tap.height)}`).join(", ")} tap boxes, side by side`);
  }
  await shoot(page, `${label}-steer-queued`);

  // Drop all three post responses. The host must find the new root and confirm it on the run.
  commentControl({ fail: "after", times: 3 });
  try {
    await arrow.click();
    await page.getByText("Added to the current run", { exact: true }).first().waitFor({ timeout: 15_000 });
    if (existsSync(join(home, "fake-multica", "comment-control.json"))) throw new Error("expected all three post responses to be dropped");
  } finally {
    commentControl(null);
  }
  await waitForSteer(() => {
    const facts = steerFacts("LUM-1", first);
    if (facts.comments.length !== 1) return `${facts.comments.length} comments`;
    if (facts.handed.length !== 1 || facts.handed[0].task_id !== facts.running?.id) return `handed ${JSON.stringify(facts.handed)}`;
    if (facts.runs.some((run) => ["queued", "dispatched", "running"].includes(run.status))) return "a follow-up run is waiting for it";
    return true;
  }, "the arrow");
  await settle(page, 600);
  await toLatest(page);
  await shoot(page, `${label}-steer-added`);
  console.log(`${label}: after three lost answers the arrow put the comment in Builder's running turn once, one comment in the thread, no follow-up run`);

  // Desktop: the key does the same for the newest comment waiting.
  if (!compact) {
    const keyed = `Also check the retry log (${label})`;
    await say(keyed);
    await visible("Send to the current run now").last().waitFor({ timeout: 20_000 });
    await page.getByText("Understood, timeouts only", { exact: false }).first().click();
    await page.keyboard.press("Control+Shift+U");
    await waitForSteer(() => (steerFacts("LUM-1", keyed).handed.length === 1 ? true : "not handed"), "Mod+Shift+U");
    await page.keyboard.press("Shift+?");
    await page.getByText("Send your queued comment to the current run", { exact: true }).first().waitFor({ timeout: 5_000 });
    await page.keyboard.press("Escape");
    console.log(`${label}: Mod+Shift+U sent the newest queued comment into the run; the shortcut help lists it`);
  }

  // Edit: the comment is taken back (its run cancelled) and its text is in the box; sending it again
  // queues the edited text once.
  const draft = `Rotate the keys after the deploy (${label})`;
  await say(draft);
  await waitForSteer(queuedOnce("LUM-1", draft), "queued before Edit");
  await visible("Edit queued comment").last().click();
  await expectEditFocused(box, draft, "Edit on a queued comment");
  await waitForSteer(() => {
    const facts = steerFacts("LUM-1", draft);
    return facts.comments.length === 0 && facts.runs.every((run) => run.status === "cancelled") ? true : `${facts.comments.length} comments, runs ${facts.runs.map((run) => run.status)}`;
  }, "Edit took it back");
  await toLatest(page);
  await shoot(page, `${label}-steer-edit`);
  const edited = `Rotate the keys before the deploy (${label})`;
  await box.fill(edited);
  await send.click();
  await waitForComments("LUM-1", [edited]);
  await waitForSteer(queuedOnce("LUM-1", edited), "the edited text queued once");
  console.log(`${label}: Edit took the comment back into the box; the edited text was sent and queued once`);

  // Cancel on the newest comment: gone with its run, an Undo row; Undo sends it again, once.
  await visible("Cancel queued comment").last().click();
  await page.getByText("Comment withdrawn.", { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 15_000 });
  await waitForSteer(() => {
    const facts = steerFacts("LUM-1", edited);
    return facts.comments.length === 0 && facts.runs.every((run) => run.status === "cancelled") ? true : `${facts.comments.length} comments, runs ${facts.runs.map((run) => run.status)}`;
  }, "Cancel withdrew it");
  await settle(page, 500);
  await shoot(page, `${label}-steer-cancelled`);
  await visible("Undo").first().click();
  await waitForSteer(queuedOnce("LUM-1", edited), "Undo sent it again once");
  console.log(`${label}: Cancel withdrew the comment and its run; Undo sent it again, once`);

  // Cancel on one with a comment after it asks first, since sending it again would move it.
  const older = `Ping me when it is merged (${label})`;
  const newer = `Thanks (${label})`;
  await say(older);
  await say(newer);
  await waitForSteer(queuedOnce("LUM-1", newer), "both queued");
  await page.getByText(older, { exact: true }).first().waitFor();
  await page.getByText(newer, { exact: true }).first().waitFor();
  const olderRow = page.locator("div").filter({ has: page.getByText(older, { exact: true }) }).filter({ has: visible("Cancel queued comment") }).last();
  await arrow.waitFor();
  if (await olderRow.getByRole("button", { name: "Send to the current run now" }).count() || await visible("Send to the current run now").count() !== 1) throw new Error("only the newest queued root should have an arrow");
  await olderRow.getByRole("button", { name: "Cancel queued comment", exact: true }).click();
  await page.getByText("Withdraw this comment?", { exact: true }).waitFor({ timeout: 5_000 });
  await shoot(page, `${label}-steer-confirm`);
  await page.getByRole("button", { name: "Confirm withdraw comment" }).click();
  await waitForSteer(() => (steerFacts("LUM-1", older).comments.length === 0 && steerFacts("LUM-1", newer).comments.length === 1 ? true : "not withdrawn alone"), "Cancel after confirming");
  console.log(`${label}: Cancel on an earlier comment asked first, then withdrew only that one`);

  // A run that can't take added messages (Docs Bot on LUM-6): Edit and Cancel, no arrow.
  if (compact) await page.goBack();
  else await page.getByRole("button", { name: "Back to board" }).click();
  await settle(page, 500);
  await openTicket(page, /^LUM-6: /, "Users searching for a ticket number");
  const docs = `Rank by recency too (${label})`;
  await say(docs, "LUM-6");
  await visible("Edit queued comment").last().waitFor({ timeout: 20_000 });
  await settle(page, 1000);
  if (await visible("Send to the current run now").count()) throw new Error("an arrow on a comment waiting behind a run that can't take added messages");
  await toLatest(page);
  await shoot(page, `${label}-steer-unsupported`);
  console.log(`${label}: behind Docs Bot's run, which can't take added messages, the comment has Edit and Cancel and no arrow`);

  // The run ended before the tap (the page didn't know yet): nothing changes, and the comment says
  // the follow-up run handles it.
  if (compact) await page.goBack();
  else await page.getByRole("button", { name: "Back to board" }).click();
  await settle(page, 500);
  await openTicket(page, TICKET, "Understood, timeouts only");
  const late = `One more thing before you finish (${label})`;
  await say(late);
  const lateArrow = visible("Send to the current run now").last();
  await lateArrow.waitFor({ timeout: 20_000 });
  await toLatest(page);
  streamControl({ stall: true });
  try {
    const state = fakeState();
    const issue = state.issues.find((item) => item.identifier === "LUM-1");
    const running = state.runs.find((run) => run.issue_id === issue.id && run.status === "running");
    Object.assign(running, { status: "completed", completed_at: new Date().toISOString() });
    writeFileSync(join(home, "fake-multica", "state.json"), JSON.stringify(state));
    await lateArrow.click();
    await page.getByText("The run ended first; Builder handles this in the follow-up run", { exact: true }).first().waitFor({ timeout: 15_000 });
  } finally {
    streamControl(null);
  }
  await waitForSteer(queuedOnce("LUM-1", late), "the late comment kept its follow-up run");
  if (steerFacts("LUM-1", late).handed.length) throw new Error("a comment was handed to a run that had ended");
  await settle(page, 500);
  await shoot(page, `${label}-steer-ended`);
  console.log(`${label}: with the run ended before the tap, nothing changed and the comment says the follow-up run handles it`);
}

// Chat (issue #100) against the fake's chat switches (chat-control.json beside its state): the list,
// a conversation, New chat, two messages sent while the agent replies (each its own turn, in order),
// a slow send, a failed send held with Retry (failing before and after posting: one message each),
// a reload mid-send, the side panel beside a ticket, expanded, "Make this a ticket" and the empty
// state. Needs a fresh daemon per size.
// Images from the composers (SWE-1658), on a fresh daemon per size: the attach button opens the
// system picker; a picked image shows as a thumbnail and is staged on the host; an image-only
// comment; a reply with text and a pasted screenshot; a file that isn't an image refused; an upload
// that fails at send, Retry posting it once with one attachment; a text-only comment unchanged; a
// reload keeping the images; a new chat whose first message carries an image; an image-only chat
// message. Each send is checked in the fake's state.
// Presses an attach button and picks `files` in the system picker. The frame's page must have run its
// script first; a composer that re-renders can replace the frame under the click, so a press that
// opens no picker is tried again.
async function chooseFiles(page, frameElement, files) {
  for (let attempt = 1; ; attempt++) {
    const frame = frameElement.contentFrame();
    await frame.locator("body[data-ready]").waitFor({ state: "attached", timeout: 10_000 });
    const chooser = page.waitForEvent("filechooser", { timeout: 5_000 });
    await frame.getByRole("button", { name: "Attach images" }).click();
    try {
      await (await chooser).setFiles(files);
      return;
    } catch (error) {
      if (attempt >= 3) throw error;
      console.log(`the attach button opened no picker (try ${attempt}); again`);
    }
  }
}

// Images on a local (Paseo) connection (SWE-1658): PASEO_DEV_NO_MULTICA=1, then seed-local, a
// fresh daemon per size. A comment to a ticket's agent with an image and text, and an image-only
// chat message, each reach Paseo as prompt images (the plugin keeps the files on the host and the
// messages show them, after a reload too); a note on a draft with no agent says it can't hold images.
async function shootLocalUploads(context, label, compact) {
  const page = await context.newPage();
  const { download } = await import("./fake-multica/attachments.mjs");
  const dir = join(home, "upload-files");
  mkdirSync(dir, { recursive: true });
  const chart = join(dir, `local-${label}.png`);
  writeFileSync(chart, download("lumen", "latency"));
  const sent = () => {
    try {
      return JSON.parse(readFileSync(join(home, "plugin-data", "multica", "uploads", "sent.json"), "utf8"));
    } catch {
      return {};
    }
  };
  const frame = () => page.locator('iframe[data-testid="attach-images"]').filter({ visible: true }).last();
  const tile = page.getByLabel(new RegExp(`^local-${label}\\.png, .*, ready$`)).filter({ visible: true }).first();
  const openTicket = async () => {
    await openMultica(page, compact);
    await navTo(page, compact, /^Issues/);
    await page.getByText("LW-", { exact: false }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
    if (compact) await page.getByRole("tab", { name: /^In Review, \d+$/i }).first().click();
    await page.getByRole("button", { name: /: Retry timeouts on checkout/ }).first().click();
  };
  await openApp(page, compact);
  await openTicket();
  const box = page.getByRole("textbox", { name: "Comment", exact: true });
  await box.waitFor({ timeout: 30_000 });
  await settle(page, 800);
  await chooseFiles(page, frame(), chart);
  await tile.waitFor({ timeout: 15_000 });
  await box.fill(`Here is the latency chart (${label})`);
  await page.getByRole("button", { name: "Send comment", exact: true }).filter({ visible: true }).first().click();
  await page.getByLabel(`Image: local-${label}.png`, { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
  if (!Object.values(sent()).some((files) => files.some((file) => file.name === `local-${label}.png`))) throw new Error("the plugin kept no record of the comment's image");
  // A fresh load of the app (a reload lands on the board), then the ticket again.
  await page.goto(url);
  await passOnboarding(page, compact);
  await openTicket();
  await page.getByLabel(`Image: local-${label}.png`, { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
  await page.getByLabel(`Image: local-${label}.png`, { exact: true }).filter({ visible: true }).first().scrollIntoViewIfNeeded();
  await settle(page, 600);
  await shoot(page, `${label}-uploads-local-ticket`);
  console.log(`${label}: a local comment went to the agent with its image, and showed it after a reload`);

  // A ticket with no agent keeps text notes: the paperclip is dimmed and says why.
  await page.goto(url);
  await passOnboarding(page, compact);
  await openMultica(page, compact);
  await navTo(page, compact, /^Issues/);
  await page.getByText("LW-", { exact: false }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
  if (compact) await page.getByRole("tab", { name: /^Todo, \d+$/i }).first().click();
  await page.getByRole("button", { name: /: Upgrade the router/ }).first().click();
  const blocked = page.getByRole("button", { name: /^Attach images: This ticket has no agent/ }).filter({ visible: true }).last();
  await blocked.waitFor({ timeout: 30_000 });
  await blocked.click();
  await page.getByText(/^This ticket has no agent, and its notes hold text only/).filter({ visible: true }).first().waitFor({ timeout: 10_000 });
  await settle(page, 400);
  await shoot(page, `${label}-uploads-local-note`);
  console.log(`${label}: a ticket with no agent shows the paperclip dimmed, saying why`);

  // Chat: an image-only message to a new local chat.
  await page.goto(url);
  await passOnboarding(page, compact);
  await openMultica(page, compact);
  await openChatSection(page, compact);
  await page.getByRole("button", { name: "New chat", exact: true }).filter({ visible: true }).first().click();
  await showChatAgent(page, /^Chat with Fake agent/);
  await page.getByRole("button", { name: /^Chat with Fake agent/ }).first().click();
  const message = page.getByRole("textbox", { name: "Message", exact: true }).filter({ visible: true }).first();
  await message.waitFor({ timeout: 15_000 });
  await chooseFiles(page, frame(), chart);
  await tile.waitFor({ timeout: 15_000 });
  await page.getByRole("button", { name: "Send message", exact: true }).filter({ visible: true }).first().click();
  await page.getByLabel(`Image: local-${label}.png`, { exact: true }).filter({ visible: true }).last().waitFor({ timeout: 30_000 });
  await page.getByText("(image attached)").filter({ visible: true }).first().waitFor({ timeout: 30_000 });
  // The fake agent says how many images its prompt carried.
  await page.getByText("(saw 1 image)", { exact: false }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
  await settle(page, 1500);
  await shoot(page, `${label}-uploads-local-chat`);
  console.log(`${label}: an image-only local chat message reached the agent and shows its image`);
  await page.close();
}

// A valid RGB PNG of random pixels: it doesn't compress, so 2000 x 2000 is about 12 MB.
function noisePng(width, height) {
  const chunk = (type, data) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, "ascii");
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(Buffer.concat([Buffer.from(type, "ascii"), data])) >>> 0, 0);
    return Buffer.concat([head, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let i = 0; i < rows.length; i++) rows[i] = i % (width * 3 + 1) === 0 ? 0 : (Math.random() * 256) | 0;
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([signature, chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(rows, { level: 1 })), chunk("IEND", Buffer.alloc(0))]);
}

function uploadControl(value) {
  const path = join(home, "fake-multica", "upload-control.json");
  if (value) writeFileSync(path, JSON.stringify(value));
  else rmSync(path, { force: true });
}

async function shootUploads(context, page, label, compact) {
  const { download } = await import("./fake-multica/attachments.mjs");
  const dir = join(home, "upload-files");
  mkdirSync(dir, { recursive: true });
  const chart = join(dir, `chart-${label}.png`);
  writeFileSync(chart, download("lumen", "overview"));
  const notes = join(dir, "notes.txt");
  writeFileSync(notes, "not an image");
  const frames = () => page.locator('iframe[data-testid="attach-images"]').filter({ visible: true });
  // The comment box is the last on the page; an open reply box comes before it.
  const pick = async (index, files) => {
    const all = page.locator('iframe[data-testid="attach-images"]').filter({ visible: true });
    await chooseFiles(page, index === -1 ? all.last() : all.nth(index), files);
  };
  const ticketComments = (identifier) => {
    const state = fakeState();
    const issue = state.issues.find((item) => item.identifier === identifier);
    return state.comments.filter((comment) => comment.issue_id === issue.id);
  };
  const waitFor = async (check, what, ms = 20_000) => {
    const deadline = Date.now() + ms;
    for (;;) {
      const value = check();
      if (value) return value;
      if (Date.now() > deadline) {
        await page.screenshot({ path: join(out, `${label}-uploads-timeout.png`) }).catch(() => {});
        throw new Error(`timed out waiting for ${what}`);
      }
      await page.waitForTimeout(250);
    }
  };
  const serverId = readFileSync(join(home, "server-id"), "utf8").trim();
  const ticketUrl = `${url}h/${serverId}/plugin/multica/surface/issue?param.issueId=e1000000-0000-4000-8000-000000000012&param.scope=all&param.identifier=LUM-12`;
  const openLum12 = async () => {
    await page.goto(ticketUrl);
    await passOnboarding(page, compact);
    await page.getByRole("textbox", { name: "Comment", exact: true }).waitFor({ timeout: 30_000 });
    await settle(page, 600);
  };
  await openLum12();
  const box = page.getByRole("textbox", { name: "Comment", exact: true });
  // The attach button is a 44 × 44 target on every size.
  const target = await frames().first().boundingBox();
  if (!target || target.width < 44 || target.height < 44) throw new Error(`attach target ${JSON.stringify(target)}`);
  if ((await frames().count()) < 1) throw new Error("no attach button in the comment box");

  // Picked: a thumbnail, staged, Send on with no text.
  await pick(0, chart);
  const tile = page.getByLabel(new RegExp(`^chart-${label}\\.png, .*, ready$`)).filter({ visible: true }).first();
  await tile.waitFor({ timeout: 15_000 });
  await settle(page, 400);
  await shoot(page, `${label}-uploads-picked`);
  const before = ticketComments("LUM-12").length;
  await page.getByRole("button", { name: "Send comment", exact: true }).filter({ visible: true }).first().click();
  const imageOnly = await waitFor(() => ticketComments("LUM-12").find((comment, index) => index >= before && comment.attachments?.length), "the image-only comment");
  if (imageOnly.attachments.length !== 1 || !/^!\[chart-\w+\.png\]\(\/api\/attachments\/[\w-]+\/download\)$/.test(imageOnly.content)) throw new Error(`image-only comment ${JSON.stringify(imageOnly.content)}`);
  await page.getByLabel(`Image: chart-${label}.png`, { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 20_000 });
  if (await page.getByLabel(new RegExp(`^chart-${label}\\.png, `)).filter({ visible: true }).count()) throw new Error("the box kept the image after Send");
  console.log(`${label}: an image-only comment posted with one attachment, placed in its text, and drew`);

  // Not an image: refused on the device with a reason; nothing staged.
  await pick(0, notes);
  await page.getByText(/notes\.txt isn't a PNG, JPEG, GIF or WebP image/).first().waitFor({ timeout: 10_000 });
  console.log(`${label}: a text file was refused with a reason`);

  // A real PNG over 10 MB from the picker is refused, never quietly turned into a smaller JPEG.
  const bigPng = join(dir, "big-picked.png");
  writeFileSync(bigPng, noisePng(2000, 2000));
  await pick(0, bigPng);
  await page.getByText(/big-picked\.png is 1\d\.\d MB; images up to 10 MB/).first().waitFor({ timeout: 10_000 });
  await page.waitForTimeout(1500);
  if (await page.getByLabel(/^big-picked\.(png|jpg), /).filter({ visible: true }).count()) throw new Error("a picked PNG over the limit was staged");
  console.log(`${label}: a picked ${(statSync(bigPng).size / 1048576).toFixed(1)} MB PNG was refused with its size, as before`);

  // A reply with text and a pasted screenshot.
  await page.getByRole("button", { name: "Reply to Sam Okafor", exact: true }).filter({ visible: true }).first().click();
  const reply = page.getByRole("textbox", { name: "Reply to Sam Okafor", exact: true }).filter({ visible: true }).first();
  await reply.waitFor({ timeout: 10_000 });
  await reply.fill(`Same crash on the tablet (${label})`);
  const pasteFrame = page.locator('iframe[data-testid="attach-images"]').filter({ visible: true }).first().contentFrame();
  await pasteFrame.locator("body[data-ready]").waitFor({ state: "attached", timeout: 10_000 });
  const bytes = readFileSync(chart).toString("base64");
  await pasteFrame.locator("body").evaluate(async (body, data) => {
    const blob = new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], { type: "image/png" });
    const transfer = new DataTransfer();
    transfer.items.add(new File([blob], "", { type: "image/png" }));
    document.getElementById("b").focus();
    document.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
  }, bytes);
  await page.getByLabel(/^pasted-image\.png, .*, ready$/).filter({ visible: true }).first().waitFor({ timeout: 15_000 });
  await settle(page, 300);
  await shoot(page, `${label}-uploads-reply`);
  await page.getByRole("button", { name: "Send reply", exact: true }).filter({ visible: true }).first().click();
  const replied = await waitFor(() => ticketComments("LUM-12").find((comment) => comment.content === `Same crash on the tablet (${label})`), "the reply");
  if (!replied.parent_id || replied.attachments?.length !== 1 || replied.attachments[0].filename !== "pasted-image.png") throw new Error(`reply ${JSON.stringify(replied)}`);
  console.log(`${label}: a reply with text and a pasted image posted under its thread with one attachment`);

  // Upload fails at send: Not sent with the reason, the image kept; Retry posts it once.
  uploadControl({ fail: true, times: 1 });
  await pick(-1, chart);
  await tile.waitFor({ timeout: 15_000 });
  await box.fill(`Retry check (${label})`);
  await page.getByRole("button", { name: "Send comment", exact: true }).filter({ visible: true }).first().click();
  await page.getByText(/Not sent · .*upload failed/).filter({ visible: true }).first().waitFor({ timeout: 20_000 });
  await settle(page, 300);
  await shoot(page, `${label}-uploads-failed`);
  await page.getByRole("button", { name: "Retry sending" }).filter({ visible: true }).first().click();
  const retried = await waitFor(() => ticketComments("LUM-12").filter((comment) => comment.content === `Retry check (${label})`), "the retried comment");
  await page.waitForTimeout(1500);
  const copies = ticketComments("LUM-12").filter((comment) => comment.content === `Retry check (${label})`);
  if (copies.length !== 1 || copies[0].attachments?.length !== 1) throw new Error(`retry left ${copies.length} comments, ${copies[0]?.attachments?.length} attachments`);
  void retried;
  console.log(`${label}: a failed upload kept the message; Retry posted it once with one attachment`);

  // Text only, as before.
  await box.fill(`Plain text still works (${label})`);
  await page.getByRole("button", { name: "Send comment", exact: true }).filter({ visible: true }).first().click();
  const plain = await waitFor(() => ticketComments("LUM-12").find((comment) => comment.content === `Plain text still works (${label})`), "the text-only comment");
  if (plain.attachments?.length) throw new Error("a text-only comment carried files");

  // Paste image (SWE-1679): on a phone the comment box has a button that reads the clipboard on a tap.
  // The browser stands in for the iPhone's web view: navigator.clipboard is stubbed in the frame.
  const pasteFrames = () => page.locator('iframe[data-testid="paste-image"]').filter({ visible: true });
  if (!compact) {
    if (await pasteFrames().count()) throw new Error("a Paste image button on the wide layout");
  } else {
    const pasteBox = await pasteFrames().last().boundingBox();
    if (!pasteBox || pasteBox.width < 44 || pasteBox.height < 44) throw new Error(`paste target ${JSON.stringify(pasteBox)}`);
    const clip = async (frameLocator, mode, data) => {
      const frame = frameLocator.contentFrame();
      await frame.locator("body[data-ready]").waitFor({ state: "attached", timeout: 10_000 });
      await frame.locator("body").evaluate((_, [mode, data]) => {
        const blob = (type) => new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], { type });
        window.__reads = (window.__reads || 0);
        const read = async () => {
          window.__reads++;
          if (mode === "denied") throw new DOMException("Read permission denied.", "NotAllowedError");
          if (mode === "text") return [{ types: ["text/plain"], getType: async () => new Blob(["hello"], { type: "text/plain" }) }];
          if (mode === "big") {
            const c = document.createElement("canvas");
            c.width = 2400; c.height = 2400;
            const g = c.getContext("2d"), img = g.createImageData(2400, 2400);
            for (let i = 0; i < img.data.length; i++) img.data[i] = (Math.random() * 256) | 0;
            g.putImageData(img, 0, 0);
            const png = await new Promise((done) => c.toBlob(done, "image/png"));
            window.__bigSize = png.size;
            return [{ types: ["image/png"], getType: async () => png }];
          }
          // A photo copied on an iPhone offers several representations of the one image.
          return [{ types: ["text/plain", "image/jpeg", "image/png"], getType: async (type) => (type === "text/plain" ? new Blob(["IMG_0001"]) : blob(type)) }];
        };
        Object.defineProperty(navigator, "clipboard", { configurable: true, value: { read } });
      }, [mode, data]);
      await frame.locator("#p").click();
      return frame;
    };
    const pastedTiles = () => page.getByLabel(/^pasted-image\.(png|jpg), /).filter({ visible: true });
    const commentPaste = () => pasteFrames().last();
    // An empty reply (which closes once left empty) stays open until the image lands, posted alone
    // under that thread: once with the clipboard read taking 900 ms, once with the read immediate and
    // the file read taking 900 ms (the frame's tap is over before the image is posted).
    for (const slow of ["clipboard", "file"]) {
      // A reply box just sent from stays open with the focus; otherwise open it.
      const emptyReply = page.getByRole("textbox", { name: "Reply to Sam Okafor", exact: true }).filter({ visible: true }).first();
      if (!(await emptyReply.isVisible())) await page.getByRole("button", { name: "Reply to Sam Okafor", exact: true }).filter({ visible: true }).first().click();
      await emptyReply.waitFor({ timeout: 10_000 });
      if (await emptyReply.inputValue()) throw new Error("the reply box isn't empty");
      await emptyReply.focus();
      const replyPaste = pasteFrames().first().contentFrame();
      await replyPaste.locator("body[data-ready]").waitFor({ state: "attached", timeout: 10_000 });
      await replyPaste.locator("body").evaluate((_, [data, slow]) => {
        const items = () => [{ types: ["image/png"], getType: async () => new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], { type: "image/png" }) }];
        const read = slow === "clipboard" ? () => new Promise((done) => setTimeout(() => done(items()), 900)) : async () => items();
        Object.defineProperty(navigator, "clipboard", { configurable: true, value: { read } });
        if (slow === "file") {
          const original = FileReader.prototype.readAsDataURL;
          FileReader.prototype.readAsDataURL = function (blob) {
            setTimeout(() => original.call(this, blob), 900);
          };
        }
      }, [bytes, slow]);
      const beforeReply = ticketComments("LUM-12").length;
      await replyPaste.locator("#p").click();
      await page.waitForTimeout(2000);
      if (!(await emptyReply.isVisible())) throw new Error(`the empty reply closed while the paste was in flight (slow ${slow} read)`);
      await page.getByLabel(/^pasted-image\.png, .*, ready$/).filter({ visible: true }).first().waitFor({ timeout: 15_000 });
      if ((await pastedTiles().count()) !== 1) throw new Error(`a delayed paste made ${await pastedTiles().count()} tiles`);
      await page.getByRole("button", { name: "Send reply", exact: true }).filter({ visible: true }).first().click();
      const imageReply = await waitFor(() => ticketComments("LUM-12").find((comment, index) => index >= beforeReply && comment.parent_id), `the image-only reply (slow ${slow} read)`);
      if (imageReply.parent_id !== replied.parent_id || imageReply.attachments?.length !== 1 || imageReply.attachments[0].filename !== "pasted-image.png") throw new Error(`image-only reply ${JSON.stringify(imageReply)}`);
      await page.waitForTimeout(500);
      console.log(`${label}: an empty reply stayed open through a 900 ms ${slow} read and posted the pasted image alone under its thread`);
    }

    // A copied photo: one tile, though the clipboard holds PNG and JPEG of it; then removed.
    await box.fill(`Pasted from Photos (${label})`);
    await clip(commentPaste(), "photo", bytes);
    await pastedTiles().first().waitFor({ timeout: 15_000 });
    await page.waitForTimeout(800);
    if ((await pastedTiles().count()) !== 1) throw new Error(`a pasted photo made ${await pastedTiles().count()} tiles`);
    await settle(page, 300);
    await shoot(page, `${label}-uploads-pasted`);
    await page.getByRole("button", { name: "Remove pasted-image.png", exact: true }).filter({ visible: true }).first().click();
    await page.waitForTimeout(400);
    if (await pastedTiles().count()) throw new Error("Remove left the pasted image");
    if ((await box.inputValue()) !== `Pasted from Photos (${label})`) throw new Error("removing the image changed the draft");
    // A copied screenshot, sent with the text: one comment, one attachment.
    let before2 = ticketComments("LUM-12").length;
    await clip(commentPaste(), "photo", bytes);
    await page.getByLabel(/^pasted-image\.png, .*, ready$/).filter({ visible: true }).first().waitFor({ timeout: 15_000 });
    await page.getByRole("button", { name: "Send comment", exact: true }).filter({ visible: true }).first().click();
    const withText = await waitFor(() => ticketComments("LUM-12").find((comment, index) => index >= before2 && comment.content.startsWith(`Pasted from Photos (${label})`)), "the comment with a pasted image");
    if (withText.attachments?.length !== 1 || withText.attachments[0].filename !== "pasted-image.png") throw new Error(`pasted comment ${JSON.stringify(withText)}`);
    console.log(`${label}: Paste image added a copied photo once (of its PNG and JPEG), Remove took it off, and a pasted screenshot posted with the text, one attachment`);
    // Nothing to paste: a notice, nothing staged.
    await clip(commentPaste(), "text", bytes);
    await page.getByText("No image on the clipboard", { exact: false }).first().waitFor({ timeout: 10_000 });
    if (await pastedTiles().count()) throw new Error("a text clipboard staged an image");
    // Refused: the notice, the draft kept, and the button becomes a paste target the system's Paste reaches.
    const kept = `Keep this draft (${label})`;
    await box.fill(kept);
    const denied = await clip(commentPaste(), "denied", bytes);
    await page.getByText("can't read the clipboard here", { exact: false }).first().waitFor({ timeout: 10_000 });
    if ((await box.inputValue()) !== kept) throw new Error("a refused clipboard lost the draft");
    if ((await denied.locator("#p").getAttribute("contenteditable")) !== "true") throw new Error("the refused button didn't become a paste target");
    await settle(page, 300);
    await shoot(page, `${label}-uploads-paste-denied`);
    await denied.locator("body").evaluate((_, data) => {
      const blob = new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], { type: "image/png" });
      const transfer = new DataTransfer();
      transfer.items.add(new File([blob], "", { type: "image/png" }));
      document.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
    }, bytes);
    await page.getByLabel(/^pasted-image\.png, .*, ready$/).filter({ visible: true }).first().waitFor({ timeout: 15_000 });
    if ((await pastedTiles().count()) !== 1) throw new Error("the system Paste added the image more than once");
    if ((await box.inputValue()) !== kept) throw new Error("the system Paste changed the draft");
    console.log(`${label}: an empty clipboard and a refused read each said why, kept the draft, and the system Paste on the target attached once`);
    await page.getByRole("button", { name: "Remove pasted-image.png", exact: true }).filter({ visible: true }).first().click();
    // A photo too big to attach as it is goes as a JPEG under the limit.
    await box.fill("");
    before2 = ticketComments("LUM-12").length;
    const bigFrame = await clip(pasteFrames().last(), "big", bytes);
    await page.getByLabel(/^pasted-image\.jpg, .*, ready$/).filter({ visible: true }).first().waitFor({ timeout: 60_000 });
    const bigSize = await bigFrame.locator("body").evaluate(() => window.__bigSize);
    await page.getByRole("button", { name: "Send comment", exact: true }).filter({ visible: true }).first().click();
    const big = await waitFor(() => ticketComments("LUM-12").find((comment, index) => index >= before2 && comment.attachments?.length), "the image-only comment from a big paste");
    if (big.attachments.length !== 1 || big.attachments[0].filename !== "pasted-image.jpg") throw new Error(`big paste ${JSON.stringify(big)}`);
    console.log(`${label}: a ${(bigSize / 1048576).toFixed(1)} MB pasted PNG went as one JPEG under 10 MB, image only`);
  }

  // A reload keeps them.
  await openLum12();
  for (const name of [`chart-${label}.png`, "pasted-image.png"]) await page.getByLabel(`Image: ${name}`, { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 20_000 });
  await page.getByText(`Same crash on the tablet (${label})`).filter({ visible: true }).first().scrollIntoViewIfNeeded();
  await settle(page, 600);
  await shoot(page, `${label}-uploads-ticket`);
  console.log(`${label}: after a reload the comment and reply still show their images`);
  // Off the ticket, so the chat's composer is the only one on screen.
  await page.goto(url);
  await passOnboarding(page, compact);
  await openBoard(page, compact);

  // Chat: a new chat's first message with an image, then an image-only message.
  chatControl({ replyMs: 1500 });
  await openChatSection(page, compact);
  await page.getByRole("button", { name: "New chat", exact: true }).filter({ visible: true }).first().click();
  await showChatAgent(page, /^Chat with Builder/);
  await page.getByRole("button", { name: /^Chat with Builder/ }).first().click();
  const message = page.getByRole("textbox", { name: "Message", exact: true }).filter({ visible: true }).first();
  await message.waitFor({ timeout: 15_000 });
  const chatFrame = page.locator('iframe[data-testid="attach-images"]').filter({ visible: true }).last();
  const chatPick = async (files) => {
    await chooseFiles(page, chatFrame, files);
  };
  await chatPick(chart);
  await tile.waitFor({ timeout: 15_000 });
  const first = `What does this chart show? (${label})`;
  await message.fill(first);
  await shoot(page, `${label}-uploads-chat-new`);
  await page.getByRole("button", { name: "Send message", exact: true }).filter({ visible: true }).first().click();
  const sent = await waitFor(() => fakeState().chatMessages.find((item) => item.content.endsWith(first)), "the first chat message");
  if (sent.attachments?.length !== 1) throw new Error("the new chat's first message has no image");
  await page.getByLabel(`Image: chart-${label}.png`, { exact: true }).filter({ visible: true }).last().waitFor({ timeout: 20_000 });
  await page.getByText(/^On "/).filter({ visible: true }).first().waitFor({ timeout: 20_000 });
  if (compact) {
    // A pasted screenshot goes with a chat message too, on that chat.
    const chatPaste = page.locator('iframe[data-testid="paste-image"]').filter({ visible: true }).last();
    const frame = chatPaste.contentFrame();
    await frame.locator("body[data-ready]").waitFor({ state: "attached", timeout: 10_000 });
    await frame.locator("body").evaluate((_, data) => {
      const read = async () => [{ types: ["image/png"], getType: async () => new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], { type: "image/png" }) }];
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: { read } });
    }, readFileSync(chart).toString("base64"));
    await frame.locator("#p").click();
    await page.getByLabel(/^pasted-image\.png, .*, ready$/).filter({ visible: true }).first().waitFor({ timeout: 15_000 });
    const text = `Pasted into the chat (${label})`;
    await message.fill(text);
    await page.getByRole("button", { name: "Send message", exact: true }).filter({ visible: true }).first().click();
    const pastedChat = await waitFor(() => fakeState().chatMessages.find((item) => item.content.endsWith(text)), "the chat message with a pasted image");
    if (pastedChat.chat_session_id !== sent.chat_session_id || pastedChat.attachments?.length !== 1) throw new Error(`pasted chat message ${JSON.stringify(pastedChat)}`);
    await page.waitForTimeout(2500);
    console.log(`${label}: a pasted screenshot went with a chat message on its own chat, one image`);
  }
  await chatPick(chart);
  await tile.waitFor({ timeout: 15_000 });
  await page.getByRole("button", { name: "Send message", exact: true }).filter({ visible: true }).first().click();
  const only = await waitFor(() => fakeState().chatMessages.find((item) => item.chat_session_id === sent.chat_session_id && item.role === "user" && /^!\[chart-\w+\.png\]/.test(item.content)), "the image-only chat message");
  if (only.attachments?.length !== 1) throw new Error("the image-only chat message has no image");
  await page.waitForTimeout(2500);
  await settle(page, 600);
  await shoot(page, `${label}-uploads-chat`);
  console.log(`${label}: a new chat's first message and an image-only message each carried one image`);
  chatControl(null);
  uploadControl(null);
}

function chatControl(value) {
  const path = join(home, "fake-multica", "chat-control.json");
  if (value) writeFileSync(path, JSON.stringify(value));
  else rmSync(path, { force: true });
}

function fakeState() {
  return JSON.parse(readFileSync(join(home, "fake-multica", "state.json"), "utf8"));
}

// The messages of the fake chat holding a message with `marker`, oldest first, as "role: text".
function fakeChatWith(marker) {
  const state = fakeState();
  const hit = (state.chatMessages ?? []).find((message) => message.content.includes(marker));
  if (!hit) return [];
  return state.chatMessages
    .filter((message) => message.chat_session_id === hit.chat_session_id)
    .sort((a, b) => a.created_at.localeCompare(b.created_at))
    .map((message) => `${message.role}: ${message.content}`);
}

async function waitForChat(marker, check, what, ms = 30_000) {
  const deadline = Date.now() + ms;
  for (;;) {
    const messages = fakeChatWith(marker);
    if (check(messages)) {
      await new Promise((done) => setTimeout(done, 1500));
      const again = fakeChatWith(marker);
      if (!check(again)) throw new Error(`${what}: changed to ${JSON.stringify(again)}`);
      return again;
    }
    if (Date.now() > deadline) throw new Error(`${what}: got ${JSON.stringify(messages)}`);
    await new Promise((done) => setTimeout(done, 250));
  }
}

// Exactly these user messages, once each and in this order, in the chat holding the first.
function sentOnce(texts) {
  return (messages) => {
    // With a ticket in view a message carries its mention ahead of it (issue #156).
    const mine = messages.filter((line) => line.startsWith("user: ")).map((line) => line.slice(6).replace(/^\[[^\]]*\]\(mention:\/\/issue\/[^)]*\)\n\n/, "")).filter((text) => texts.includes(text));
    return mine.length >= texts.length && JSON.stringify(mine) === JSON.stringify(texts);
  };
}

async function openChatSection(page, compact) {
  if (compact) await navTo(page, compact, /^Chat, \d+ unread$/);
  else {
    // The chat panel is a toggle whose open state comes back from storage a moment after a load, so a
    // click made before that closes the panel it was meant to open. Let the page restore it, click only
    // if it is still shut, and look again once it has settled.
    const list = page.getByRole("button", { name: "New chat", exact: true }).filter({ visible: true });
    await settle(page, 1000);
    for (let attempt = 0; attempt < 3; attempt++) {
      if (!(await list.count())) await page.getByRole("button", { name: /^Chat, \d+ unread$/ }).first().click();
      await list.first().waitFor({ timeout: 30_000 });
      await settle(page, 800);
      if (await list.count()) break;
    }
  }
  await page.getByRole("button", { name: "New chat", exact: true }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
  await settle(page, 600);
}

// Two hosts (--second-home, an Operations fake): one list with both hosts' chats, each row naming
// its host, and a chat on the second host opened from it. Run on its own (the main set's steps
// assume one host).
async function shootChatHosts(page, label, compact) {
  await addSecondHost(page, compact);
  await openMultica(page, compact).catch(() => {});
  await openChatSection(page, compact);
  const ops = page.getByRole("button", { name: /^Chat Why the nightly export stalls on Sundays with Builder/ }).first();
  await ops.waitFor({ timeout: 30_000 });
  await page.getByRole("button", { name: /^Chat Why the retry test flakes on Mondays with Builder/ }).first().waitFor({ timeout: 30_000 });
  await settle(page, 600);
  await shoot(page, `${label}-chat-hosts`);
  await ops.click();
  await page.getByText("Why the nightly export stalls on Sundays", { exact: false }).filter({ visible: true }).first().waitFor({ timeout: 15_000 });
  console.log(`${label}: both hosts' chats in one list; a Build box chat opened from it`);
}

// The phone's agent choices start closed. Wide dialogs show them as soon as they load.
async function showChatAgent(page, name) {
  const agent = page.getByRole("button", { name }).filter({ visible: true }).first();
  const dropdown = page.getByRole("button", { name: "Choose chat agent", exact: true }).filter({ visible: true }).first();
  await dropdown.or(agent).first().waitFor({ timeout: 15_000 });
  if (await dropdown.isVisible() && !await agent.isVisible()) await dropdown.click();
  await agent.waitFor({ timeout: 15_000 });
}

async function shootChat(page, label, compact) {
  if (secondHome) return shootChatHosts(page, label, compact);
  const box = page.getByRole("textbox", { name: "Message", exact: true }).filter({ visible: true }).first();
  const send = page.getByRole("button", { name: "Send message", exact: true }).filter({ visible: true }).first();
  const retry = page.getByRole("button", { name: "Retry sending" }).filter({ visible: true }).first();
  const say = async (text) => {
    await box.fill(text);
    await send.click();
    if ((await box.inputValue()) !== "") throw new Error("the box kept the text after Send");
  };
  const allChats = async () => {
    await page.getByRole("button", { name: "All chats", exact: true }).filter({ visible: true }).first().click();
    await page.getByRole("button", { name: "New chat", exact: true }).filter({ visible: true }).first().waitFor({ timeout: 15_000 });
  };
  try {
    // The list: three invented chats, one unread, one whose reply is still coming.
    await openChatSection(page, compact);
    await page.getByRole("button", { name: /^Chat What to check in a payments PR with Reviewer, 1 unread/ }).first().waitFor({ timeout: 15_000 });
    await shoot(page, `${label}-chat-list`);

    // A conversation: opening it marks it read.
    await page.getByRole("button", { name: /^Chat What to check in a payments PR with Reviewer/ }).first().click();
    await page.getByText("Amounts", { exact: false }).filter({ visible: true }).first().waitFor({ timeout: 15_000 });
    await settle(page, 600);
    await shoot(page, `${label}-chat-conversation`);
    await allChats();
    await page.getByRole("button", { name: /^Chat What to check in a payments PR with Reviewer$/ }).first().waitFor({ timeout: 15_000 });
    console.log(`${label}: opening a chat marked it read`);

    // New chat with the agent picker.
    await page.getByRole("button", { name: "New chat", exact: true }).filter({ visible: true }).first().click();
    if (compact) {
      const dropdown = page.getByRole("button", { name: "Choose chat agent", exact: true });
      await dropdown.waitFor({ timeout: 15_000 });
      if (await dropdown.getAttribute("aria-expanded") === "true" || await page.getByRole("button", { name: /^Chat with Builder/ }).isVisible()) {
        throw new Error("New chat showed agent choices before expanding the picker");
      }
      await shoot(page, `${label}-chat-agent-collapsed`);
      await dropdown.click();
      await dropdown.click();
      if (await page.getByRole("button", { name: /^Chat with Builder/ }).isVisible()) throw new Error("The chat agent picker didn't collapse");
    }
    await showChatAgent(page, /^Chat with Builder/);
    await settle(page, 400);
    await shoot(page, `${label}-chat-new`);
    await page.getByRole("button", { name: /^Chat with Builder/ }).first().click();
    await box.waitFor({ timeout: 15_000 });

    // Two messages while the agent replies: the second queues behind the first and each gets its reply.
    chatControl({ replyMs: 6000 });
    const first = `Chat check: why does the build cache miss after a rebase? (${label})`;
    const second = `Chat check: and is it the same on CI? (${label})`;
    await say(first);
    await waitForChat(first, (messages) => messages.length >= 1, "the first message arrives");
    await page.getByText(/Builder is replying/).filter({ visible: true }).first().waitFor({ timeout: 15_000 });
    await say(second);
    await page.getByLabel("Your message, queued").filter({ visible: true }).first().waitFor({ timeout: 15_000 });
    await settle(page, 300);
    await shoot(page, `${label}-chat-replying`);
    // Live: how long after the scripted turn ended (the reply's time in the fake) the page shows it.
    await page.getByText(`On "${second}`, { exact: false }).filter({ visible: true }).first().waitFor({ timeout: 40_000 });
    const shownAt = Date.now();
    const order = await waitForChat(first, (messages) => messages.length >= 4, "two replies", 10_000);
    const roles = order.map((line) => line.split(":")[0]).join(",");
    if (roles !== "user,assistant,user,assistant" || !order[0].includes(first) || !order[2].includes(second)) throw new Error(`chat order ${JSON.stringify(order)}`);
    const reply = fakeState().chatMessages.find((message) => message.role === "assistant" && message.content.includes(second));
    console.log(`${label}: the second reply showed ${shownAt - Date.parse(reply.created_at)} ms after its turn ended in the fake`);
    await page.getByText(/Builder is replying|Waiting for Builder/).filter({ visible: true }).first().waitFor({ state: "hidden", timeout: 10_000 });
    await settle(page, 400);
    await shoot(page, `${label}-chat-replied`);
    sentOnce([first, second])(order) || (() => { throw new Error("sent twice"); })();
    console.log(`${label}: two messages sent mid-reply arrived once each, message/reply/message/reply`);

    // A slow send: the box is free at once and the message shows as sending.
    chatControl({ delayMs: 4000, replyMs: 1500 });
    const slow = `Chat check: slow send (${label})`;
    await say(slow);
    await page.getByText(/^Sending/).filter({ visible: true }).first().waitFor({ timeout: 3_000 });
    await shoot(page, `${label}-chat-sending`);
    await waitForChat(first, sentOnce([first, second, slow]), "the slow send");

    // Not sent: the text stays with Retry, and the next one waits behind it.
    chatControl({ fail: "before", replyMs: 1500 });
    const failing = [`Chat check: fails first (${label})`, `Chat check: waits behind it (${label})`];
    for (const text of failing) await say(text);
    await retry.waitFor({ timeout: 15_000 });
    await page.getByText("Waiting: the message above wasn't sent", { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 5_000 });
    await settle(page, 1000);
    await shoot(page, `${label}-chat-failed`);
    if (fakeChatWith(first).some((line) => failing.some((text) => line.includes(text)))) throw new Error("a failed chat message was posted");
    chatControl({ replyMs: 1500 });
    await retry.click();
    await waitForChat(first, sentOnce([first, second, slow, ...failing]), "Retry sends both in order");
    console.log(`${label}: a failed message kept its text, held the next, and Retry sent both once, in order`);

    // Edit puts the message back in the box, focused with the caret at the end: Enter sends it again.
    chatControl({ fail: "before", times: 1, replyMs: 1500 });
    const edited = `Chat check: edit and send again (${label})`;
    await say(edited);
    await page.getByRole("button", { name: "Edit unsent message" }).filter({ visible: true }).first().click({ timeout: 15_000 });
    await expectEditFocused(box, edited, "a chat message");
    if (compact) await send.click();
    else await page.keyboard.press("Enter");
    await waitForChat(first, sentOnce([first, second, slow, ...failing, edited]), "Edit sends it again");
    console.log(`${label}: Edit focused the message box with the caret at the end and ${compact ? "Send" : "Enter"} sent it`);

    // Posted, but the answer is lost: Retry finds it instead of sending it again.
    chatControl({ fail: "after", times: 1, replyMs: 1500 });
    const lost = `Chat check: answer lost (${label})`;
    await say(lost);
    await retry.waitFor({ timeout: 15_000 });
    await retry.click();
    await retry.waitFor({ state: "hidden", timeout: 15_000 });
    await waitForChat(first, sentOnce([first, second, slow, ...failing, edited, lost]), "a lost answer retried");
    console.log(`${label}: a send whose answer was lost was retried without a second message`);

    // A reload mid-send: the outbox finishes it once, and the chat (the panel's last one) comes back.
    chatControl({ delayMs: 4000, replyMs: 1500 });
    const reload = `Chat check: survives a reload (${label})`;
    await say(reload);
    await page.waitForTimeout(800);
    await page.reload();
    await passOnboarding(page, compact);
    await waitForChat(first, sentOnce([first, second, slow, ...failing, edited, lost, reload]), "a reload mid-send", 40_000);
    chatControl(null);
    // A phone reloads onto the Chat screen, which reopens the chat shown last.
    if (compact && !(await page.getByText(reload, { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 15_000 }).then(() => true, () => false))) {
      await openMultica(page, compact).catch(() => {});
      await openChatSection(page, compact);
      await page.getByRole("button", { name: /^Chat .* with Builder/ }).first().click();
    }
    await page.getByText(reload, { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
    console.log(`${label}: a reload mid-send resumed it and sent it once${compact ? "" : "; the panel reopened on the same chat"}`);

    if (!compact) {
      // The panel beside a ticket, then expanded to the full screen and back.
      const comment = page.getByRole("textbox", { name: "Comment", exact: true });
      if (!(await comment.isVisible().catch(() => false))) {
        await openMultica(page, compact).catch(() => {});
        // Multica opens on the Inbox (SWE-1661): the board is under Issues.
        await navTo(page, compact, /^Issues/);
        await boardReady(page);
        await openTicket(page, TICKET, "Understood, timeouts only");
      }
      await box.waitFor({ timeout: 15_000 });
      await settle(page, 600);
      await shoot(page, `${label}-chat-beside-ticket`);
      await page.getByRole("button", { name: "Expand chat", exact: true }).click();
      await page.getByRole("button", { name: "Collapse chat to the side", exact: true }).waitFor({ timeout: 10_000 });
      await settle(page, 600);
      await shoot(page, `${label}-chat-expanded`);
      await page.getByRole("button", { name: "Collapse chat to the side", exact: true }).click();
      await comment.waitFor({ timeout: 10_000 });
      console.log(`${label}: the panel sat beside a ticket, expanded and collapsed back to it`);
    }

    // Make this a ticket: the New ticket dialog, prefilled from the chat. (Beside a ticket, the
    // ticket's own More actions comes first; the chat's is the last.)
    await page.getByRole("button", { name: "More actions", exact: true }).filter({ visible: true }).last().click();
    await page.getByRole("button", { name: "Make this a ticket", exact: true }).filter({ visible: true }).first().click();
    const title = page.getByRole("textbox", { name: "Title", exact: true }).filter({ visible: true }).first();
    await title.waitFor({ timeout: 10_000 });
    if (!(await title.inputValue()).startsWith("Chat check: why does the build cache miss")) throw new Error(`ticket title ${await title.inputValue()}`);
    await settle(page, 400);
    await shoot(page, `${label}-chat-ticket`);
    const before = fakeState().issues.length;
    await page.getByRole("button", { name: /^Create(?! another)/ }).filter({ visible: true }).first().click();
    const deadline = Date.now() + 15_000;
    while (fakeState().issues.length === before) {
      if (Date.now() > deadline) throw new Error("Make this a ticket created nothing");
      await page.waitForTimeout(250);
    }
    const made = fakeState().issues.find((issue) => issue.title.startsWith("Chat check: why does the build cache miss")) ?? fakeState().issues.at(-1);
    if (!made.title.startsWith("Chat check: why does the build cache miss") || !made.description?.includes("> Chat check:")) throw new Error(`made ${JSON.stringify(made.title)}`);
    console.log(`${label}: Make this a ticket created ${made.identifier} with the chat quoted`);
    await settle(page, 800);

    await chatContextChecks(page, label, compact);

    // The empty state: no chats at all (the fake's chats removed, then a reload).
    const statePath = join(home, "fake-multica", "state.json");
    const state = fakeState();
    writeFileSync(statePath, JSON.stringify({ ...state, chatSessions: [], chatMessages: [], chatTasks: [] }, null, 2));
    await page.reload();
    await passOnboarding(page, compact);
    // The chat shown last (a phone reloads onto the Chat screen) is gone now: the list comes back.
    if (compact && !(await page.getByRole("button", { name: "New chat", exact: true }).filter({ visible: true }).first().waitFor({ timeout: 15_000 }).then(() => true, () => false))) {
      await openMultica(page, compact).catch(() => {});
      await openChatSection(page, compact);
    }
    await page.getByText("Ask an agent about anything that isn't a ticket yet.", { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
    await settle(page, 600);
    await shoot(page, `${label}-chat-empty`);
  } finally {
    chatControl(null);
  }
}

// The page behind the chat (issue #156): opened over LUM-1 the composer offers it as a chip (one tap to
// take it off, not put back on its own), the message goes out with Multica's mention, a chat is made
// only when its first message is sent (and focuses the box on both sizes), "Make this a ticket" uses
// the chat's title and shows it from its start, and Archive offers Undo.
async function chatContextChecks(page, label, compact) {
  const lum1 = fakeState().issues.find((issue) => issue.identifier === "LUM-1");
  const mention = `[LUM-1](mention://issue/${lum1.id})`;
  const box = page.getByRole("textbox", { name: "Message", exact: true }).filter({ visible: true }).first();
  const send = page.getByRole("button", { name: "Send message", exact: true }).filter({ visible: true }).first();
  const chip = page.getByLabel(/^LUM-1 will go with your message/).filter({ visible: true }).first();
  const removeChip = page.getByRole("button", { name: "Remove LUM-1 from this message", exact: true }).filter({ visible: true }).first();
  const addChip = page.getByRole("button", { name: "Add LUM-1 to this message", exact: true }).filter({ visible: true }).first();
  const sessions = () => fakeState().chatSessions.length;
  if (compact) {
    // The sheet may still be over the board: close it, then open the ticket from the Issues list.
    const close = page.getByRole("button", { name: "Close chat", exact: true }).filter({ visible: true }).first();
    if (await close.isVisible().catch(() => false)) await close.click();
    // Make this a ticket opened a ticket: back to the navigation, then Issues.
    await navTo(page, compact, /^Issues/);
    await boardReady(page);
  } else await enterBoard(page, compact);
  await openTicket(page, TICKET, "Understood, timeouts only");
  chatControl({ replyMs: 1500 });
  const chatButton = chatButtonOf(page, compact);
  if (!(await box.isVisible().catch(() => false))) await chatButton.click();
  // Not on a conversation (a phone's sheet opens on the list): open the first chat.
  if (!(await box.isVisible().catch(() => false))) {
    await page.getByRole("button", { name: /^Chat .* with / }).first().click();
  }
  await box.waitFor({ timeout: 15_000 });
  await chip.waitFor({ timeout: 10_000 });
  const chipText = await page.getByText(/^LUM-1 · /).filter({ visible: true }).first().textContent();
  if (!chipText.includes(lum1.title.slice(0, 10))) throw new Error(`chip ${chipText}`);
  await settle(page, 400);
  await shoot(page, `${label}-chat-context`);
  // Remove: it stays off, offered back as Add LUM-1.
  await removeChip.click();
  await addChip.waitFor({ timeout: 5_000 });
  const plain = `Context check: no page (${label})`;
  await box.fill(plain);
  await send.click();
  await waitForChat(plain, (messages) => messages.some((line) => line === `user: ${plain}`), "a message without the page");
  await addChip.waitFor({ timeout: 5_000 });
  await addChip.click();
  await chip.waitFor({ timeout: 5_000 });
  const withPage = `Context check: with the page (${label})`;
  await box.fill(withPage);
  await send.click();
  await waitForChat(withPage, (messages) => messages.some((line) => line === `user: ${mention}\n\n${withPage}`), "a message with the mention");
  // It went with that message only: off for the next.
  await addChip.waitFor({ timeout: 5_000 });
  // Edit on a failed message that went with the page (issue #157): the text comes back without the
  // mention, focused, the page as the chip again, and it goes out with the mention once more.
  chatControl({ fail: "before", times: 1, replyMs: 1500 });
  await addChip.click();
  await chip.waitFor({ timeout: 5_000 });
  const again = `Context check: Edit keeps the page (${label})`;
  await box.fill(again);
  await send.click();
  await page.getByRole("button", { name: "Edit unsent message" }).filter({ visible: true }).first().click({ timeout: 15_000 });
  await expectEditFocused(box, again, "a message with the page");
  await chip.waitFor({ timeout: 5_000 });
  if (compact) await send.click();
  else await page.keyboard.press("Enter");
  await waitForChat(again, (messages) => messages.some((line) => line === `user: ${mention}\n\n${again}`), "the edited message with the mention");
  await addChip.waitFor({ timeout: 5_000 });
  console.log(`${label}: Edit on a message sent with the page gave back the text and the chip, and it went with the mention again`);
  const rendered = await page.getByRole("button", { name: /LUM-1/ }).filter({ visible: true }).count();
  console.log(`${label}: the page chip rode with one message as ${mention.slice(0, 16)}… and stayed off after removal and use (${rendered} LUM-1 controls shown)`);
  await shoot(page, `${label}-chat-context-sent`);

  // New chat creates nothing until a message is sent; the box is focused on both sizes.
  const before = sessions();
  await page.getByRole("button", { name: "New chat", exact: true }).filter({ visible: true }).last().click();
  await showChatAgent(page, /^Chat with Builder/);
  await settle(page, 300);
  await shoot(page, `${label}-chat-new-about`);
  await page.getByRole("button", { name: /^Chat with Builder/ }).first().click();
  await box.waitFor({ timeout: 15_000 });
  await page.waitForTimeout(800);
  const focused = await page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? "");
  if (focused !== "Message") throw new Error(`after New chat the focus is on "${focused}"`);
  await chip.waitFor({ timeout: 5_000 });
  await page.waitForTimeout(1500);
  if (sessions() !== before) throw new Error("picking an agent created a chat");
  await shoot(page, `${label}-chat-draft`);
  await page.getByRole("button", { name: "All chats", exact: true }).filter({ visible: true }).first().click();
  await page.getByRole("button", { name: "New chat", exact: true }).filter({ visible: true }).first().waitFor({ timeout: 15_000 });
  await page.waitForTimeout(1000);
  if (sessions() !== before) throw new Error("leaving an empty New chat left a chat behind");
  console.log(`${label}: New chat made nothing until a message went out; the box was focused`);
  // Send the first message from a new chat: it is made then, named from the text, with the mention.
  await page.getByRole("button", { name: "New chat about LUM-1", exact: true }).filter({ visible: true }).first().click();
  await showChatAgent(page, /^Chat with Builder/);
  await page.getByRole("button", { name: /^Chat with Builder/ }).first().click();
  await box.waitFor({ timeout: 15_000 });
  const fresh = `Fresh chat about the retries (${label})`;
  await box.fill(fresh);
  await send.click();
  await waitForChat(fresh, (messages) => messages.some((line) => line === `user: ${mention}\n\n${fresh}`), "the first message");
  if (sessions() !== before + 1) throw new Error(`${sessions() - before} chats made`);
  const made = fakeState().chatSessions.find((session) => session.id === fakeState().chatMessages.find((message) => message.content.includes(fresh)).chat_session_id);
  if (made.title !== "Fresh chat about the retrie…" && !made.title.startsWith("Fresh chat about")) throw new Error(`the chat is called ${JSON.stringify(made.title)}`);
  console.log(`${label}: the first message made the chat (${JSON.stringify(made.title)}), mention first`);
  await page.getByText(/^On "/).filter({ visible: true }).first().waitFor({ timeout: 20_000 });

  // Make this a ticket: the chat's title, shown from its start.
  await page.getByRole("button", { name: "More actions", exact: true }).filter({ visible: true }).last().click();
  await page.getByRole("button", { name: "Make this a ticket", exact: true }).filter({ visible: true }).first().click();
  const title = page.getByRole("textbox", { name: "Title", exact: true }).filter({ visible: true }).first();
  await title.waitFor({ timeout: 10_000 });
  await page.waitForTimeout(400);
  const value = await title.inputValue();
  if (!value.startsWith("Fresh chat about")) throw new Error(`ticket title ${value}`);
  const at = await title.evaluate((node) => node.selectionStart);
  if (at !== 0) throw new Error(`the title field starts at ${at}, not 0`);
  await page.getByRole("button", { name: /^Cancel|^Close/ }).filter({ visible: true }).first().click().catch(() => page.keyboard.press("Escape"));
  await page.waitForTimeout(400);

  // Archive: Undo on the list.
  await page.getByRole("button", { name: "More actions", exact: true }).filter({ visible: true }).last().click();
  await page.getByRole("button", { name: "Archive chat", exact: true }).filter({ visible: true }).first().click();
  // The ticket below the phone sheet also renders the shared toast.
  const undo = (compact ? page.getByTestId("chat-sheet") : page).getByRole("button", { name: "Undo", exact: true }).filter({ visible: true }).first();
  await undo.waitFor({ timeout: 10_000 });
  await settle(page, 300);
  await shoot(page, `${label}-chat-archived-undo`);
  await undo.click();
  const deadline = Date.now() + 10_000;
  while (fakeState().chatSessions.find((session) => session.id === made.id).status === "archived") {
    if (Date.now() > deadline) throw new Error("Undo didn't restore the chat");
    await page.waitForTimeout(250);
  }
  await page.getByRole("button", { name: /^Chat Fresh chat about/ }).first().waitFor({ timeout: 15_000 });
  console.log(`${label}: Make this a ticket used the chat's title from its start; Archive chat offered Undo, which brought the chat back`);
  chatControl(null);
}

// Chat everywhere (issue #105, --only chat-everywhere, a fresh daemon per size): on every Multica
// screen the Chat button is there, in the same place (bounding boxes compared), and opens the chat;
// the wide panel stays open on the same chat from the board to a ticket to the inbox; on a phone the
// floating button stays clear of the Send button, the Latest pill and the Undo row, and the sheet,
// opened mid-thread on a ticket with a half-typed comment, sends a message and closes back to the same
// scroll offset (within 2 px) with the comment intact; a chat's draft survives closing it; Esc closes
// the sheet; the rail's Chat button, the Command Center and Mod+J open it from outside Multica.
function chatButtonOf(page, compact) {
  return compact
    ? page.getByRole("button", { name: "Chat", exact: true }).filter({ visible: true }).first()
    : // Wide: the one at the right end of the screen's top row (issue #111), after Paseo's own sidebar in the page.
      page.getByRole("button", { name: "Chat", exact: true }).filter({ visible: true }).last();
}

const rounded = (box) => ({ x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.width), height: Math.round(box.height) });
const overlaps = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

async function chatButtonBox(page, compact, where) {
  const button = chatButtonOf(page, compact);
  await button.waitFor({ timeout: 30_000 });
  await page.waitForTimeout(400);
  const box = rounded(await button.boundingBox());
  if (!compact) {
    // Issue #111: one Chat button, 28 high, in the screen's top row (Paseo's header ends at 36), not
    // in a strip of its own (an ancestor under 100 wide and over 300 high).
    const shape = await button.evaluate((node) => {
      for (let el = node.parentElement; el && el !== document.body; el = el.parentElement) {
        const r = el.getBoundingClientRect();
        if (r.width < 100 && r.height > 300) return `a ${Math.round(r.width)} x ${Math.round(r.height)} column`;
      }
      return null;
    });
    const count = await page.evaluate(() => [...document.querySelectorAll('[role=button][aria-label="Chat"]')].filter((b) => b.getBoundingClientRect().width > 0 && b.getBoundingClientRect().x > innerWidth / 2).length);
    if (shape || count !== 1 || box.height !== 28 || box.y < 36 || box.y + box.height > 84) throw new Error(`${where}: the Chat button is not in the top row (${shape ?? ""} ${count} buttons, ${JSON.stringify(box)})`);
  }
  return box;
}

function sameBox(box, reference, where, keys = ["x", "y", "width", "height"]) {
  for (const key of keys) if (Math.abs(box[key] - reference[key]) > 1) throw new Error(`${where}: the Chat button moved (${key} ${box[key]} vs ${reference[key]})`);
}

async function panelShown(page) {
  return page.getByRole("button", { name: "Close chat", exact: true }).filter({ visible: true }).first();
}

async function openChatHere(page, compact, label, where, shot = true) {
  await chatButtonOf(page, compact).click();
  await (await panelShown(page)).waitFor({ timeout: 15_000 });
  await settle(page, 500);
  if (shot) await shoot(page, `${label}-everywhere-${where}`);
}

async function closeChatHere(page) {
  const close = await panelShown(page);
  await close.click();
  await close.waitFor({ state: "hidden", timeout: 10_000 });
  await settle(page, 300);
}

// Checks the button on the screen in view against the first screen's, opens the chat there, shoots
// it and closes it again.
async function everywhereStep(page, compact, label, where, reference, results, options = {}) {
  const box = await chatButtonBox(page, compact, where);
  if (reference) sameBox(box, reference, where, options.keys);
  // A phone's shot shows the screen with its floating button; a wide one the panel open beside it.
  if (compact && (options.shot ?? true)) await shoot(page, `${label}-everywhere-${where}`);
  await openChatHere(page, compact, label, where, !compact && (options.shot ?? true));
  results.push({ screen: where, button: box, opens: true });
  await closeChatHere(page);
  return box;
}

async function scrollTopOf(page, text) {
  return page.getByText(text, { exact: false }).filter({ visible: true }).first().evaluate((node) => {
    for (let el = node; el; el = el.parentElement) {
      const style = getComputedStyle(el);
      if (/(auto|scroll)/.test(style.overflowY) && el.scrollHeight > el.clientHeight) return el.scrollTop;
    }
    return null;
  });
}

async function boxOf(locator) {
  const box = await locator.boundingBox();
  return box ? rounded(box) : null;
}

async function shootChatEverywhere(page, label, compact) {
  const results = [];
  const fab = () => chatButtonOf(page, compact);
  const chatRow = (name) => page.getByRole("button", { name: new RegExp(`^Chat ${name} with `) }).filter({ visible: true }).first();
  const message = page.getByRole("textbox", { name: "Message", exact: true }).filter({ visible: true }).first();
  const comment = page.getByRole("textbox", { name: "Comment", exact: true }).filter({ visible: true }).first();

  if (!compact) {
    // The board: the button at the end of its top row opens the panel; pick a chat and leave a draft
    // in it. With the panel open the button sits at the end of the same row, left of the panel.
    const reference = await chatButtonBox(page, compact, "board");
    await openChatHere(page, compact, label, "board", false);
    const openReference = await chatButtonBox(page, compact, "board, panel open");
    await chatRow("Why the retry test flakes on Mondays").click();
    await message.waitFor({ timeout: 15_000 });
    const draft = `Half a thought for Builder (${label})`;
    await message.fill(draft);
    await settle(page, 400);
    await shoot(page, `${label}-everywhere-board`);
    results.push({ screen: "board", button: reference, opens: true });

    // Board → ticket (in place) → inbox: the panel stays open on the same chat, with the draft.
    const sameChat = async (where) => {
      await page.getByText("Why the retry test flakes on Mondays", { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 15_000 });
      if ((await message.inputValue()) !== draft) throw new Error(`${where}: the chat's draft is gone`);
      sameBox(await chatButtonBox(page, compact, where), openReference, where);
      results.push({ screen: where, button: await chatButtonBox(page, compact, where), opens: true, panelKept: true });
    };
    await openTicket(page, TICKET, "Understood, timeouts only");
    await sameChat("ticket");
    await shoot(page, `${label}-everywhere-ticket`);
    await navTo(page, compact, /^Inbox, \d+ unread$/);
    await page.getByRole("button", { name: /, (un)?read$/ }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
    await sameChat("inbox");
    await shoot(page, `${label}-everywhere-inbox`);
    await page.getByRole("button", { name: /, (un)?read$/ }).filter({ visible: true }).first().click();
    await page.getByRole("button", { name: "Archive this ticket", exact: true }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
    await sameChat("inbox ticket");
    console.log(`${label}: the panel stayed open on the same chat, draft and all, from the board to a ticket to the inbox`);
    await message.fill("");

    // Expanded over the screen: the screen (and its top row with the Chat button) is hidden; the
    // panel's own Collapse and Close take over.
    await page.getByRole("button", { name: "Expand chat", exact: true }).click();
    await page.getByRole("button", { name: "Collapse chat to the side", exact: true }).waitFor({ timeout: 10_000 });
    await settle(page, 400);
    const stray = await page.evaluate(() => [...document.querySelectorAll('[role=button][aria-label="Chat"]')].filter((b) => b.getBoundingClientRect().width > 0 && b.getBoundingClientRect().x > innerWidth / 2).length);
    if (stray) throw new Error("expanded chat: a Chat button still shows over it");
    await shoot(page, `${label}-everywhere-expanded`);
    results.push({ screen: "chat (expanded)", button: null, opens: true });
    await page.getByRole("button", { name: "Collapse chat to the side", exact: true }).click();
    await closeChatHere(page);

    // The other sections, one after another: same place, and it opens there. The message box has the
    // cursor when the panel opens on a chat.
    for (const [where, name, ready] of [
      ["working", /^Working, /, () => page.getByText("LUM-1", { exact: false }).filter({ visible: true }).first()],
      ["agents", "Agents", () => page.getByText("Builder", { exact: true }).filter({ visible: true }).first()],
      ["search", "Open Search", () => page.getByRole("textbox", { name: "Search Multica", exact: true }).filter({ visible: true }).first()],
      ["pr-list", /^Pull requests/, () => page.getByText("Needs my review", { exact: true }).filter({ visible: true }).first()],
    ]) {
      await navTo(page, compact, name);
      await ready().waitFor({ timeout: 30_000 });
      await everywhereStep(page, compact, label, where, reference, results, { shot: where === "pr-list" });
    }
    // The Paseo section is part of the rail on wide layouts: shown beside the board.
    await page.getByRole("button", { name: /^(Show|Hide) Paseo workspaces$/ }).filter({ visible: true }).first().waitFor({ timeout: 15_000 });
    // A pull request is a screen of its own: the panel opens beside it on the chat shown last.
    await page.getByRole("button", { name: /^Open pull request lumen-demo\/checkout-web number 101: / }).first().click();
    await page.getByText("Retry card payments once on a gateway timeout").filter({ visible: true }).first().waitFor({ timeout: 30_000 });
    const prBox = await chatButtonBox(page, compact, "pr");
    sameBox(prBox, reference, "pull request");
    await chatButtonOf(page, compact).click();
    await page.getByText("Why the retry test flakes on Mondays", { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 15_000 });
    await page.waitForTimeout(500);
    const focused = await page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? null);
    if (focused !== "Message") throw new Error(`opening the panel left the focus on ${focused}`);
    await settle(page, 400);
    await shoot(page, `${label}-everywhere-pr`);
    results.push({ screen: "pull request", button: prBox, opens: true, focus: focused });
    await closeChatHere(page);
  } else {
    // The phone starts on the board (Issues).
    const reference = await everywhereStep(page, compact, label, "board", null, results);
    const back = async () => {
      await page.goBack();
      await settle(page, 600);
    };
    // The navigation (with its Paseo section) is a screen of its own.
    await back();
    await page.getByRole("button", { name: /^(Show|Hide) Paseo workspaces$/ }).filter({ visible: true }).first().waitFor({ timeout: 15_000 });
    // The home has the Chat button beside New issue (issue #120) and no floating one: one "Chat" button.
    const homeChat = await page.getByRole("button", { name: "Chat", exact: true }).filter({ visible: true }).count();
    if (homeChat !== 1) throw new Error(`the phone home shows ${homeChat} Chat buttons, expected the one beside New issue`);
    await everywhereStep(page, compact, label, "navigation", null, results);
    for (const [where, name, ready] of [
      ["working", /^Working, /, () => page.getByText("LUM-1", { exact: false }).filter({ visible: true }).first()],
      ["agents", "Agents", () => page.getByText("Builder", { exact: true }).filter({ visible: true }).first()],
      ["search", "Open Search", () => page.getByRole("textbox", { name: "Search Multica", exact: true }).filter({ visible: true }).first()],
      ["inbox", /^Inbox, \d+ unread$/, () => page.getByRole("button", { name: /, (un)?read$/ }).filter({ visible: true }).first()],
      ["pr-list", /^Pull requests/, () => page.getByText("Needs my review", { exact: true }).filter({ visible: true }).first()],
    ]) {
      await navTo(page, compact, name);
      await ready().waitFor({ timeout: 30_000 });
      await everywhereStep(page, compact, label, where, reference, results, { shot: where !== "search" });
    }
    // A pull request: above its bottom bar (the line comment box, when one is open).
    await page.getByRole("button", { name: /^Open pull request lumen-demo\/checkout-web number 101: / }).first().click();
    await page.getByText("Retry card payments once on a gateway timeout").filter({ visible: true }).first().waitFor({ timeout: 30_000 });
    await everywhereStep(page, compact, label, "pr", reference, results, { keys: ["x", "width", "height"] });

    // The phone's own Chat screen has no button to itself.
    await navTo(page, compact, /^Chat, \d+ unread$/);
    await page.getByRole("button", { name: "New chat", exact: true }).filter({ visible: true }).first().waitFor({ timeout: 15_000 });
    if (await fab().isVisible().catch(() => false)) throw new Error("the Chat screen shows the floating button");
    results.push({ screen: "chat list (its own screen)", button: null, opens: "n/a: it is the chat" });

    // The inbox's ticket: archive it, and the Undo row and the comment box stay clear of the button.
    await navTo(page, compact, /^Inbox, \d+ unread$/);
    await page.getByRole("button", { name: /, (un)?read$/ }).filter({ visible: true }).first().click();
    const archive = page.getByRole("button", { name: "Archive this ticket", exact: true }).filter({ visible: true }).first();
    await archive.waitFor({ timeout: 30_000 });
    await settle(page, 800);
    await archive.click();
    const undo = page.getByRole("button", { name: "Undo", exact: true }).filter({ visible: true }).first();
    await undo.waitFor({ timeout: 10_000 });
    await settle(page, 400);
    const undoRow = await boxOf(page.getByLabel(/^Archived /).filter({ visible: true }).first());
    const inboxFab = await chatButtonBox(page, compact, "inbox ticket");
    const inboxSend = await boxOf(page.getByRole("button", { name: "Send comment", exact: true }).filter({ visible: true }).first());
    for (const [what, box] of [["the Undo row", undoRow], ["Send", inboxSend]]) if (box && overlaps(inboxFab, box)) throw new Error(`inbox ticket: the floating button overlaps ${what}`);
    sameBox(inboxFab, reference, "inbox ticket", ["x", "width", "height"]);
    await shoot(page, `${label}-everywhere-inbox-undo`);
    results.push({ screen: "inbox ticket", button: inboxFab, undoRow, send: inboxSend, overlaps: false });
    await openChatHere(page, compact, label, "inbox-ticket", false);
    await closeChatHere(page);

    // A ticket mid-thread with a half-typed comment: open the chat, send a message, close.
    await navTo(page, compact, /^Issues/);
    await openTicket(page, TICKET, "Understood, timeouts only");
    const description = "Card declines caused by network blips";
    // Halfway down the ticket's scroll, with the wheel, as a person would.
    const span = await page.getByText(description, { exact: false }).filter({ visible: true }).first().evaluate((node) => {
      for (let el = node; el; el = el.parentElement) {
        const style = getComputedStyle(el);
        if (/(auto|scroll)/.test(style.overflowY) && el.scrollHeight > el.clientHeight) return { top: el.scrollTop, max: el.scrollHeight - el.clientHeight };
      }
      return null;
    });
    if (!span || span.max < 200) throw new Error(`the ticket is too short to scroll mid-thread: ${JSON.stringify(span)}`);
    await page.mouse.move(195, 400);
    await page.mouse.wheel(0, Math.round(span.max / 2) - span.top);
    await settle(page, 800);
    const half = `Half-typed comment, not sent yet (${label})`;
    await comment.fill(half);
    await comment.blur();
    await page.getByRole("button", { name: /^Jump to latest/ }).filter({ visible: true }).first().waitFor({ timeout: 10_000 });
    await settle(page, 600);
    const before = await scrollTopOf(page, description);
    const ticketFab = await chatButtonBox(page, compact, "ticket");
    const send = await boxOf(page.getByRole("button", { name: "Send comment", exact: true }).filter({ visible: true }).first());
    const latest = await boxOf(page.getByRole("button", { name: /^Jump to latest/ }).filter({ visible: true }).first());
    const composerBox = await boxOf(comment);
    for (const [what, box] of [["Send", send], ["the Latest pill", latest], ["the comment box", composerBox]]) if (box && overlaps(ticketFab, box)) throw new Error(`ticket: the floating button overlaps ${what}`);
    sameBox(ticketFab, reference, "ticket", ["x", "width", "height"]);
    if (ticketFab.width < 44 || ticketFab.height < 44) throw new Error(`the floating button is ${ticketFab.width}x${ticketFab.height}`);
    await shoot(page, `${label}-everywhere-ticket`);

    await openChatHere(page, compact, label, "ticket-sheet", false);
    const sheetDraft = `A chat draft that survives closing (${label})`;
    const opened = chatRow("Why the retry test flakes on Mondays");
    if (await opened.isVisible().catch(() => false)) await opened.click();
    await message.waitFor({ timeout: 15_000 });
    const text = `Chat everywhere check: please look at the flaky retry test (${label})`;
    await message.fill(text);
    await page.getByRole("button", { name: "Send message", exact: true }).filter({ visible: true }).first().click();
    await waitForChat(text, (messages) => messages.some((line) => line === `user: ${text}` || (/^user: \[LUM-\d+\]\(mention:\/\/issue\/[^)]+\)\n\n/.test(line) && line.endsWith(`\n\n${text}`))), "the message from the sheet arrives (with the ticket in view it carries its mention)");
    await message.fill(sheetDraft);
    await settle(page, 400);
    await shoot(page, `${label}-everywhere-sheet`);
    await closeChatHere(page);
    await settle(page, 600);
    const after = await scrollTopOf(page, description);
    const kept = await comment.inputValue();
    if (before === null || after === null || Math.abs(after - before) > 2) throw new Error(`the ticket's scroll moved: ${before} → ${after}`);
    if (kept !== half) throw new Error(`the comment draft changed: ${JSON.stringify(kept)}`);
    await page.getByText("LUM-1", { exact: false }).filter({ visible: true }).first().waitFor({ timeout: 5_000 });
    await shoot(page, `${label}-everywhere-ticket-back`);
    results.push({ screen: "ticket", button: ticketFab, send, latest, composer: composerBox, overlaps: false, scrollBefore: before, scrollAfter: after, commentDraftKept: kept === half });
    console.log(`${label}: the sheet sent a message; closing it left the ticket at ${after} px (was ${before}) with the comment draft intact`);
    // The chat's own draft is still there when the sheet opens again; Esc closes it.
    await chatButtonOf(page, compact).click();
    await message.waitFor({ timeout: 15_000 });
    if ((await message.inputValue()) !== sheetDraft) throw new Error("the chat's draft didn't survive closing the sheet");
    await message.fill("");
    await page.keyboard.press("Escape");
    const escaped = await (await panelShown(page)).waitFor({ state: "hidden", timeout: 5_000 }).then(() => true, () => false);
    console.log(`${label}: the chat's draft survived closing the sheet; Esc ${escaped ? "closed" : "did not close"} it`);
    if (!escaped) await closeChatHere(page);
    await comment.fill("");
  }

  // Settings → Plugins → multica: each tab starts with the Chat button; it opens Multica's chat.
  await page.goto(`${url}settings`);
  await page.getByText("Plugins", { exact: true }).first().click();
  await page.getByText("multica", { exact: true }).first().click();
  const settingsButton = page.getByRole("button", { name: "Chat", exact: true }).filter({ visible: true }).last();
  await page.getByTestId("multica-push-enabled").waitFor({ timeout: 30_000 });
  await settingsButton.waitFor({ timeout: 30_000 });
  const settingsBox = rounded(await settingsButton.boundingBox());
  await settle(page, 600);
  await shoot(page, `${label}-everywhere-settings`);
  await settingsButton.click();
  await (await panelShown(page)).waitFor({ timeout: 30_000 });
  results.push({ screen: "settings (each Multica tab)", button: settingsBox, opens: "the Multica screen, chat open" });
  await closeChatHere(page);

  // Outside Multica: Mod+J on Paseo's settings, Mod+J and the Command Center on a Paseo workspace
  // (`seed-paseo` first), and the Chat button beside New issue in the Multica navigation each open the Multica screen with the chat open.
  // Paseo 0.20 lists plugin rows in the Command Center only on a screen of a host (a workspace, an
  // agent, a plugin screen), so on its settings the row isn't offered: logged, not failed.
  const opened = async () => {
    const ok = await (await panelShown(page)).waitFor({ timeout: 15_000 }).then(() => true, () => false);
    if (ok) await closeChatHere(page);
    return ok;
  };
  const outside = {};
  await page.goto(`${url}settings`);
  await page.getByText("Plugins", { exact: true }).first().waitFor({ timeout: 30_000 });
  await settle(page, 800);
  await page.keyboard.press("Control+j");
  outside.modJOnSettings = await opened();
  await page.goto(`${url}settings`);
  await page.getByText("Plugins", { exact: true }).first().waitFor({ timeout: 30_000 });
  await settle(page, 800);
  await page.keyboard.press("Control+k");
  await page.keyboard.type("Chat with an agent");
  await page.waitForTimeout(800);
  outside.commandCenterOnSettings = await page.getByTestId("command-center-results").getByText("Chat with an agent", { exact: true }).isVisible().catch(() => false);
  await page.keyboard.press("Escape");
  // A Paseo workspace, opened from the navigation's Paseo section.
  let workspaceUrl = null;
  const toWorkspace = async () => {
    if (workspaceUrl) {
      await page.goto(workspaceUrl);
      await passOnboarding(page, compact);
      await settle(page, 1500);
      await blurTerminal();
      return;
    }
    await page.goto(url);
    await passOnboarding(page, compact);
    if (compact) {
      const menu = page.getByTestId("menu-button").filter({ visible: true }).first();
      if (await menu.isVisible().catch(() => false)) await menu.click();
    }
    // Paseo's own sidebar lists the seeded workspaces.
    await page.getByText("Release notes", { exact: true }).filter({ visible: true }).first().click();
    await page.waitForURL(/\/workspace\//, { timeout: 30_000 });
    workspaceUrl = page.url();
    await settle(page, 1500);
    await blurTerminal();
  };
  // The workspace's terminal takes the focus, and with it every key: move it off to the page.
  const blurTerminal = () => page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
  await toWorkspace();
  await page.keyboard.press("Control+j");
  outside.modJOnWorkspace = await opened();
  await toWorkspace();
  await page.keyboard.press("Control+k");
  await page.keyboard.type("Chat with an agent");
  const row = page.getByTestId("command-center-results").getByText("Chat with an agent", { exact: true });
  await row.waitFor({ timeout: 10_000 }).catch(() => {});
  await settle(page, 300);
  await page.keyboard.press("Enter");
  outside.commandCenterOnWorkspace = await opened();
  await page.goto(url);
  await passOnboarding(page, compact);
  // Paseo's sidebar has no Chat item (issue #120): the Chat button beside New issue in the Multica
  // navigation (the rail, or the phone's home) opens it, and Paseo's sidebar lists only Multica.
  await openMultica(page, compact);
  // An older build reopened the last ticket from the sidebar: step back to the board if so. A phone
  // reopens the section it showed last (the inbox here), where Back would leave Multica: open its
  // navigation instead, the home with New issue.
  const newIssueButton = page.getByRole("button", { name: "New issue", exact: true }).first();
  if (!(await newIssueButton.waitFor({ timeout: 8000 }).then(() => true, () => false))) {
    if (compact) await phoneNavigation(page);
    else {
      await page.getByRole("button", { name: "Back to board" }).first().waitFor({ timeout: 8000 }).catch(() => {});
      await closeTicket(page, compact);
    }
  }
  await page.getByRole("button", { name: "New issue", exact: true }).first().waitFor({ timeout: 30_000 });
  if (!compact) {
    const items = await page.locator('[data-testid^="plugin-sidebar-multica"]').count();
    if (items !== 1) throw new Error(`Paseo's sidebar shows ${items} Multica items, expected 1`);
  }
  const railChat = page.getByRole("button", { name: "Chat", exact: true }).filter({ visible: true }).first();
  const newIssue = await page.getByRole("button", { name: "New issue", exact: true }).filter({ visible: true }).first().boundingBox();
  const railBox = await railChat.boundingBox();
  outside.railBesideNewIssue = !!newIssue && !!railBox && Math.abs(newIssue.y - railBox.y) < 8 && railBox.x > newIssue.x + newIssue.width - 1;
  await railChat.click();
  outside.sidebar = await (await panelShown(page)).waitFor({ timeout: 15_000 }).then(() => true, () => false);
  if (outside.sidebar) {
    await settle(page, 500);
    await shoot(page, `${label}-everywhere-from-rail`);
  }
  console.log(JSON.stringify({ size: label, results, outside }, null, 1));
  if (!outside.modJOnSettings || !outside.modJOnWorkspace || !outside.commandCenterOnWorkspace || !outside.sidebar || !outside.railBesideNewIssue) throw new Error(`from outside Multica: ${JSON.stringify(outside)}`);
}

// Samples where `target` and a fixed reference (the Activity heading) are every 100 ms for `ms`:
// the bottom of the target against the top of the composer, and how many separate times the page
// moved (a run of samples in which the reference moved counts once).
function activityTop(page) {
  return page.getByText("Activity", { exact: true }).filter({ visible: true }).first().boundingBox().then((box) => (box ? Math.round(box.y) : null)).catch(() => null);
}

// `before`: where the reference was before Send, so a scroll before the first sample counts.
async function watchSend(page, target, composer, ms, before) {
  const samples = before === undefined ? [] : [{ bottom: null, ref: before, top: 0 }];
  for (const end = Date.now() + ms; Date.now() < end; ) {
    const box = await target().boundingBox().catch(() => null);
    const ref = await activityTop(page);
    const top = (await composer.boundingBox())?.y ?? 0;
    samples.push({ bottom: box ? Math.round(box.y + box.height) : null, ref, top: Math.round(top) });
    await page.waitForTimeout(100);
  }
  let jumps = 0;
  let moving = false;
  for (let i = 1; i < samples.length; i++) {
    const moved = samples[i].ref !== samples[i - 1].ref;
    if (moved && !moving) jumps++;
    moving = moved;
  }
  return { samples, jumps };
}

function report(label, what, { samples, jumps }, viewportHeight) {
  const shown = samples.filter((sample) => sample.bottom !== null);
  const first = shown.find(() => true);
  const last = shown.at(-1);
  const ok = (sample) => sample && sample.bottom < sample.top && sample.bottom > 0 && sample.bottom <= viewportHeight;
  console.log(`${label} ${what}: page moved ${jumps}x; comment bottom ${first?.bottom ?? "never shown"} -> ${last?.bottom ?? "-"}, composer top ${last?.top ?? "-"}; visible above the composer from first sample ${shown.length ? shown.findIndex(ok) : -1} of ${samples.length}, at the end ${ok(last)}`);
  return ok(last) && jumps <= 1;
}

async function shootSend(page, label, compact) {
  const viewportHeight = page.viewportSize().height;
  const box = page.getByRole("textbox", { name: "Comment", exact: true });
  await openTicket(page, TICKET, "Understood, timeouts only");
  let ok = true;
  try {
    // Scrolled to the top (tickets open there in this set); an 8 s send.
    commentControl({ delayMs: 8000 });
    const text = `Send check from the top (${label})`;
    await box.fill(text);
    const before = await activityTop(page);
    await page.getByRole("button", { name: "Send comment", exact: true }).click();
    const target = () => page.getByLabel(/^Your comment, /).filter({ hasText: text }).last().or(page.getByText(text, { exact: true }).last()).last();
    const pending = await watchSend(page, target, box, 3000, before);
    ok = report(label, "while sending", pending, viewportHeight) && ok;
    await shoot(page, `${label}-send-pending`);
    await waitForComments("LUM-1", [text], 20_000);
    commentControl(null);
    const after = await watchSend(page, () => page.getByText(text, { exact: true }).last(), box, 4000);
    ok = report(label, "after the send completed", after, viewportHeight) && after.jumps === 0 && ok;
    await shoot(page, `${label}-send-sent`);

    // A thread reply: LUM-3's review thread.
    await page.getByRole("button", { name: "Open sub-issue LUM-3" }).click();
    await page.getByText("Review notes", { exact: false }).first().waitFor({ timeout: 30_000 });
    await settle(page, 800);
    const open = page.getByRole("button", { name: /^Reply to / }).first();
    const replyBox = page.getByRole("textbox", { name: /^Reply to / }).first();
    if (await open.count()) {
      await open.scrollIntoViewIfNeeded();
      await open.click();
    } else await replyBox.scrollIntoViewIfNeeded();
    await replyBox.waitFor({ timeout: 5_000 });
    const reply = `Reply check (${label})`;
    commentControl({ delayMs: 8000 });
    await replyBox.fill(reply);
    const beforeReply = await activityTop(page);
    await page.getByRole("button", { name: "Send reply", exact: true }).first().click();
    const replied = await watchSend(page, () => page.getByText(reply, { exact: true }).last(), box, 3000, beforeReply);
    ok = report(label, "thread reply while sending", replied, viewportHeight) && ok;
    await shoot(page, `${label}-send-reply`);
    await waitForComments("LUM-3", [reply], 20_000);
  } finally {
    commentControl(null);
  }
  if (!ok) throw new Error(`${label}: a sent comment was not left in view above the composer, or the page moved more than once`);
}

// The send key (issue #121): with the default ("Follow Paseo": Enter sends) Enter sends in the ticket
// comment box, a thread reply, the chat panel and a PR comment box, exactly once each; Shift+Enter
// types a new line; with the mention suggestions open Enter picks and sends nothing. Then the
// setting is switched to Cmd/Ctrl+Enter, where Enter types a new line and Ctrl+Enter sends. Desktop
// only (a phone's Return key types a new line). Needs a fresh daemon.
async function waitUntil(check, what, ms = 20_000) {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`timed out: ${what}`);
    await new Promise((done) => setTimeout(done, 250));
  }
}

async function untilAsync(check, what, ms = 20_000) {
  const deadline = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`timed out: ${what}`);
    await new Promise((done) => setTimeout(done, 250));
  }
}

async function chooseSendKey(page, option, current) {
  await page.goto(`${url}settings`);
  await page.getByText("Plugins", { exact: true }).first().click();
  await page.getByText("multica", { exact: true }).first().click();
  await page.getByText("Keyboard", { exact: true }).first().click();
  const select = page.getByTestId("multica-send-key").first();
  await select.waitFor({ timeout: 30_000 });
  await select.scrollIntoViewIfNeeded();
  await select.getByText(current, { exact: true }).click();
  await page.getByRole("option", { name: option }).or(page.getByText(option, { exact: true })).last().click();
  await settle(page, 800);
}

// Back on the board after a reload: Multica opens on the Inbox (SWE-1661), so go to Issues, and if
// that reopens a ticket, step out of it.
async function enterBoard(page, compact) {
  await page.goto(url);
  await passOnboarding(page, compact);
  await openMultica(page, compact);
  await navTo(page, compact, /^Issues/);
  const back = page.getByRole("button", { name: "Back to board" }).filter({ visible: true }).first();
  const card = page.getByRole("button", { name: /^[A-Z]+-\d+: / }).filter({ visible: true }).first();
  for (let i = 0; i < 4; i++) {
    await back.or(card).waitFor({ timeout: 30_000 });
    if (await card.isVisible()) break;
    await back.click();
  }
  await boardReady(page);
  await settle(page);
}

async function shootEnter(page, label, compact) {
  if (compact) {
    console.log(`${label}: skipped (a phone's Return key types a new line and Send sends)`);
    return;
  }
  const failures = [];
  const check = (what, ok) => {
    console.log(`${label}: ${ok ? "ok  " : "FAIL"} ${what}`);
    if (!ok) failures.push(what);
  };
  // The placeholder names the key that sends.
  await shoot(page, `${label}-enter-board`);
  await openTicket(page, TICKET, "Understood, timeouts only");
  const box = page.getByRole("textbox", { name: "Comment", exact: true });
  await box.scrollIntoViewIfNeeded();
  check("placeholder says Enter to send", ((await box.getAttribute("placeholder")) ?? "").includes("Enter to send"));

  // Shift+Enter: a new line, nothing sent.
  await box.click();
  await box.pressSequentially("first line");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("second line");
  check("Shift+Enter makes a new line", (await box.inputValue()) === "first line\nsecond line");
  check("Shift+Enter sent nothing", !fakeComments("LUM-1").some((text) => text.includes("first line")));

  // Enter on a draft sends it, once, with the new line kept.
  const text = `Enter check: ticket comment (${label})`;
  await box.fill("");
  await box.pressSequentially(text);
  await page.keyboard.press("Enter");
  await waitForComments("LUM-1", [text], 20_000);
  check("Enter sent the ticket comment once, and emptied the box", (await box.inputValue()) === "");

  // Enter on an empty box sends nothing.
  const before = fakeComments("LUM-1").length;
  await page.keyboard.press("Enter");
  await settle(page, 1500);
  check("Enter on an empty box sent nothing", fakeComments("LUM-1").length === before);

  // The mention picker: Enter picks, and sends nothing.
  await box.click();
  await box.pressSequentially("hello @Bui");
  await page.getByRole("button", { name: /^Mention Builder/ }).first().waitFor({ timeout: 10_000 });
  await shoot(page, `${label}-enter-mention`);
  await page.keyboard.press("Enter");
  await settle(page, 800);
  // The box shows the mention as "@Builder"; its link goes out with the comment (issue #153).
  check("Enter with the mention picker open picked the agent", (await box.inputValue()) === "hello @Builder ");
  check("...and sent nothing", !fakeComments("LUM-1").some((value) => value.includes("hello")));
  await box.fill("");

  // Ctrl+Enter also sends, with Enter sending.
  const withCtrl = `Enter check: ctrl+enter (${label})`;
  await box.pressSequentially(withCtrl);
  await page.keyboard.press("Control+Enter");
  await waitForComments("LUM-1", [text, withCtrl], 20_000);
  check("Ctrl+Enter also sent, once", true);

  // A thread reply (LUM-3's review thread).
  await page.getByRole("button", { name: "Open sub-issue LUM-3" }).click();
  await page.getByText("Review notes", { exact: false }).first().waitFor({ timeout: 30_000 });
  await settle(page, 800);
  const open = page.getByRole("button", { name: /^Reply to / }).first();
  const replyBox = page.getByRole("textbox", { name: /^Reply to / }).first();
  if (await open.count()) {
    await open.scrollIntoViewIfNeeded();
    await open.click();
  } else await replyBox.scrollIntoViewIfNeeded();
  await replyBox.waitFor({ timeout: 5_000 });
  const reply = `Enter check: thread reply (${label})`;
  await replyBox.pressSequentially(reply);
  await page.keyboard.press("Enter");
  await waitForComments("LUM-3", [reply], 20_000);
  check("Enter sent the thread reply once", true);

  // The chat panel beside the ticket.
  const chatBox = page.getByRole("textbox", { name: "Message", exact: true }).filter({ visible: true }).first();
  await chatButtonOf(page, false).click();
  const newChat = page.getByRole("button", { name: "New chat", exact: true }).filter({ visible: true }).first();
  if (await newChat.isVisible().catch(() => false)) {
    await newChat.click();
    await showChatAgent(page, /^Chat with Builder/);
    await page.getByRole("button", { name: /^Chat with Builder/ }).first().click();
  }
  await chatBox.waitFor({ timeout: 15_000 });
  chatControl({ replyMs: 1500 });
  const chat = `Enter check: chat message (${label})`;
  await chatBox.pressSequentially(chat);
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("more");
  check("Shift+Enter in the chat box made a new line", (await chatBox.inputValue()).includes("\n"));
  await chatBox.fill(chat);
  await page.keyboard.press("Enter");
  await waitForChat(chat, sentOnce([chat]), "the chat message");
  check("Enter sent the chat message once", true);
  await shoot(page, `${label}-enter-chat`);
  await page.getByRole("button", { name: "Close chat", exact: true }).filter({ visible: true }).first().click();

  // A PR comment box.
  await enterBoard(page, compact);
  await openTicket(page, TICKET, "Understood, timeouts only");
  await page.getByRole("button", { name: "Open pull request lumen-demo/checkout-web number 101" }).click();
  const prBox = page.getByRole("textbox", { name: "Comment on the pull request" }).first();
  await prBox.waitFor({ timeout: 30_000 });
  await prBox.scrollIntoViewIfNeeded();
  const prText = `Enter check: PR comment (${label})`;
  await prBox.pressSequentially(prText);
  await shoot(page, `${label}-enter-pr`);
  await page.keyboard.press("Enter");
  await waitUntil(() => readFileSync(join(home, "fake-gh", "calls.log"), "utf8").includes(prText), "the PR comment reaches the fake gh");
  await settle(page, 1500);
  const posted = readFileSync(join(home, "fake-gh", "calls.log"), "utf8").split(prText).length - 1;
  check("Enter posted the PR comment", posted >= 1);
  console.log(`${label}: PR comment text appears ${posted} time(s) in the fake gh log (a ticket's agent is told too)`);

  // The setting: Cmd/Ctrl+Enter makes Enter type a new line.
  await chooseSendKey(page, "Cmd/Ctrl+Enter", "Follow Paseo (Enter sends)");
  await shoot(page, `${label}-enter-settings`);
  await enterBoard(page, compact);
  await page.getByRole("button", { name: TICKET }).first().click();
  const box2 = page.getByRole("textbox", { name: "Comment", exact: true }).filter({ visible: true }).first();
  await box2.waitFor({ timeout: 30_000 });
  await box2.scrollIntoViewIfNeeded();
  check("placeholder says Ctrl+Enter to send", ((await box2.getAttribute("placeholder")) ?? "").includes("Ctrl+Enter to send"));
  const old = `Enter check: old behaviour (${label})`;
  await box2.click();
  await box2.pressSequentially(old);
  await page.keyboard.press("Enter");
  await settle(page, 1500);
  check("Enter typed a new line and sent nothing", (await box2.inputValue()) === `${old}\n` && !fakeComments("LUM-1").includes(old));
  await box2.fill(old);
  await page.keyboard.press("Control+Enter");
  await waitForComments("LUM-1", [text, withCtrl, old], 20_000);
  check("Ctrl+Enter sent once", true);
  await chooseSendKey(page, "Follow Paseo (Enter sends)", "Cmd/Ctrl+Enter");
  if (failures.length) throw new Error(`${label}: ${failures.join("; ")}`);
}

// Scrolling up with a box open (issue #113): the page stays where the user put it. For a thread's
// reply box (in LUM-1's thread with Builder's run in flight), the main comment box and the chat
// composer (Docs Bot's reply is in flight in the fake), it types a draft, scrolls up by 600 px (wheel,
// or a touch drag on a phone) and samples the scroll position every 200 ms for 15 s while the run row
// ticks and a live refresh brings a new comment: a move of more than 2 px fails. Then, scrolled to the
// middle, a reply lands in the thread above the view: what is in view must stay put. Needs a fresh
// daemon per size.
function fakeMultica(args) {
  return execFileSync(join(repo, "scripts", "fake-multica", "multica"), args, { encoding: "utf8", env: { ...process.env, FAKE_MULTICA_STATE: join(home, "fake-multica", "state.json"), FAKE_MULTICA_LOG: join(home, "fake-multica", "calls.log"), FAKE_MULTICA_WORKDIRS: join(home, "multica-runs") } });
}

async function markScroller(page, locator, mark) {
  await locator.evaluate((node, name) => {
    for (const old of document.querySelectorAll(`[data-scroll-check="${name}"]`)) old.removeAttribute("data-scroll-check");
    for (let el = node; el; el = el.parentElement) {
      const style = getComputedStyle(el);
      if (/(auto|scroll)/.test(style.overflowY) && el.scrollHeight > el.clientHeight) return el.setAttribute("data-scroll-check", name);
    }
    throw new Error("no scroll view");
  }, mark);
  return page.locator(`[data-scroll-check="${mark}"]`);
}

const scrollTopNow = (scroller) => scroller.evaluate((el) => Math.round(el.scrollTop));

// Up by `distance`: the mouse wheel, or on a phone a slow touch drag held still before letting go,
// so no fling carries on after the input.
async function scrollUpBy(page, context, scroller, compact, distance = 600) {
  const box = await scroller.boundingBox();
  const x = Math.round(box.x + box.width / 2);
  if (compact) {
    const cdp = await context.newCDPSession(page);
    const y0 = Math.round(box.y + 40);
    const steps = Math.ceil(Math.min(distance, box.height - 80) / 20);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y: y0 }] });
    for (let i = 1; i <= steps; i++) {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y0 + i * 20 }] });
      await page.waitForTimeout(16);
    }
    await page.waitForTimeout(400);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await cdp.detach();
  } else {
    await page.mouse.move(x, Math.round(box.y + box.height / 2));
    for (let moved = 0; moved < distance; moved += 100) {
      await page.mouse.wheel(0, -100);
      await page.waitForTimeout(30);
    }
  }
  await page.waitForTimeout(600);
}

// 15 s of samples with no input; `during(ms)` runs once along the way (a live refresh's trigger).
async function watchStill(scroller, ms = 15_000, during) {
  const start = await scrollTopNow(scroller);
  const moves = [];
  const began = Date.now();
  let last = start;
  let fired = false;
  while (Date.now() - began < ms) {
    await new Promise((done) => setTimeout(done, 200));
    if (during && !fired && Date.now() - began > 3000) {
      fired = true;
      during();
    }
    const y = await scrollTopNow(scroller);
    if (Math.abs(y - last) > 2) moves.push({ at: Date.now() - began, from: last, to: y });
    last = y;
  }
  return { start, end: last, moves };
}

async function shootScroll(page, context, label, compact) {
  const failures = [];
  const results = [];
  const check = async (what, box, text, scroller, during) => {
    const before = await scrollTopNow(scroller);
    await scrollUpBy(page, context, scroller, compact);
    const after = await scrollTopNow(scroller);
    const watched = await watchStill(scroller, 15_000, during);
    const focused = await box.evaluate((el) => document.activeElement === el);
    const kept = await box.inputValue();
    const latest = await page.getByRole("button", { name: /^Jump to latest/ }).filter({ visible: true }).count();
    const result = { what, before, afterInput: after, ...watched, focused, kept: kept === text, latestPill: latest > 0 };
    results.push(result);
    console.log(`${label} ${what}: ${JSON.stringify(result)}`);
    if (watched.moves.length) failures.push(`${what}: the page moved without input ${JSON.stringify(watched.moves)}`);
    if (Math.abs(watched.end - watched.start) > 2) failures.push(`${what}: the page drifted ${watched.start} -> ${watched.end}`);
    if (!focused || kept !== text) failures.push(`${what}: the box lost its ${focused ? "text" : "focus"}`);
  };

  await openTicket(page, TICKET, "Understood, timeouts only");
  // On a phone the board stays mounted behind the ticket, and its card's hidden preview of the latest
  // comment matches this text first: take the thread's visible message.
  const page1 = page.getByText("Understood, timeouts only", { exact: false }).filter({ visible: true }).first();

  // A thread's reply box, in the thread whose run is in flight.
  await page.getByRole("button", { name: /^Reply to Sam/ }).first().click();
  const reply = page.getByRole("textbox", { name: /^Reply to Sam/ }).first();
  await reply.waitFor({ timeout: 10_000 });
  const draft = `Scroll check draft (${label})`;
  await reply.pressSequentially(draft, { delay: 15 });
  await settle(page, 500);
  let scroller = await markScroller(page, page1, "ticket");
  await check("thread reply, with a run in flight", reply, draft, scroller, () => fakeMultica(["issue", "comment", "add", "LUM-1", "--content", `Scroll check: a comment that arrives while you read (${label})`]));
  await shoot(page, `${label}-scroll-reply`);

  // The same box, empty and focused.
  await reply.fill("");
  await reply.focus();
  await page1.scrollIntoViewIfNeeded();
  await settle(page, 400);
  await check("thread reply, empty", reply, "", scroller);
  await reply.fill(draft);

  // The main comment box, from the end of the page.
  const comment = page.getByRole("textbox", { name: "Comment", exact: true });
  await comment.click();
  await comment.pressSequentially(draft, { delay: 15 });
  // The scroll view's node has React Native's scrollTo(y, x, animated): set the offset directly.
  await scroller.evaluate((el) => (el.scrollTop = el.scrollHeight));
  await settle(page, 600);
  await check("comment box", comment, draft, scroller);
  await comment.fill("");

  // Content above the view changes (a reply in the first thread): what is in view stays put. A few
  // more comments first, so the page is long enough to scroll that thread out of view.
  const filler = [1, 2, 3, 4].map((n) => `Scroll check filler ${n} (${label}): ${"a longer comment that takes a few lines on any screen, ".repeat(4)}`);
  for (const text of filler) fakeMultica(["issue", "comment", "add", "LUM-1", "--content", text]);
  await page.getByText(filler.at(-1), { exact: true }).first().waitFor({ state: "attached", timeout: 30_000 });
  const thread = page.getByText("Only timeouts please", { exact: false }).filter({ visible: true }).first();
  await thread.evaluate((el) => el.scrollIntoView({ block: "start" }));
  await scroller.evaluate((el) => (el.scrollTop -= 40));
  await settle(page, 600);
  const seen = async () => Math.round((await thread.boundingBox()).y);
  const at = await seen();
  const above = (await page.getByText("First pass is done", { exact: false }).filter({ visible: true }).first().boundingBox()).y + 40 < (await scroller.boundingBox()).y;
  if (!above) failures.push("content above the view: could not scroll the first thread out of view");
  const added = `Scroll check: a reply above the view (${label})`;
  fakeMultica(["issue", "comment", "add", "LUM-1", "--parent", "71000000-0000-4000-8000-000000000001", "--content", added]);
  await page.getByText(added, { exact: true }).first().waitFor({ state: "attached", timeout: 30_000 });
  await settle(page, 1500);
  const moved = (await seen()) - at;
  console.log(`${label} content above the view: what was in view moved ${moved} px`);
  results.push({ what: "content above the view", moved });
  if (Math.abs(moved) > 2) failures.push(`content above the view moved what was in view by ${moved} px`);

  // The chat composer: the panel beside the ticket (wide) or the sheet (phone), on Builder's long
  // chat, with a reply in flight for a minute.
  await chatButtonOf(page, compact).click();
  const row = page.getByRole("button", { name: /^Chat Why the retry test flakes on Mondays with Builder/ }).filter({ visible: true }).first();
  await row.waitFor({ timeout: 15_000 });
  await row.click();
  const message = page.getByRole("textbox", { name: "Message", exact: true }).filter({ visible: true }).first();
  await message.waitFor({ timeout: 15_000 });
  chatControl({ replyMs: 60_000 });
  try {
    await message.fill(`Scroll check: does it fail on the first of the month too? (${label})`);
    await page.getByRole("button", { name: "Send message", exact: true }).filter({ visible: true }).first().click();
    const turn = page.getByText(/Builder is replying/).filter({ visible: true }).first();
    await turn.waitFor({ timeout: 15_000 });
    await settle(page, 800);
    await message.click();
    await message.pressSequentially(draft, { delay: 15 });
    scroller = await markScroller(page, turn, "chat");
    await check(compact ? "chat composer (sheet), reply in flight" : "chat composer (panel), reply in flight", message, draft, scroller);
  } finally {
    chatControl(null);
  }
  await shoot(page, `${label}-scroll-chat`);
  await message.fill("");

  console.log(JSON.stringify({ size: label, results }));
  if (failures.length) throw new Error(`${label}: ${failures.join("; ")}`);
}

// Settings → Plugins → multica → Rapid review.
async function shootRapidSettings(page, label) {
  await page.goto(`${url}settings`);
  await page.getByText("Plugins", { exact: true }).first().click();
  await page.getByText("multica", { exact: true }).first().click();
  await page.getByText("Rapid review", { exact: true }).first().click();
  await page.getByTestId("multica-jump-to-next").first().waitFor({ timeout: 30_000 });
  await page.getByTestId("multica-jump-to-next").first().scrollIntoViewIfNeeded();
  await settle(page, 800);
  await shoot(page, `${label}-rapid-settings`);
}

async function shootAttachments(page, label, compact) {
  const serverId = readFileSync(join(home, "server-id"), "utf8").trim();
  const ticket = `${url}h/${serverId}/plugin/multica/surface/issue?param.issueId=e1000000-0000-4000-8000-000000000018&param.scope=all&param.identifier=LUM-18`;
  const control = settings => writeFileSync(join(home, "fake-multica", "attachment-control.json"), JSON.stringify(settings));
  const named = name => page.getByLabel(name, { exact: true }).filter({ visible: true }).first();
  const action = async target => {
    const box = await target.boundingBox();
    if (!box || (compact && Math.min(box.width, box.height) < 44)) throw new Error(`Small target ${target}: ${JSON.stringify(box)}`);
    await target.click();
  };
  async function loaded(name) {
    const target = named("Image: " + name + ".png");
    await target.waitFor({ timeout: 12000 });
    await target.scrollIntoViewIfNeeded();
    await page.waitForFunction(el => [...el.querySelectorAll("img")].some(img => img.naturalWidth > 0 && img.naturalHeight > 0), await target.elementHandle(), { timeout: 5000 });
    if (await page.getByLabel("Image: " + name + ".png", { exact: true }).count() !== 1) throw new Error("Duplicate " + name);
    return target;
  }
  async function steady(name, text) {
    const anchor = page.getByText(text, { exact: false }).filter({ visible: true }).first();
    await named("Loading " + name + ".png").waitFor({ timeout: 15000 });
    await page.waitForTimeout(750);
    await installMoveSampler(page);
    const start = (await anchor.boundingBox()).y;
    await named("Image: " + name + ".png").waitFor({ timeout: 10000 });
    await page.waitForTimeout(300);
    const delta = Math.max(Math.abs((await anchor.boundingBox()).y - start), ...(await readMoves(page)).map(entry => entry.max));
    console.log(name, "movement", delta);
    if (delta > 2) throw new Error(name + " moved " + delta);
  }
  try {
    control({ delayMs: 2800, fail: "recover" });
    await page.goto(ticket);
    await passOnboarding(page, compact);
    await steady("volumes", "Request volumes");
    const image = await loaded("volumes");
    await shoot(page, label + "-attachments");
    await action(image);
    await action(named("Actual size"));
    await action(named("Fit image"));
    await action(named("Close image"));
    await loaded("latency");
    await page.getByText("shot (/tmp/dashboard.png)", { exact: false }).first().waitFor();
    await named("File: large.png").waitFor();
    await named("File: recover.png").waitFor();
    control({});
    await action(named("File: recover.png").getByLabel("Retry"));
    await loaded("recover");
    await named("File: report.pdf").getByText("Can't preview this type").waitFor({ timeout: 12000 });
    await named("File: large.png").getByText("Too large to preview").waitFor();
    const browser = named("File: report.pdf").getByLabel("Open in browser");
    if (compact && (await browser.boundingBox()).height < 44) throw new Error("Short browser action");
    await page.context().route("https://app.multica.test/api/attachments/**", route => route.fulfill({ body: "signed-in browser" }));
    const popup = page.waitForEvent("popup");
    await browser.click();
    const opened = await popup;
    if (opened.url() !== "https://app.multica.test/api/attachments/report/download") throw new Error("Wrong browser URL");
    await opened.close();
    for (const name of ["after", "before", "overview"]) await loaded(name);
    control({ delayMs: 2800 });
    await openChatHere(page, compact, label, "attachments", false);
    await page.getByRole("button", { name: /^Chat Why the retry test flakes on Mondays/ }).first().click();
    await steady("daily", "Only ");
    await loaded("daily");
    await shoot(page, label + "-attachments-chat");
    await loaded("weekly");
    control({});
    for (const [scheme, multicaTheme] of [["dark", true], ["light", false], ["dark", false]]) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.evaluate(on => localStorage.setItem("@paseo:plugin-device-settings:multica/appearance", JSON.stringify({ version: 1, values: { multicaTheme: on } })), multicaTheme);
      await page.goto(ticket);
      await passOnboarding(page, compact);
      await loaded("volumes");
      await shoot(page, label + "-attachments-" + scheme + (multicaTheme ? "" : "-paseo"));
    }
    if (secondHome) {
      await addSecondHost(page, compact);
      await openInbox(page, compact);
      await page.getByRole("button", { name: /^Page the on-call.*, (un)?read$/ }).filter({ visible: true }).first().click();
      await loaded("routing");
      const downloaded = dir => readFileSync(join(dir, "fake-multica", "calls.log"), "utf8").includes("/attachments/routing/download");
      if (!downloaded(secondHome) || downloaded(home)) throw new Error("Wrong attachment host");
    }
  } catch (error) {
    console.error((await page.locator("body").innerText()).slice(-1600));
    await shoot(page, label + "-attachments-error");
    throw error;
  } finally {
    control({});
  }
}

// Links in text (issue #126, `--only links`, a fresh daemon per size; phone first): LUM-18's
// description and comments and the Builder chat name pull requests, tickets (by URL and by bare key)
// and a plain web page. Each chip opens the plugin's own screen (checked by its labels) with no new
// browser tab, and Back returns to the text at the same scroll offset; a key the host doesn't have
// says so; the plain link still opens the browser; with the setting off there are no chips and the
// links open the browser as before.
async function shootLinks(context, page, label, compact) {
  const serverId = readFileSync(join(home, "server-id"), "utf8").trim();
  const ticketUrl = `${url}h/${serverId}/plugin/multica/surface/issue?param.issueId=e1000000-0000-4000-8000-000000000018&param.scope=all&param.identifier=LUM-18`;
  const popups = [];
  context.on("page", (opened) => popups.push(opened));
  const failures = [];
  const results = [];
  const chip = (name, nth = 0) => page.getByRole("link", { name, exact: true }).filter({ visible: true }).nth(nth);
  const openGlossary = async () => {
    await page.goto(ticketUrl);
    await passOnboarding(page, compact);
    await page.getByText("The glossary is live.", { exact: false }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
    await settle(page, 1200);
  };
  // Taps a chip, checks what opened and that no tab did, goes back and checks the scroll offset.
  const tapChip = async (where, name, nth, opened, shotName) => {
    const target = chip(name, nth);
    await target.waitFor({ timeout: 30_000 });
    await target.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await settle(page, 600);
    const scroller = await markScroller(page, target, "links");
    const before = await scrollTopNow(scroller);
    const pagesBefore = context.pages().length;
    const popupsBefore = popups.length;
    if (shotName) await shoot(page, shotName);
    await target.click();
    await opened.waitFor({ timeout: 30_000 });
    await settle(page, 1000);
    const extraPages = context.pages().length - pagesBefore + (popups.length - popupsBefore);
    if (shotName) await shoot(page, `${shotName}-opened`);
    await page.goBack();
    await target.waitFor({ timeout: 30_000 });
    await settle(page, 1000);
    const after = await scrollTopNow(await markScroller(page, target, "links"));
    const row = { where, chip: name, nth, opened: true, newTabs: extraPages, scrollBefore: before, scrollAfter: after };
    results.push(row);
    if (extraPages !== 0) failures.push(`${where} ${name}: a browser tab opened`);
    if (Math.abs(after - before) > 2) failures.push(`${where} ${name}: back came to ${after}, not ${before}`);
  };
  const ticketScreen = (title) => page.getByText(title, { exact: true }).filter({ visible: true }).first();

  await openGlossary();
  await shoot(page, `${label}-links-ticket`);
  // The description: a PR, a ticket URL and a bare key; UTF-8, HTTP-2, ISO-8601 and `LUM-1` get no chip.
  const described = await page.getByLabel("Links in this text", { exact: true }).first().getByRole("link").allTextContents();
  console.log(`${label}: description chips ${JSON.stringify(described)}`);
  if (described.length !== 3) failures.push(`description: ${described.length} chips, expected 3 (#7, LUM-16, LUM-9)`);
  await tapChip("description", "Open pull request lumen-demo/status-page number 7 in Multica", 0, page.getByRole("link", { name: "Open on GitHub", exact: true }).filter({ visible: true }).first(), `${label}-links-description-pr`);
  await tapChip("description", "Open ticket LUM-9 in Multica", 0, ticketScreen("Add a latency chart to the status page"), null);
  await tapChip("description", "Open ticket LUM-16 in Multica", 0, ticketScreen("Write a getting started guide for new contributors"), null);
  // The comments: a PR's thread on its Files tab, a bare key, a ticket URL further down.
  await tapChip("comment", "Open pull request lumen-demo/checkout-web number 101 in Multica", 0, page.getByRole("link", { name: "Open on GitHub", exact: true }).filter({ visible: true }).first(), `${label}-links-comment-pr`);
  await tapChip("comment", "Open ticket LUM-3 in Multica", 0, ticketScreen("Split the checkout form into three steps"), `${label}-links-comment-key`);
  await tapChip("comment", "Open ticket LUM-2 in Multica", 1, ticketScreen("Show the order summary above the fold on small screens"), null);
  // A key the host doesn't have: a notice, nothing opens.
  const missing = chip("Open ticket LUM-99 in Multica");
  await missing.evaluate((el) => el.scrollIntoView({ block: "center" }));
  const pagesBefore = context.pages().length;
  await missing.click();
  await page.getByText("LUM-99: not found on this host", { exact: true }).first().waitFor({ timeout: 15_000 });
  await settle(page, 300);
  await shoot(page, `${label}-links-not-found`);
  if (context.pages().length !== pagesBefore) failures.push("LUM-99 opened a tab");
  // A plain web link still opens the browser.
  const external = page.waitForEvent("popup", { timeout: 15_000 });
  await page.getByText("https://example.com/style-guide", { exact: true }).filter({ visible: true }).first().click();
  const tab = await external.catch(() => null);
  console.log(`${label}: plain link opened ${tab ? "a browser tab" : "nothing"}`);
  if (!tab) failures.push("the plain link didn't open the browser");
  for (const opened of context.pages()) if (opened !== page) await opened.close();

  // A chat message: the Builder chat names #101 and LUM-1.
  await page.goto(url);
  await passOnboarding(page, compact);
  await openMultica(page, compact);
  await openChatSection(page, compact);
  await page.getByRole("button", { name: /^Chat Why the retry test flakes on Mondays with Builder/ }).filter({ visible: true }).first().click();
  await chip("Open ticket LUM-1 in Multica").waitFor({ timeout: 30_000 });
  await settle(page, 800);
  await tapChip("chat", "Open pull request lumen-demo/checkout-web number 101 in Multica", 0, page.getByRole("link", { name: "Open on GitHub", exact: true }).filter({ visible: true }).first(), `${label}-links-chat`);
  await tapChip("chat", "Open ticket LUM-1 in Multica", 0, ticketScreen("Retry failed card payments once before showing an error"), null);

  // Copy link (issue #127): the chat's and the tickets' "…" menus and a comment's link button copy
  // Multica's own addresses, confirmed in place; pasted into a comment here, each opens in the plugin.
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: new URL(url).origin });
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
  // The "…" menu holding the item: beside a ticket the chat panel has its own "More actions" too.
  const copyFromMenu = async (item, confirmation, shotName) => {
    const buttons = page.getByRole("button", { name: "More actions", exact: true }).filter({ visible: true });
    const entry = page.getByRole("button", { name: item, exact: true }).filter({ visible: true }).last();
    for (let i = 0, n = await buttons.count(); i < n; i++) {
      await buttons.nth(i).click();
      if (await entry.waitFor({ timeout: 2_000 }).then(() => true, () => false)) break;
      await buttons.nth(i).click();
    }
    await entry.click();
    await page.getByText(confirmation, { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 10_000 });
    if (shotName) await shoot(page, shotName);
    const text = await clipboard();
    await page.getByText(confirmation, { exact: true }).filter({ visible: true }).first().waitFor({ state: "hidden", timeout: 10_000 });
    return text;
  };
  const chatHeader = (title) => page.getByRole("heading", { name: title, exact: true }).filter({ visible: true }).first();
  // The Reviewer chat's link; then back to the Builder chat, so the panel remembers another one.
  // The section reopens the chat last read; its back arrow leads to the list.
  const openChat = async (row) => {
    await page.goto(url);
    await passOnboarding(page, compact);
    await openMultica(page, compact);
    await openChatSection(page, compact);
    const target = page.getByRole("button", { name: row }).filter({ visible: true }).first();
    const back = page.getByRole("button", { name: "All chats", exact: true }).filter({ visible: true }).first();
    await target.or(back).first().waitFor({ timeout: 30_000 });
    if (!(await target.isVisible())) await back.click();
    await target.click();
  };
  await openChat(/^Chat What to check in a payments PR with Reviewer/);
  await chatHeader("What to check in a payments PR").waitFor({ timeout: 30_000 });
  await settle(page, 600);
  const chatLink = await copyFromMenu("Copy link", "Link copied", `${label}-links-copy-chat`);
  if (!/^https:\/\/app\.multica\.test\/lumen\/chat\?session=[0-9a-f-]{36}$/.test(chatLink)) failures.push(`chat Copy link gave ${chatLink}`);
  await openChat(/^Chat Why the retry test flakes on Mondays with Builder/);
  await chatHeader("Why the retry test flakes on Mondays").waitFor({ timeout: 30_000 });
  // A ticket's link, key and Markdown (LUM-16).
  await page.goto(ticketUrl.replace("000000000018", "000000000016").replace("LUM-18", "LUM-16"));
  await passOnboarding(page, compact);
  await ticketScreen("Write a getting started guide for new contributors").waitFor({ timeout: 30_000 });
  await settle(page, 1000);
  const ticketLink = await copyFromMenu("Copy link", "Link copied", `${label}-links-copy-ticket`);
  const key = await copyFromMenu("Copy key LUM-16", "Key copied", null);
  const markdown = await copyFromMenu("Copy as Markdown", "Markdown copied", null);
  const copies = { ticketLink, key, markdown, chatLink };
  if (ticketLink !== "https://app.multica.test/lumen/issues/LUM-16") failures.push(`Copy link gave ${ticketLink}`);
  if (key !== "LUM-16") failures.push(`Copy key gave ${key}`);
  if (markdown !== "[LUM-16 Write a getting started guide for new contributors](https://app.multica.test/lumen/issues/LUM-16)") failures.push(`Copy as Markdown gave ${markdown}`);
  // The shortcut (wide layouts with a keyboard): Mod+Shift+, copies the link, confirmed in the same place.
  if (!compact) {
    await page.evaluate(() => navigator.clipboard.writeText(""));
    await page.getByText("Write a getting started guide for new contributors", { exact: true }).filter({ visible: true }).first().click();
    await page.keyboard.press("ControlOrMeta+Shift+Comma");
    await page.getByText("Link copied", { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 10_000 });
    copies.shortcut = await clipboard();
    if (copies.shortcut !== ticketLink) failures.push(`Mod+Shift+, copied ${copies.shortcut}`);
  }
  // A comment's link (Sam's on LUM-18).
  await openGlossary();
  const commentButton = page.getByRole("button", { name: "Copy link to Sam Okafor's comment", exact: true }).filter({ visible: true }).first();
  await commentButton.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await commentButton.click();
  await page.getByText("Link copied", { exact: false }).filter({ visible: true }).first().waitFor({ timeout: 10_000 });
  await shoot(page, `${label}-links-copy-comment`);
  copies.comment = await clipboard();
  if (!/^https:\/\/app\.multica\.test\/lumen\/issues\/LUM-18#comment-[0-9a-f-]{36}$/.test(copies.comment)) failures.push(`comment link ${copies.comment}`);
  console.log(`${label}: copied ${JSON.stringify(copies)}`);
  // Round trip: both links pasted into a comment open here.
  const box = page.getByRole("textbox", { name: "Comment", exact: true }).filter({ visible: true }).first();
  await box.fill(`Round trip: ${ticketLink} and ${chatLink}`);
  await page.getByRole("button", { name: "Send comment", exact: true }).filter({ visible: true }).first().click();
  await page.getByText("Round trip:", { exact: false }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
  await settle(page, 1500);
  const pastedChips = page.getByLabel("Links in this text", { exact: true }).filter({ has: page.getByRole("link", { name: /^Open chat / }) }).last();
  await pastedChips.waitFor({ timeout: 30_000 });
  const roundTrip = await pastedChips.getByRole("link").allTextContents();
  console.log(`${label}: pasted links became ${JSON.stringify(roundTrip)}`);
  await tapChip("pasted ticket link", "Open ticket LUM-16 in Multica", 1, ticketScreen("Write a getting started guide for new contributors"), `${label}-links-round-trip`);
  // Beside a ticket the panel may already show the Reviewer chat: switch it to Builder first.
  const panelBack = page.getByRole("button", { name: "All chats", exact: true }).filter({ visible: true });
  if (!compact && (await panelBack.count())) {
    await panelBack.first().click();
    await page.getByRole("button", { name: /^Chat Why the retry test flakes on Mondays with Builder/ }).filter({ visible: true }).first().click();
    await chatHeader("Why the retry test flakes on Mondays").waitFor({ timeout: 15_000 });
  }
  if (await chatHeader("What to check in a payments PR").isVisible()) failures.push("the Reviewer chat was open before its link was tapped");
  const chatChip = pastedChips.getByRole("link", { name: /^Open chat / }).first();
  await chatChip.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await chatChip.click();
  await chatHeader("What to check in a payments PR").waitFor({ timeout: 15_000 });
  await settle(page, 800);
  await shoot(page, `${label}-links-round-trip-chat`);
  if (context.pages().length !== 1) failures.push("the chat link opened a tab");

  // The setting, then off: no chips, and the PR link in the description opens the browser again.
  await page.goto(`${url}settings`);
  await page.getByText("Plugins", { exact: true }).first().click();
  await page.getByText("multica", { exact: true }).first().click();
  await page.getByText("Navigation", { exact: true }).first().click();
  const toggle = page.getByTestId("multica-open-links-in-plugin").first();
  await toggle.waitFor({ timeout: 30_000 });
  await toggle.scrollIntoViewIfNeeded();
  await settle(page, 800);
  await shoot(page, `${label}-links-setting`);
  await toggle.getByRole("switch").first().click();
  await settle(page, 800);
  await openGlossary();
  const chips = await page.getByLabel("Links in this text", { exact: true }).count();
  if (chips !== 0) failures.push(`setting off: ${chips} chip rows`);
  const browser = page.waitForEvent("popup", { timeout: 15_000 });
  await page.getByText("https://github.com/lumen-demo/status-page/pull/7", { exact: true }).filter({ visible: true }).first().click();
  const githubTab = await browser.catch(() => null);
  if (!githubTab) failures.push("setting off: the PR link didn't open the browser");
  for (const opened of context.pages()) if (opened !== page) await opened.close();
  await shoot(page, `${label}-links-off`);
  console.log(JSON.stringify({ label, results, settingOff: { chipRows: chips, prLinkOpenedBrowser: Boolean(githubTab) } }));
  if (failures.length) throw new Error(`${label} links:\n${failures.join("\n")}`);
  console.log(`${label}: every chip opened in the plugin with no tab, Back kept the scroll offset`);
}

// Keyboard shortcuts (Paseo apps after 0.19.2: run the dev daemon with PASEO_DEV_BIN). Wide: the
// sheet on ?, key hints on an inbox ticket, the plugin's Keyboard settings and Paseo's Shortcuts list
// with the plugin's actions. Phone: the same inbox ticket, which has no key hints.
async function shootKeys(page, label, compact) {
  await navTo(page, compact, /^Inbox, \d+ unread$/);
  await page.getByRole("button", { name: /^Retry failed card payments.*, (un)?read$/ }).first().click();
  await page.getByText("Card declines caused by network blips", { exact: false }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
  await settle(page, 1200);
  await shoot(page, `${label}-keys-inbox-ticket`);
  if (compact) return;
  await page.keyboard.press("Shift+?");
  await page.getByText("Multica shortcuts", { exact: true }).waitFor({ timeout: 10_000 });
  await page.mouse.move(10, 890);
  await settle(page, 600);
  await shoot(page, `${label}-keys-sheet`);
  await page.keyboard.press("Escape");
  await settle(page, 400);
  await shootPickerKeys(page, label);
  await page.goto(`${url}settings`);
  await page.getByText("Plugins", { exact: true }).first().click();
  await page.getByText("multica", { exact: true }).first().click();
  await page.getByText("Keyboard", { exact: true }).first().click();
  await page.getByTestId("multica-send-key").first().waitFor({ timeout: 30_000 });
  await settle(page, 800);
  await shoot(page, `${label}-keys-settings`);
  await page.goto(`${url}settings`);
  await page.getByText("Shortcuts", { exact: true }).first().click();
  const row = page.getByText("Show Multica shortcuts", { exact: true }).first();
  await row.waitFor({ timeout: 30_000 });
  await page.getByText("New issue", { exact: true }).last().evaluate((el) => el.scrollIntoView({ block: "center" }));
  await settle(page, 800);
  await shoot(page, `${label}-keys-paseo-shortcuts`);
}

// S, A and P (issue #153): each opens its choices with focus on the current value; arrows move,
// Enter picks (checked in the fake's calls.log), Esc closes and gives focus back to the row's button.
async function shootPickerKeys(page, label) {
  const focusedLabel = () => page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.tagName ?? "");
  const expectFocus = async (expected, what) => {
    const deadline = Date.now() + 3000;
    let seen = "";
    while (Date.now() < deadline) {
      seen = await focusedLabel();
      if (expected instanceof RegExp ? expected.test(seen) : seen === expected) return;
      await page.waitForTimeout(100);
    }
    throw new Error(`${what}: focus is on "${seen}", wanted ${expected}`);
  };
  await navTo(page, false, /^Issues/);
  await boardReady(page);
  await openTicket(page, /^LUM-2: /, "Move the summary card up");
  const body = async () => {
    await page.getByText("Move the summary card up", { exact: false }).filter({ visible: true }).first().click();
    await page.waitForTimeout(200);
  };
  // S: the status chips, focus on Todo (LUM-2's status).
  await body();
  await page.keyboard.press("s");
  await expectFocus("Set status Todo", "S");
  await page.keyboard.press("ArrowRight");
  await expectFocus("Set status In Progress", "S then →");
  await settle(page, 300);
  await shoot(page, `${label}-keys-status`);
  await page.keyboard.press("Escape");
  await expectFocus("Change status", "Esc after S");
  if (await page.getByRole("button", { name: "Set status Done" }).isVisible().catch(() => false)) throw new Error("Esc left the status choices open");
  // A: the agent chips (LUM-2 is assigned to a member, so the first agent), Esc back to the row.
  await body();
  await page.keyboard.press("a");
  await expectFocus(/^(Builder|Docs Bot|Reviewer|Sam's Helper)$/, "A");
  await page.keyboard.press("Escape");
  await expectFocus("Change assignee", "Esc after A");
  // P: the priority chips on Medium; → and Enter set High, which reaches the fake.
  await body();
  await page.keyboard.press("p");
  await expectFocus("Medium", "P");
  await page.keyboard.press("ArrowLeft");
  await expectFocus("High", "P then ←");
  await page.keyboard.press("Enter");
  await waitUntil(() => /issue update LUM-2 --no-start --priority=high|issue update [0-9a-f-]+ --no-start --priority=high/.test(readFileSync(join(home, "fake-multica", "calls.log"), "utf8")), "Enter on High sets the priority");
  await page.getByText("High", { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 10_000 });
  await body();
  await page.keyboard.press("p");
  await expectFocus("High", "P again");
  await page.keyboard.press("Escape");
  await expectFocus("Change priority", "Esc after P");
  console.log("S, A and P: focus on the current value, arrows, Enter and Esc work");
}

// A burst notification links to the standalone Inbox, outside the navigation screen.
async function checkPushInboxCreate(page, compact) {
  const serverId = readFileSync(join(home, "server-id"), "utf8").trim();
  await page.goto(`${url}h/${serverId}/plugin/multica/surface/issue?param.issueId=&param.scope=inbox-list&param.connection=default`);
  await passOnboarding(page, compact);
  await page.getByRole("button", { name: "Create ticket", exact: true }).click();
  await page.getByRole("radio", { name: "Write it myself" }).click();
  const title = compact ? "Check the order confirmation email on phone" : "Check the order confirmation email on desktop";
  await page.getByRole("textbox", { name: "Title", exact: true }).fill(title);
  await page.getByText("Create", { exact: true }).click();
  await page.getByText(title, { exact: true }).filter({ visible: true }).first().waitFor();
  const created = fakeState().issues.find((issue) => issue.title === title);
  if (!created || new URL(page.url()).searchParams.get("param.issueId") !== created.id) throw new Error("The standalone Inbox didn't open the created ticket");
}

async function shootPushSettings(page, label) {
  await page.goto(`${url}settings`);
  await page.getByText("Plugins", { exact: true }).first().click();
  await page.getByText("multica", { exact: true }).first().click();
  await page.getByTestId("multica-push-enabled").waitFor({ timeout: 30_000 });
  await settle(page, 1000);
  await shoot(page, `${label}-push-settings`);
}

// Several hosts: with --second-home, a second dev daemon (started with FAKE_MULTICA_FIXTURES=ops) is added to the
// web client's host list as "Build box", next to this one as "Laptop".
const secondHome = values["second-home"] ? resolve(values["second-home"]) : null;

function paseoOn(dir, ...args) {
  execFileSync("paseo", ["--home", dir, ...args], { stdio: "ignore", env: { ...process.env, PASEO_HOST: "", PASEO_HOME: dir } });
}

async function addSecondHost(page, compact) {
  const host = { serverId: readFileSync(join(secondHome, "server-id"), "utf8").trim(), port: readFileSync(join(secondHome, "port"), "utf8").trim() };
  await page.evaluate((host) => {
    const registry = JSON.parse(localStorage.getItem("@paseo:daemon-registry") || "[]");
    registry[0].label = "Laptop";
    const now = new Date().toISOString();
    const connection = { id: `direct:127.0.0.1:${host.port}`, type: "directTcp", endpoint: `127.0.0.1:${host.port}` };
    registry.push({ serverId: host.serverId, label: "Build box", connections: [connection], preferredConnectionId: connection.id, createdAt: now, updatedAt: now });
    localStorage.setItem("@paseo:daemon-registry", JSON.stringify(registry));
  }, host);
  await page.goto(url);
  await passOnboarding(page, compact);
  // The second host's installation asks for approval once the client connects to it.
  const allow = page.getByTestId("plugin-execution-approval-allow");
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    if (await allow.first().isVisible().catch(() => false)) await allow.first().click({ timeout: 2000 }).catch(() => {});
    await page.waitForTimeout(400);
  }
}

// --only update (issue #189). Three hosts: Laptop (this daemon, from Git, an update waiting), Build box
// (--second-home, a folder install at first) and Old box (--third-home, the plugin from before #189).
const thirdHome = values["third-home"] ? resolve(values["third-home"]) : null;

async function addHosts(page, compact, hosts) {
  const entries = hosts.map(({ dir, label }) => ({ serverId: readFileSync(join(dir, "server-id"), "utf8").trim(), port: readFileSync(join(dir, "port"), "utf8").trim(), label }));
  await page.evaluate((entries) => {
    const registry = JSON.parse(localStorage.getItem("@paseo:daemon-registry") || "[]");
    registry[0].label = "Laptop";
    const now = new Date().toISOString();
    for (const host of entries) {
      const connection = { id: `direct:127.0.0.1:${host.port}`, type: "directTcp", endpoint: `127.0.0.1:${host.port}` };
      registry.push({ serverId: host.serverId, label: host.label, connections: [connection], preferredConnectionId: connection.id, createdAt: now, updatedAt: now });
    }
    localStorage.setItem("@paseo:daemon-registry", JSON.stringify(registry));
  }, entries);
  await page.goto(url);
  await passOnboarding(page, compact);
  // Each host's installation asks for approval once the client connects to it.
  const allow = page.getByTestId("plugin-execution-approval-allow");
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    if (await allow.first().isVisible().catch(() => false)) await allow.first().click({ timeout: 2000 }).catch(() => {});
    await page.waitForTimeout(400);
  }
}

function devDaemon(dir, command, env = {}) {
  return execFileSync(join(repo, "scripts", "dev-daemon.sh"), [command], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, PASEO_DEV_HOME: dir, PASEO_DEV_PORT: readFileSync(join(dir, "port"), "utf8").trim(), KEEP_STATE: "1", ...env } });
}

async function openSettingsTab(page, tab) {
  await page.goto(`${url}settings`);
  await page.getByText("Plugins", { exact: true }).first().click();
  await page.getByText("multica", { exact: true }).first().click();
  await page.getByTestId(`plugin-settings-tab-${tab}`).click();
}

async function shootUpdate(context, label, compact) {
  if (!secondHome || !thirdHome) throw new Error("--only update needs --second-home (Build box) and --third-home (Old box, the plugin from before #189)");
  const page = await context.newPage();
  await openApp(page, compact);
  await addHosts(page, compact, [{ dir: secondHome, label: "Build box" }, { dir: thirdHome, label: "Old box" }]);
  const ids = { Laptop: readFileSync(join(home, "server-id"), "utf8").trim(), "Build box": readFileSync(join(secondHome, "server-id"), "utf8").trim(), "Old box": readFileSync(join(thirdHome, "server-id"), "utf8").trim() };
  const status = (host) => page.getByTestId(`multica-plugin-version-status-${ids[host]}`).filter({ visible: true }).first();
  const row = (host) => page.getByTestId(`multica-plugin-version-${ids[host]}`).filter({ visible: true }).first();
  const textOf = async (host) => ((await status(host).textContent({ timeout: 1000 }).catch(() => null)) ?? "").trim();
  const until = async (what, test, ms = 60_000, every = null) => {
    const deadline = Date.now() + ms;
    let last = 0;
    while (Date.now() < deadline) {
      if (await test()) return;
      if (every && Date.now() - last > every.ms) {
        last = Date.now();
        await every.run();
      }
      await page.waitForTimeout(300);
    }
    throw new Error(`${label}: ${what} (Laptop "${await textOf("Laptop")}", Build box "${await textOf("Build box")}", Old box "${await textOf("Old box")}")`);
  };
  const button = (name) => page.getByRole("button", { name, exact: true }).filter({ visible: true }).first();
  const checkAgain = async () => {
    const again = button("Check every host for updates again");
    if (await again.isEnabled().catch(() => false)) await again.click().catch(() => {});
  };
  const MANUAL = "Can't be updated from here: update this host once by hand (paseo plugin update multica)";
  const FOLDER = "Can't be updated from here: installed from a folder on this host; update it there";

  await openSettingsTab(page, "plugin-version");
  await page.getByTestId("multica-plugin-version").waitFor({ timeout: 30_000 });
  await until("Laptop never offered its update", async () => (await textOf("Laptop")) === "Update available");
  await until("Build box (a folder install) never said it can't be updated from here", async () => (await textOf("Build box")) === FOLDER);
  await until("Old box (the plugin from before #189) never said to update it by hand", async () => (await textOf("Old box")) === MANUAL);
  const laptopLine = await row("Laptop").innerText();
  if (!/Mar 10, 2026 · Git → [0-9a-f]{7}/.test(laptopLine)) throw new Error(`${label}: Laptop's version line is "${laptopLine}"`);
  if (await row("Old box").getByRole("button").count()) throw new Error(`${label}: Old box offers a button`);
  await settle(page, 600);
  await shoot(page, `${label}-update-list`);
  console.log(`${label}: Laptop has an update, Build box is a folder install, Old box needs a manual update`);

  // The quiet notice on another tab, with the button.
  await openSettingsTab(page, "keyboard");
  const notice = page.getByTestId("multica-update-notice").filter({ visible: true }).first();
  await notice.getByText("A Multica plugin update is available for Laptop.", { exact: true }).waitFor({ timeout: 30_000 });
  await notice.getByRole("button", { name: "Update Laptop", exact: true }).waitFor({ timeout: 5000 });
  await settle(page, 400);
  await shoot(page, `${label}-update-notice`);
  console.log(`${label}: the notice shows on the Keyboard tab with its Update button`);
  await openSettingsTab(page, "plugin-version");
  await page.getByTestId("multica-plugin-version").waitFor({ timeout: 30_000 });

  // Build box moves to Git (its plugin reloads under the page), then gets a commit Paseo refuses. A new
  // install source is new code to Paseo, so the page asks to allow it once (an update doesn't).
  devDaemon(secondHome, "install-git", { FAKE_MULTICA_FIXTURES: "ops" });
  const allow = page.getByTestId("plugin-execution-approval-allow");
  await until("Build box never said Up to date once installed from Git", async () => (await textOf("Build box")) === "Up to date", 90_000, {
    ms: 3000,
    run: async () => {
      if (await allow.first().isVisible().catch(() => false)) await allow.first().click({ timeout: 2000 }).catch(() => {});
      else await checkAgain();
    },
  });
  devDaemon(secondHome, "break", { FAKE_MULTICA_FIXTURES: "ops" });
  await until("Build box never offered the broken commit", async () => (await textOf("Build box")) === "Update available", 90_000, { ms: 5000, run: checkAgain });
  await until("Laptop lost its update", async () => (await textOf("Laptop")) === "Update available");
  await settle(page, 600);
  await shoot(page, `${label}-update-available`);

  // Update all hosts: both start at once; the page must not reload.
  await page.evaluate(() => {
    window.__updateMarker = "kept";
  });
  const bumpedTo = execFileSync("git", ["-C", join(home, "plugin-src"), "rev-parse", "--short=7", "HEAD"], { encoding: "utf8" }).trim();
  await button("Update all hosts").click();
  // No approval: an update of an allowed plugin isn't asked about again (checked below too).
  await until("the rows never said Updating…", async () => (await textOf("Laptop")) === "Updating…" && (await textOf("Build box")) === "Updating…", 10_000);
  if (await button("Update all hosts").isEnabled()) throw new Error(`${label}: Update all hosts is still enabled while every host updates`);
  if (await button("Update Laptop").count()) throw new Error(`${label}: Laptop still offers Update while updating`);
  await shoot(page, `${label}-update-running`);
  const started = Date.now();
  await until("Build box never reported its failure", async () => /^Couldn't update: .*requires Paseo >=99/.test(await textOf("Build box")), 120_000);
  await until("Laptop never said Updated", async () => (await textOf("Laptop")) === "Updated", 120_000);
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  const after = await page.evaluate(() => ({ marker: window.__updateMarker, bump: globalThis.__multicaHarnessBump }));
  if (after.marker !== "kept") throw new Error(`${label}: the page reloaded during the update`);
  if (await allow.first().isVisible().catch(() => false)) throw new Error(`${label}: the update asked to allow the plugin again`);
  if (!after.bump) throw new Error(`${label}: the page doesn't run Laptop's new client code (no harness bump)`);
  const listed = JSON.parse(execFileSync(process.env.PASEO_CLI || "paseo", ["--home", home, "plugin", "ls", "multica", "--json"], { encoding: "utf8", env: { ...process.env, PASEO_HOST: "" } }));
  if (!listed[0].installation.currentRevision.startsWith(bumpedTo)) throw new Error(`${label}: Laptop runs ${listed[0].installation.currentRevision}, not ${bumpedTo}`);
  if (!(await row("Laptop").innerText()).includes(bumpedTo)) throw new Error(`${label}: Laptop's row doesn't show ${bumpedTo}`);
  if ((await textOf("Old box")) !== MANUAL) throw new Error(`${label}: Old box changed to "${await textOf("Old box")}"`);
  await settle(page, 600);
  await shoot(page, `${label}-update-done`);
  console.log(`${label}: Laptop updated to ${bumpedTo} in ${seconds} s and the page runs its new client code without a reload (harness bump ${after.bump}); Build box's refusal shows; Old box untouched`);

  // A host that goes away says so.
  devDaemon(thirdHome, "stop");
  await until("Old box never showed as unreachable", async () => (await textOf("Old box")) === "Unreachable", 60_000);
  await settle(page, 400);
  await shoot(page, `${label}-update-unreachable`);
  console.log(`${label}: a stopped host shows Unreachable`);
  await page.close();
}

// A host that goes away: with the inbox open on both hosts, stop the second daemon. Its rows stay,
// dimmed and without "Working" badges. The host chip shows the outage through a reload. Needs --second-home;
// stops and restarts that daemon itself (keeping its state).
function secondDaemon(command) {
  const port = readFileSync(join(secondHome, "port"), "utf8").trim();
  execFileSync(join(repo, "scripts", "dev-daemon.sh"), [command], { stdio: "ignore", env: { ...process.env, PASEO_DEV_HOME: secondHome, PASEO_DEV_PORT: port, FAKE_MULTICA_FIXTURES: "ops", KEEP_STATE: "1" } });
}

async function openInbox(page, compact) {
  await openMultica(page, compact);
  if (compact) await phoneNavigation(page);
  await (await hostChip(page, "Host Build box")).waitFor({ timeout: 30_000 });
  await navTo(page, compact, /^Inbox, \d+ unread$/);
}

async function waitForBuildBoxStatus(page, compact, offline) {
  if (compact) await phoneNavigation(page);
  const chip = page.getByRole("button", { name: "Host Build box", exact: true }).filter({ visible: true });
  const offlineChip = page.getByTitle("Build box is offline.", { exact: true });
  if (offline) {
    await chip.and(offlineChip).first().waitFor({ timeout: 30_000 });
  } else {
    const enabled = page.getByRole("button", { name: "Host Build box", exact: true, disabled: false });
    await chip.and(enabled).first().waitFor({ timeout: 30_000 });
    await chip.and(offlineChip).first().waitFor({ state: "hidden", timeout: 30_000 });
  }
  if (compact) await navTo(page, compact, /^Inbox, \d+ unread$/);
}

async function assertNoBuildBoxWarning(page) {
  const warning = page.getByText(/^Can't reach Build box/).filter({ visible: true });
  if (await warning.count()) throw new Error("An offline warning appeared alongside the host selector");
}

async function shootDown(context, label, compact) {
  const page = await context.newPage();
  await openApp(page, compact);
  await addSecondHost(page, compact);
  await openInbox(page, compact);
  const buildBoxRows = page.getByRole("button", { name: /, (un)?read$/ }).filter({
    visible: true,
    has: page.getByLabel("On Build box", { exact: true }),
  });
  await buildBoxRows.first().waitFor({ timeout: 30_000 });
  await settle(page, 1500);
  const port = readFileSync(join(secondHome, "port"), "utf8").trim();
  const stopped = Date.now();
  secondDaemon("stop");
  await waitForBuildBoxStatus(page, compact, true);
  console.log(`${label}: host selector showed Build box offline after ${Date.now() - stopped} ms`);
  if ((await buildBoxRows.count()) === 0) throw new Error("Build box's rows went away");
  await settle(page, 800);
  await assertNoBuildBoxWarning(page);
  await shoot(page, `${label}-host-down`);
  // A fresh load (from the start page: a Build box screen can't load while Build box is away).
  await page.goto(url);
  await passOnboarding(page, compact);
  await openInbox(page, compact);
  await page.getByRole("button", { name: /, (un)?read$/ }).filter({
    visible: true,
    has: page.getByLabel("On Laptop", { exact: true }),
  }).first().waitFor({ timeout: 30_000 });
  await settle(page, 3500);
  await assertNoBuildBoxWarning(page);
  await shoot(page, `${label}-host-down-reload`);
  secondDaemon("start");
  if (readFileSync(join(secondHome, "port"), "utf8").trim() !== port) throw new Error("the second daemon came back on another port");
  // Paseo's web client sometimes forgets Build box's saved approval when it comes back (its plugin
  // list, read during the restart, doesn't name multica yet) and asks again; the plugin waits behind
  // that sheet. Beside the recovery waits below (whose own timeouts alone decide the outcome), allow
  // that sheet as the user would and say so. Only Build box may ask.
  const allow = page.getByTestId("plugin-execution-approval-allow").filter({ visible: true }).first();
  const asked = page.getByTestId("plugin-execution-approval-host").filter({ visible: true }).first();
  let answering = true;
  const answer = (async () => {
    while (answering) {
      if (await allow.isVisible().catch(() => false)) {
        const host = await asked.innerText({ timeout: 1000 }).catch(() => "");
        if (!answering) break;
        if (!host.includes("Build box")) throw new Error(`${label}: Paseo asked to allow the plugin on "${host || "an unnamed host"}" after Build box came back`);
        if (await allow.click({ timeout: 2000 }).then(() => true, () => false)) console.log(`${label}: Paseo asked again to allow the plugin on Build box after its restart; allowed`);
      }
      await page.waitForTimeout(250).catch(() => {});
    }
  })();
  answer.catch(() => {});
  const recovered = (async () => {
    await waitForBuildBoxStatus(page, compact, false);
    await buildBoxRows.first().waitFor({ timeout: 30_000 });
  })();
  recovered.catch(() => {});
  try {
    await Promise.race([recovered, answer]);
  } finally {
    answering = false;
  }
  await answer;
  await settle(page, 1500);
  await shoot(page, `${label}-host-back`);
  console.log(`${label}: Build box reconnected and its rows returned`);
}

// Issue #155 item 1: when a host answers slowly, nothing already on screen may move when it lands.
// With both hosts on, one host's reads are slowed (comment-control.json / chat-control.json's
// readDelayMs) and each merged list is opened on a fresh page load. A sampler in the page records,
// every frame, the top of every labelled element and heading; the check fails when one that was on
// screen has moved more than 2 px by the time both hosts have answered. Run for each host as the slow one.
const SLOW_MS = 3500;

async function installMoveSampler(page, { startAt = null } = {}) {
  await page.evaluate((startAt) => {
    // By DOM node, so two rows with the same text are told apart and a row that is re-rendered in place
    // (a skeleton filled in) isn't a move. Elements in the navigation rail (the 320 px column at x 320-560
    // on a wide layout) are marked "rail" so the log can name them; they fail the check like the rest.
    const seen = new Map();
    window.__moves = { seen, frames: 0, started: !startAt };
    const tick = () => {
      // With `startAt`, recording starts on the first frame that draws that selector (first content).
      if (!window.__moves.started && document.querySelector(startAt)) window.__moves.started = true;
      if (!window.__moves.started) {
        requestAnimationFrame(tick);
        return;
      }
      for (const el of document.querySelectorAll("[aria-label], [role=heading], [dir=auto]")) {
        const box = el.getBoundingClientRect();
        if (box.width === 0 || box.height === 0 || box.bottom < 0 || box.top > innerHeight) continue;
        const style = getComputedStyle(el);
        if (style.visibility === "hidden" || style.display === "none") continue;
        const name = el.getAttribute("aria-label") || el.textContent || "";
        // Placeholders aren't content: a skeleton gives way to what it stands for.
        if (/^Loading/.test(name)) continue;
        // The chat list's footer link sits under the list, so it goes down with the list's own end.
        if (/^(Show )?[Aa]rchived chats$/.test(name)) continue;
        const rail = innerWidth > 700 && box.left >= 320 && box.right <= 560;
        const entry = seen.get(el);
        if (!entry) seen.set(el, { name, rail, first: box.top, last: box.top, max: 0 });
        else {
          entry.last = box.top;
          entry.max = Math.max(entry.max, Math.abs(box.top - entry.first));
        }
      }
      window.__moves.frames++;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }, startAt);
}

async function readMoves(page) {
  return page.evaluate(() => [...window.__moves.seen.values()].filter((entry) => entry.max > 0).map((entry) => ({ key: entry.name, rail: entry.rail, first: entry.first, last: entry.last, max: entry.max })));
}

function setReadDelay(dir, ms) {
  const base = join(dir, "fake-multica");
  for (const name of ["comment-control.json", "chat-control.json"]) {
    if (ms) writeFileSync(join(base, name), JSON.stringify({ readDelayMs: ms }));
    else rmSync(join(base, name), { force: true });
  }
}

async function checkSlowHost(context, label, compact) {
  const dirs = { Laptop: home, "Build box": secondHome };
  const lists = [
    { name: "agents", nav: /^Agents/ },
    { name: "working", nav: /^Working, / },
    { name: "pull-requests", nav: /^Pull requests, \d+ need your review$/ },
    { name: "inbox", nav: /^Inbox, \d+ unread$/ },
    { name: "chat", nav: /^Chat, \d+ unread$/ },
  ];
  const failures = [];
  const page = await context.newPage();
  await openApp(page, compact);
  await addSecondHost(page, compact);
  try {
    for (const slow of Object.keys(dirs)) {
      for (const list of lists) {
        for (const dir of Object.values(dirs)) setReadDelay(dir, 0);
        // A cold start: the slow host's reads are slow from the first request, so nothing of it is cached.
        setReadDelay(dirs[slow], SLOW_MS);
        await page.goto(url);
        await passOnboarding(page, compact);
        await openMultica(page, compact);
        // A phone opens Multica on a list; the host chips are in its navigation menu.
        if (compact) await phoneNavigation(page);
        await (await hostChip(page, "Host Build box")).waitFor({ timeout: 30_000 });
        await installMoveSampler(page);
        // Tracking starts once the screen has changed (the old screen's elements going away aren't moves).
        await navTo(page, compact, list.nav, { track: true });
        await page.waitForTimeout(500);
        await shoot(page, `${label}-slow-host-${list.name}-${slow === "Laptop" ? "first" : "second"}-early`);
        await page.waitForTimeout(SLOW_MS + 2500);
        const all = await readMoves(page);
        const moved = all.filter((entry) => entry.max > 2);
        const railWorst = all.filter((entry) => entry.rail).reduce((max, entry) => Math.max(max, entry.max), 0);
        const worst = all.reduce((max, entry) => Math.max(max, entry.max), 0);
        console.log(`${label}: ${list.name}, ${slow} slow: largest move of anything on screen ${worst.toFixed(1)} px (rail ${railWorst.toFixed(1)} px)${moved.length ? ` (${moved.slice(0, 12).map((entry) => `${entry.rail ? "rail: " : ""}${entry.key.slice(0, 40)} ${entry.first.toFixed(0)}->${entry.last.toFixed(0)}`).join("; ")})` : ""}`);
        if (worst > 2) failures.push(`${list.name} with ${slow} slow moved ${worst.toFixed(1)} px`);
        // The slow host's projects and pins came in as collapsed groups in rows held for them; they open.
        if (!compact && list.name === "agents") await expectLateGroups(page, label, slow).catch((error) => failures.push(error.message));
        await shoot(page, `${label}-slow-host-${list.name}-${slow === "Laptop" ? "first" : "second"}-late`);
      }
      // A phone's navigation is a screen of its own: open it on a cold start and watch it while the slow
      // host lands (its rows under Projects must stay put, as in the wide rail), then open the late groups.
      if (compact) {
        for (const dir of Object.values(dirs)) setReadDelay(dir, 0);
        setReadDelay(dirs[slow], SLOW_MS);
        await page.goto(url);
        await passOnboarding(page, compact);
        await openMultica(page, compact);
        await phoneNavigation(page);
        await (await hostChip(page, "Host Build box")).waitFor({ timeout: 30_000 });
        // From the first project row drawn: the column filling in for the first time isn't a move.
        await installMoveSampler(page, { startAt: '[aria-label^="Project "]' });
        await page.waitForFunction(() => window.__moves?.started, null, { timeout: 30_000 });
        await page.waitForTimeout(SLOW_MS + 2500);
        const all = await readMoves(page);
        const moved = all.filter((entry) => entry.max > 2);
        const worst = all.reduce((max, entry) => Math.max(max, entry.max), 0);
        console.log(`${label}: navigation, ${slow} slow: largest move ${worst.toFixed(1)} px${moved.length ? ` (${moved.slice(0, 12).map((entry) => `${entry.key.slice(0, 40)} ${entry.first.toFixed(0)}->${entry.last.toFixed(0)}`).join("; ")})` : ""}`);
        if (worst > 2) failures.push(`the navigation with ${slow} slow moved ${worst.toFixed(1)} px`);
        await shoot(page, `${label}-slow-host-navigation-${slow === "Laptop" ? "first" : "second"}-late`);
        await expectLateGroups(page, label, slow).catch((error) => failures.push(error.message));
      }
    }
    // After every list case, so those keep the timing they always had.
    for (const slow of Object.keys(dirs)) {
      // Close calls (desktop): the slow host's tree only 150 or 325 ms behind. Sampled on a cold Inbox
      // from the first project row drawn (no navigation click or reset to hide a move) for 1.5 s: the
      // projects of both hosts show together or the later one fills its held row.
      if (!compact) {
        for (const ms of [150, 325]) {
          for (const dir of Object.values(dirs)) setReadDelay(dir, 0);
          writeFileSync(join(dirs[slow], "fake-multica", "comment-control.json"), JSON.stringify({ projectListDelayMs: ms }));
          await page.goto(url);
          await passOnboarding(page, compact);
          await installMoveSampler(page, { startAt: '[aria-label^="Project "]' });
          await openMultica(page, compact);
          await page.waitForFunction(() => window.__moves?.started, null, { timeout: 30_000 });
          await page.waitForTimeout(1500);
          const all = await readMoves(page);
          const moved = all.filter((entry) => entry.max > 2);
          const worst = all.reduce((max, entry) => Math.max(max, entry.max), 0);
          console.log(`${label}: ${slow}'s projects ${ms} ms behind, from first content: largest move ${worst.toFixed(1)} px${moved.length ? ` (${moved.slice(0, 12).map((entry) => `${entry.key.slice(0, 40)} ${entry.first.toFixed(0)}->${entry.last.toFixed(0)}`).join("; ")})` : ""}`);
          if (worst > 2) failures.push(`with ${slow}'s projects ${ms} ms behind, something moved ${worst.toFixed(1)} px after the first project showed`);
          await shoot(page, `${label}-slow-host-close-${ms}-${slow === "Laptop" ? "first" : "second"}`);
        }
        for (const dir of Object.values(dirs)) setReadDelay(dir, 0);
      }
      // Timings of a host's two navigation reads (desktop; SWE-1468): its project tree and its pins.
      // "split": only the slow host's tree is slow, so its pins answer first. "crossed": the slow host's
      // tree is slow and the other host's pins slower still, so neither host is complete at first.
      // "reverse": the slow host's pins are slow (and pin its least active project, which they move to
      // the top) while the other host's tree takes 600 ms. Nothing may move, and each late group opens
      // with its pinned rows first.
      if (!compact) {
        const other = slow === "Laptop" ? "Build box" : "Laptop";
        const timings = [
          { name: "split", wait: SLOW_MS, controls: { [slow]: { projectListDelayMs: SLOW_MS } }, late: [slow] },
          { name: "crossed", wait: SLOW_MS + 1500, controls: { [slow]: { projectListDelayMs: SLOW_MS }, [other]: { pinsDelayMs: SLOW_MS + 1500 } }, late: [slow, other] },
          { name: "reverse", wait: SLOW_MS, controls: { [slow]: { pinsDelayMs: SLOW_MS }, [other]: { projectListDelayMs: 600 } }, late: [slow], pinLeast: true },
        ];
        for (const timing of timings) {
          for (const dir of Object.values(dirs)) setReadDelay(dir, 0);
          for (const [host, control] of Object.entries(timing.controls)) writeFileSync(join(dirs[host], "fake-multica", "comment-control.json"), JSON.stringify(control));
          const restorePins = timing.pinLeast ? pinLeastActiveProject(dirs[slow]) : null;
          try {
            await page.goto(url);
            await passOnboarding(page, compact);
            await openMultica(page, compact);
            await (await hostChip(page, "Host Build box")).waitFor({ timeout: 30_000 });
            await installMoveSampler(page);
            await navTo(page, compact, /^Agents/, { track: true });
            await page.waitForTimeout(timing.wait + 2500);
            const all = await readMoves(page);
            const moved = all.filter((entry) => entry.max > 2);
            const worst = all.reduce((max, entry) => Math.max(max, entry.max), 0);
            console.log(`${label}: ${timing.name} arrival, ${slow} slow: largest move ${worst.toFixed(1)} px${moved.length ? ` (${moved.slice(0, 12).map((entry) => `${entry.key.slice(0, 40)} ${entry.first.toFixed(0)}->${entry.last.toFixed(0)}`).join("; ")})` : ""}`);
            if (worst > 2) failures.push(`the navigation with ${timing.name} arrival (${slow} slow) moved ${worst.toFixed(1)} px`);
            await shoot(page, `${label}-slow-host-${timing.name}-${slow === "Laptop" ? "first" : "second"}-late`);
            for (const host of timing.late) {
              await expectLateGroups(page, label, host).catch((error) => failures.push(`${timing.name}: ${error.message}`));
              await expectPinnedFirst(page, host, restorePins?.pinnedTitle ?? null).catch((error) => failures.push(`${label}: ${timing.name}: ${error.message}`));
            }
          } finally {
            restorePins?.();
          }
        }
        for (const dir of Object.values(dirs)) setReadDelay(dir, 0);
      }
    }
  } finally {
    setReadDelay(dirs.Laptop, 0);
    setReadDelay(dirs["Build box"], 0);
  }
  if (failures.length) throw new Error(`${label}: something on screen moved when a slow host landed: ${failures.join("; ")}`);
}

// A host answering after the first lands in the navigation as "Show N projects on <host>" (and pinned),
// in the row held for it while it loaded. Opening it shows its rows; closing it puts the column back.
async function expectLateGroups(page, label, host) {
  const nav = page.getByTestId("multica-workspace-navigation").filter({ visible: true }).first();
  const scope = (await nav.count()) ? nav : page;
  for (const [what, row] of [["projects", /^Project /], ["pinned", /^Pinned (project|issue) /]]) {
    const toggle = scope.getByRole("button", { name: new RegExp(`^Show \\d+ ${what} on ${host}$`) }).first();
    await toggle.waitFor({ timeout: 5_000 }).catch(() => {
      throw new Error(`${label}: no collapsed ${what} group for ${host} in the navigation`);
    });
    const before = await scope.getByRole("button", { name: row }).count();
    await toggle.click();
    const hide = scope.getByRole("button", { name: new RegExp(`^Hide \\d+ ${what} on ${host}$`) }).first();
    await hide.waitFor({ timeout: 5_000 });
    const after = await scope.getByRole("button", { name: row }).count();
    if (after <= before) throw new Error(`${label}: opening ${host}'s ${what} showed no rows (${before} -> ${after})`);
    await hide.click();
    await toggle.waitFor({ timeout: 5_000 });
    console.log(`${label}: ${host}'s late ${what} open and close (${after - before} rows)`);
  }
}

// A late host's groups, opened: its pinned project (the fixtures' own, or `pinnedTitle`) leads its
// projects and leads its pinned rows, ahead of its pinned issue.
async function expectPinnedFirst(page, host, pinnedTitle) {
  const nav = page.getByTestId("multica-workspace-navigation").filter({ visible: true }).first();
  const scope = (await nav.count()) ? nav : page;
  const title = pinnedTitle ?? (host === "Laptop" ? "Checkout revamp" : "Billing service");
  const issue = host === "Laptop" ? "LUM-3" : "OPS-3";
  const labels = async (pattern) => scope.getByRole("button", { name: pattern }).evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")));
  for (const [what, check] of [
    ["projects", async (before) => {
      const rows = (await labels(/^Project /)).filter((name) => !before.includes(name));
      if (rows[0] !== `Project ${title}`) throw new Error(`${host}'s projects open with ${JSON.stringify(rows.slice(0, 3))}, not ${title} first`);
    }],
    ["pinned", async (before) => {
      const rows = (await labels(/^Pinned (project|issue) /)).filter((name) => !before.includes(name));
      if (rows.join("|") !== `Pinned project ${title}|Pinned issue ${issue}`) throw new Error(`${host}'s pins open as ${JSON.stringify(rows)}`);
    }],
  ]) {
    const show = scope.getByRole("button", { name: new RegExp(`^Show \\d+ ${what} on ${host}$`) }).first();
    if (!(await show.count())) throw new Error(`no collapsed ${what} group for ${host}`);
    const before = await labels(what === "projects" ? /^Project / : /^Pinned (project|issue) /);
    await show.click();
    await scope.getByRole("button", { name: new RegExp(`^Hide \\d+ ${what} on ${host}$`) }).first().waitFor({ timeout: 5_000 });
    try {
      await check(before);
    } finally {
      await scope.getByRole("button", { name: new RegExp(`^Hide \\d+ ${what} on ${host}$`) }).first().click();
    }
  }
  console.log(`${host}'s late groups lead with ${title}`);
}

// Pins a host's least recently active project in place of its pinned one (in the fake's state file),
// so pins answering after the tree would move it from last to first. Returns the undo.
function pinLeastActiveProject(dir) {
  const path = join(dir, "fake-multica", "state.json");
  const original = readFileSync(path, "utf8");
  const state = JSON.parse(original);
  const least = [...state.projects].sort((x, y) => x.last_activity_at.localeCompare(y.last_activity_at))[0];
  state.pins = state.pins.map((pin) => (pin.item_type === "project" ? { ...pin, item_id: least.id } : pin));
  writeFileSync(path, JSON.stringify(state));
  const undo = () => writeFileSync(path, original);
  undo.pinnedTitle = least.title;
  return undo;
}

// Paseo's header host picker (it shows once the plugin is on two hosts): the host it names.
async function pickerLabel(page) {
  return (await page.getByTestId("plugin-host-filter-trigger").filter({ visible: true }).first().innerText().catch(() => "")).trim();
}

async function expectPicker(page, name, where) {
  const deadline = Date.now() + 15_000;
  let seen = "";
  while (Date.now() < deadline) {
    seen = await pickerLabel(page);
    if (seen === name) return;
    await page.waitForTimeout(300);
  }
  throw new Error(`${where}: Paseo's header host picker says "${seen}", expected "${name}"`);
}

async function pickHost(page, name) {
  await page.getByTestId("plugin-host-filter-trigger").filter({ visible: true }).first().click();
  await settle(page, 500);
  await page.getByText(name, { exact: true }).filter({ visible: true }).last().click();
  await settle(page, 1000);
}

async function checkIssuesHost(page, label, compact) {
  if (!secondHome) throw new Error("--only issues-host needs --second-home");
  await addSecondHost(page, compact);
  await page.goto(`${url}settings`);
  await page.getByText("Sidebar", { exact: true }).first().click();
  await page.getByRole("button", { name: "View: Default view", exact: true }).click();
  await page.getByRole("menuitem", { name: "Multica", exact: true }).click();
  const original = readFileSync(join(home, "server-id"), "utf8").trim();
  const board = new URL(`h/${encodeURIComponent(original)}/plugin/multica/surface/board`, url);
  board.searchParams.set("param.section", "board");
  board.searchParams.set("param.onHost", original);
  const cards = (prefix) => page.getByRole("button", { name: new RegExp(`^${prefix}-\\d+: `) }).filter({ visible: true });
  async function checkHost(name, prefix, other) {
    await expectPicker(page, name, "Issues");
    await cards(prefix).first().waitFor({ timeout: 10000 });
    if (await cards(other).count()) throw new Error(`Issues on ${name} showed the previous host's tickets`);
  }
  await page.goto(board.href);
  await checkHost("Laptop", "LUM", "OPS");
  await pickHost(page, "Build box");
  await checkHost("Build box", "OPS", "LUM");
  await shoot(page, `${label}-issues-host`);
  await pickHost(page, "Laptop");
  await checkHost("Laptop", "LUM", "OPS");

  // Older board links predate the marker used to detect moves of individual ticket screens.
  board.searchParams.delete("param.onHost");
  await page.goto(board.href);
  await pickHost(page, "Build box");
  await checkHost("Build box", "OPS", "LUM");
  await page.reload();
  await checkHost("Build box", "OPS", "LUM");
  console.log(`${label}: Issues followed the header picker in both directions and after a reload of an older board link`);
}

// A ticket opens on its own host, so the header picker names it (issue #56). Laptop has LUM-
// tickets, Build box OPS- ones. The wide inbox is a merged view: its pane keeps the screen's host
// and tags the ticket's. Changing the picker on a ticket shows the picked host's list instead.
async function shootHeaderHost(page, label, compact) {
  const ROW = { "Laptop": /^Retry failed card payments/, "Build box": /^Page the on-call when the billing export/ };
  if (compact) {
    await page.getByRole("button", { name: ROW["Build box"] }).first().click();
    await page.getByRole("textbox", { name: "Comment", exact: true }).waitFor({ timeout: 30_000 });
    await expectPicker(page, "Build box", "a Build box ticket opened from the merged inbox");
    await settle(page, 1200);
    await shoot(page, `${label}-hosts-picker-ticket`);
    await pickHost(page, "Laptop");
    await page.getByRole("button", { name: "Open OPS-1 on Build box" }).waitFor({ timeout: 15_000 });
    await expectPicker(page, "Laptop", "after picking Laptop on the Build box ticket");
    await settle(page, 1200);
    await shoot(page, `${label}-hosts-picker-moved`);
    await page.goBack();
    await settle(page, 800);
    console.log(`${label}: the header picker named each ticket's host`);
    return;
  }
  const screenHost = await pickerLabel(page);
  const other = screenHost === "Laptop" ? "Build box" : "Laptop";
  // The merged inbox's pane: the other host's ticket, tagged, on the same screen.
  await page.getByRole("button", { name: ROW[other] }).first().click();
  await page.getByRole("textbox", { name: "Comment", exact: true }).waitFor({ timeout: 30_000 });
  await page.getByLabel(`On ${other}`, { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 10_000 });
  await expectPicker(page, screenHost, "the merged inbox's ticket pane");
  await settle(page, 1200);
  await shoot(page, `${label}-hosts-pane-tag`);
  // A pinned ticket of the other host: that host's Multica screen shows it. A host whose navigation
  // answers came after the first host's shows its pins as a collapsed group (SWE-1468): open it first.
  const pinnedIssue = page.getByRole("button", { name: other === "Laptop" ? "Pinned issue LUM-3" : "Pinned issue OPS-3" }).filter({ visible: true }).first();
  const pinnedGroup = page.getByRole("button", { name: new RegExp(`^Show \\d+ pinned on ${other}$`) }).filter({ visible: true }).first();
  await pinnedIssue.or(pinnedGroup).first().waitFor({ timeout: 30_000 });
  if (await pinnedGroup.count()) {
    await pinnedGroup.click();
    console.log(`${label}: opened ${other}'s collapsed pinned group`);
  }
  await pinnedIssue.click();
  await page.getByRole("textbox", { name: "Comment", exact: true }).waitFor({ timeout: 30_000 });
  await expectPicker(page, other, "a pinned ticket of the other host");
  await settle(page, 1200);
  await shoot(page, `${label}-hosts-picker-ticket`);
  // Working: a ticket of the screen's first host goes back to that host.
  await page.getByRole("button", { name: /^Working, / }).first().click();
  await settle(page, 800);
  await page.getByRole("button", { name: screenHost === "Laptop" ? /Retry failed card payments/ : /Page the on-call when the billing export/ }).first().click();
  await page.getByRole("textbox", { name: "Comment", exact: true }).waitFor({ timeout: 30_000 });
  await expectPicker(page, screenHost, "a Working ticket of the first host");
  // Changing the picker on a ticket: the picked host's Multica (here the Working list it was opened
  // from), never the ticket under the other host's name.
  await pickHost(page, other);
  await expectPicker(page, other, "after changing the picker");
  await page.getByRole("textbox", { name: "Comment", exact: true }).waitFor({ state: "hidden", timeout: 10_000 }).catch(() => {
    throw new Error("the picker change kept showing the other host's ticket");
  });
  await settle(page, 1200);
  await shoot(page, `${label}-hosts-picker-moved`);
  // Back: the screen before, as it was left (the other host's, showing Working).
  await page.goBack();
  await expectPicker(page, other, "back from the moved screen");
  // And back to where the run started.
  await page.goBack();
  await expectPicker(page, screenHost, "back to the merged inbox");
  await settle(page, 800);
  console.log(`${label}: the header picker named each ticket's host`);
}

async function hostChip(page, name) {
  return page.getByRole("button", { name, exact: true }).first();
}

// Issue #123: tapping the last host on shakes its chip once (about 150 ms, transform only) and says nothing. Samples the chip's
// transform every frame around the tap, checks it moved and came back to rest, that it stayed selected, that no message
// appeared within 1 s, and that with reduced motion emulated nothing moves. Needs the first host already turned off.
async function checkLastHostShake(context, page, label, compact) {
  const chip = page.getByRole("button", { name: "Host Build box", exact: true }).filter({ visible: true }).first();
  await chip.waitFor({ timeout: 10_000 });
  const hint = await chip.getAttribute("aria-label");
  const tapAndSample = async () => {
    const handle = await chip.elementHandle();
    return page.evaluate(
      (el) =>
        new Promise((done) => {
          const box = el.parentElement;
          const samples = [];
          const start = performance.now();
          let tapped = false;
          const tick = () => {
            const t = performance.now() - start;
            if (!tapped && t > 100) {
              tapped = true;
              el.dispatchEvent(new MouseEvent("click", { bubbles: true }));
            }
            samples.push({ t, transform: getComputedStyle(box).transform, left: Math.round(box.getBoundingClientRect().x * 10) / 10, message: /At least one host stays on\./.test(document.body.innerText) });
            if (t < 900) requestAnimationFrame(tick);
            else done(samples);
          };
          requestAnimationFrame(tick);
        }),
      handle,
    );
  };
  const rest = (sample) => sample.transform === "none" || /^matrix\(1, 0, 0, 1, 0, 0\)$/.test(sample.transform);
  const run = await tapAndSample();
  const moving = run.filter((sample) => !rest(sample));
  if (!moving.length) throw new Error(`${label}: the last host's chip did not move when tapped`);
  const ms = Math.round(moving[moving.length - 1].t - moving[0].t);
  const xs = moving.map((sample) => Number(/matrix\(1, 0, 0, 1, (-?[\d.]+)/.exec(sample.transform)?.[1] ?? 0));
  if (Math.max(...xs.map(Math.abs)) > 3.2) throw new Error(`${label}: shake went past 3 px (${xs})`);
  if (ms < 100 || ms > 260) throw new Error(`${label}: shake lasted ${ms} ms, expected about 150`);
  if (!rest(run[run.length - 1])) throw new Error(`${label}: the chip did not return to rest`);
  if (run.some((sample) => sample.message)) throw new Error(`${label}: a message appeared after tapping the last host`);
  if ((await chip.getAttribute("aria-label")) !== hint || (await chip.getAttribute("aria-pressed")) === "false") throw new Error(`${label}: the chip is not still selected`);
  const title = await chip.evaluate((el) => el.getAttribute("title"));
  if (title !== "At least one host stays on") throw new Error(`${label}: hover title is ${JSON.stringify(title)}`);
  const hintText = await chip.getAttribute("aria-description").catch(() => null);
  console.log(`${label}: last host tapped: shook for ${ms} ms (offsets ${[...new Set(xs.map((x) => Math.round(x * 10) / 10))].join(", ")} px), back at rest, no message; title "${title}"${hintText ? `, hint "${hintText}"` : ""}`);
  // Frames for the filmstrip: screenshots of the chip's row around a tap, with the offset read at each.
  const box = await chip.boundingBox();
  const clip = { x: Math.max(0, box.x - 12), y: Math.max(0, box.y - 6), width: box.width + 24, height: box.height + 12 };
  const frames = [];
  const times = [];
  await chip.evaluate((el) => el.dispatchEvent(new MouseEvent("click", { bubbles: true })));
  for (let i = 0; i < 6; i++) {
    const at = await chip.evaluate((el) => getComputedStyle(el.parentElement).transform);
    frames.push(await page.screenshot({ clip }));
    times.push(at === "none" ? "rest" : `x ${Number(/matrix\(1, 0, 0, 1, (-?[\d.]+)/.exec(at)?.[1] ?? 0).toFixed(1)} px`);
  }
  await settle(page, 500);
  // Reduced motion: nothing happens at all.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await settle(page, 400);
  const still = await tapAndSample();
  if (still.some((sample) => !rest(sample))) throw new Error(`${label}: the chip moved under reduced motion`);
  if (still.some((sample) => sample.message)) throw new Error(`${label}: a message appeared under reduced motion`);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  console.log(`${label}: reduced motion: the chip stayed still, no message`);
  frames.push(await page.screenshot({ clip }));
  times.push("reduced motion, after a tap");
  await filmstrip(context, `${label}-hosts-shake`, [{ caption: "Tapping the last host on: the chip shakes once (frames as they were drawn, offset beneath), then rests; with reduced motion it stays still. No message.", frames, times, width: Math.round(clip.width * 2) }]);
}

// Issue #155 item 2: a host or connection chip on a phone has a 44 pt tap area (its box plus hitSlop), and a merged
// inbox row names its host in text beside the colour mark. `name` is the chip's accessibility label.
async function checkChipTap(page, name, where) {
  const chip = page.getByRole("button", { name, exact: true }).filter({ visible: true }).first();
  await chip.waitFor({ timeout: 15_000 });
  const box = await chip.boundingBox();
  const extra = Math.max(0, (44 - box.height) / 2);
  const hits = await page.evaluate(({ x, ys, name }) => ys.map((y) => Boolean(document.elementFromPoint(x, y)?.closest(`[aria-label="${name}"]`))), { x: box.x + box.width / 2, ys: [box.y - extra + 1, box.y + box.height + extra - 1], name });
  console.log(`${where}: "${name}" is ${box.height} px high, its tap area is ${box.height >= 43.5 ? "its own box" : `${extra.toFixed(0)} px past it (${hits.join("/")})`}`);
  if (box.height < 43.5 && !hits.every(Boolean)) throw new Error(`${where}: "${name}" (${box.height} px high) has no 44 pt tap area`);
  return box;
}

async function checkRowHostText(page, host, where) {
  const tags = page.getByLabel(`On ${host}`, { exact: true }).filter({ visible: true });
  await tags.first().waitFor({ timeout: 15_000 });
  const text = (await tags.first().innerText()).trim();
  console.log(`${where}: a merged row's host mark reads "${text}"`);
  if (text !== host) throw new Error(`${where}: the merged row's host mark reads "${text}", expected the host's name "${host}"`);
}


// New issue on a host the navigation doesn't show (issue #190): with only Laptop selected, the form's
// host field picks Build box; the ticket lands in Build box's Multica (its fake), the navigation's
// selection and the inbox filter stay as they were, and a notice offers Open instead of moving the
// screen. Needs --second-home.
async function checkCreateOnOtherHost(page, label, compact) {
  const title = `Idea for another host ${label}`;
  const v = (locator) => visibleOf(page, locator);
  // Only Laptop selected: Laptop on, Build box off.
  if (compact) await navTo(page, compact, "Host Laptop");
  else await (await hostChip(page, "Host Laptop")).click();
  await settle(page, 500);
  if (compact) await navTo(page, compact, "Host Build box");
  else await (await hostChip(page, "Host Build box")).click();
  await settle(page, 500);
  await navTo(page, compact, /^Inbox, \d+ unread$/);
  await settle(page, 1000);
  if (!compact) await v(page.getByRole("switch", { name: "Unread only" })).click();
  const chips = async () => page.evaluate(() => [...document.querySelectorAll('[aria-label^="Host "]')].filter((el) => el.offsetParent !== null).map((el) => `${el.getAttribute("aria-label")}|${el.getAttribute("aria-pressed")}|${el.getAttribute("aria-checked")}|${el.getAttribute("aria-selected")}|${el.getAttribute("aria-disabled")}`).join(";"));
  const unreadSig = () => v(page.getByRole("switch", { name: "Unread only" })).evaluate((el) => el.outerHTML);
  const unreadBefore = compact ? null : await unreadSig();
  const navBefore = compact ? null : await chips();
  const ownIssues = () => JSON.parse(readFileSync(join(secondHome, "fake-multica", "state.json"), "utf8")).issues;
  const before = ownIssues().length;
  if (compact) await navTo(page, compact, "New issue");
  else await page.getByRole("button", { name: "New issue", exact: true }).filter({ visible: true }).first().click();
  await v(page.getByRole("radio", { name: "Write it myself", exact: true })).click();
  const host = v(page.getByRole("button", { name: "Choose host", exact: true }));
  await host.waitFor({ timeout: 10_000 });
  if (!/Laptop/.test((await host.textContent()) ?? "")) throw new Error(`${label}: the form starts on ${await host.textContent()}, not the selected host`);
  await v(page.getByRole("textbox", { name: "Title", exact: true })).fill(title);
  await v(page.getByRole("textbox", { name: "Description", exact: true })).fill("Kept when the host changes");
  await host.click();
  await settle(page, 300);
  await shoot(page, `${label}-hosts-new-issue`);
  await v(page.getByRole("menuitem", { name: "Create on Build box", exact: true })).click();
  await v(page.getByRole("button", { name: "Choose host", exact: true })).filter({ hasText: "Build box" }).waitFor({ timeout: 15_000 });
  const titleBox = v(page.getByRole("textbox", { name: "Title", exact: true }));
  if ((await titleBox.inputValue()) !== title) throw new Error(`${label}: the title was lost when the host changed`);
  if ((await v(page.getByRole("textbox", { name: "Description", exact: true })).inputValue()) !== "Kept when the host changes") throw new Error(`${label}: the description was lost when the host changed`);
  await settle(page, 800);
  await shoot(page, `${label}-hosts-new-issue-other`);
  await v(page.getByRole("button", { name: /^Create(?! ticket| another)/ })).click();
  const deadline = Date.now() + 20_000;
  while (!ownIssues().some((issue) => issue.title === title)) {
    if (Date.now() > deadline) throw new Error(`${label}: Build box's Multica didn't get the ticket`);
    await page.waitForTimeout(300);
  }
  if (ownIssues().length !== before + 1) throw new Error(`${label}: Build box got ${ownIssues().length - before} tickets, not one`);
  if (process.env.ROTATE_DEBUG) { await page.waitForTimeout(1500); await page.screenshot({ path: join(tmpdir(), `hosts-after-create-${label}.png`) }); console.log("store now:", JSON.stringify(await page.evaluate(() => globalThis[Symbol.for("paseo-plugin-multica.drafts")]?.get("created-notice") ?? null))); }
  const notice = v(page.getByLabel(/^Created OPS-\d+ on Build box$/));
  await notice.waitFor({ timeout: 15_000 }).catch(async (error) => {
    await page.screenshot({ path: join(tmpdir(), `hosts-notice-failed-${label}.png`) }).catch(() => {});
    console.log("notice store:", JSON.stringify(await page.evaluate(() => globalThis[Symbol.for("paseo-plugin-multica.drafts")]?.get("created-notice") ?? null)));
    throw error;
  });
  await settle(page, 400);
  await shoot(page, `${label}-hosts-created-notice`);
  // The screen stayed on Laptop's inbox, unfiltered by the new host; the filter and selection are as they were.
  if (!compact && (await unreadSig()) !== unreadBefore) throw new Error(`${label}: the inbox filter changed`);
  if (!compact && (await chips()) !== navBefore) throw new Error(`${label}: the navigation's host selection changed: ${navBefore} -> ${await chips()}`);
  await v(page.getByRole("button", { name: /^Open OPS-\d+$/ })).click();
  await v(page.getByText(title, { exact: false })).waitFor({ timeout: 20_000 });
  console.log(`${label}: created on Build box with only Laptop selected; the notice opened it`);
}

async function shootHosts(context, label, compact) {
  const page = await context.newPage();
  await openApp(page, compact);
  await openMultica(page, compact);
  await navTo(page, compact, /^Inbox, \d+ unread$/);
  await page.getByRole("button", { name: /, (un)?read$/ }).first().waitFor({ timeout: 30_000 });
  await settle(page, 1200);
  await shoot(page, `${label}-hosts-one`);

  await addSecondHost(page, compact);
  await openMultica(page, compact);
  if (compact) await phoneNavigation(page);
  await (await hostChip(page, "Host Build box")).waitFor({ timeout: 30_000 });
  await settle(page, 500);
  await navTo(page, compact, /^Inbox, \d+ unread$/);
  await page.getByRole("button", { name: /^OPS-|, (un)?read$/ }).first().waitFor({ timeout: 30_000 });
  await page.getByLabel("On Build box", { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
  await settle(page, 1500);
  await shoot(page, `${label}-hosts-all-inbox`);
  await checkRowHostText(page, "Build box", `${label} merged inbox`);
  const create = page.getByRole("button", { name: "Create ticket", exact: true });
  await create.click();
  const form = page.getByRole("button", { name: "Choose host", exact: true }).filter({ visible: true });
  await form.click();
  await page.getByRole("menuitem", { name: "Create on Build box", exact: true }).filter({ visible: true }).click();
  await form.filter({ hasText: "Build box" }).waitFor();
  await page.getByRole("button", { name: "Close", exact: true }).filter({ visible: true }).last().click();
  await form.waitFor({ state: "hidden" });
  await create.click({ trial: true });
  await page.getByLabel("On Build box", { exact: true }).filter({ visible: true }).first().waitFor();
  if (compact) {
    await phoneHomeFromInbox(page);
    await checkChipTap(page, "Host Laptop", label);
    await checkChipTap(page, "Host Build box", label);
    await navTo(page, compact, /^Inbox, \d+ unread$/);
    await settle(page, 600);
  }
  await shootHeaderHost(page, label, compact);
  if (compact) {
    // The phone home screen: both hosts on, Projects open.
    const home = page.getByRole("button", { name: "New issue", exact: true });
    for (let i = 0; i < 4 && !(await home.isVisible().catch(() => false)); i++) {
      await page.goBack();
      await settle(page, 500);
    }
    await settle(page, 800);
    await shoot(page, `${label}-hosts-nav`);
  }

  // Tap: turn the first host off, leaving only the second.
  if (compact) await navTo(page, compact, "Host Laptop");
  else await (await hostChip(page, "Host Laptop")).click();
  await settle(page, 500);
  await checkLastHostShake(context, page, label, compact);
  if (compact) await navTo(page, compact, /^Inbox, \d+ unread$/);
  await page.getByLabel("On Build box", { exact: true }).filter({ visible: true }).first().waitFor({ state: "hidden", timeout: 10_000 }).catch(() => {});
  await settle(page, 1200);
  await shoot(page, `${label}-hosts-single`);
  if (!compact) {
    await navTo(page, compact, /^Issues/);
    await boardReady(page);
    await settle(page, 1200);
    await shoot(page, `${label}-hosts-single-board`);
  }

  await checkCreateOnOtherHost(page, label, compact);

  // A host without the plugin: its button is disabled and says why. Shown from Laptop's Multica
  // screen (a Build box list opens on Build box, whose screen goes once its plugin does).
  await page.goto(`${url}h/${encodeURIComponent(readFileSync(join(home, "server-id"), "utf8").trim())}/plugin/multica/surface/board`);
  if (compact) await phoneNavigation(page);
  await (await hostChip(page, "Host Laptop")).waitFor({ timeout: 30_000 });
  await expectPicker(page, "Laptop", "Laptop's Multica screen");
  paseoOn(secondHome, "plugin", "disable", "multica");
  try {
    // Back to both on, then the second host loses its plugin: its button is disabled.
    if (compact) await navTo(page, compact, "Host Laptop");
    else await (await hostChip(page, "Host Laptop")).click();
    await page.getByRole("button", { name: "Host Build box", exact: true, disabled: true }).first().waitFor({ timeout: 30_000 }).catch(() => {});
    await settle(page, 1500);
    await shoot(page, `${label}-hosts-unavailable-buttons`);
    await (await hostChip(page, "Host Build box")).click({ force: true });
    await page.getByText(/Multica isn't available on Build box/).first().waitFor({ timeout: 10_000 });
    await settle(page, 400);
    await shoot(page, `${label}-hosts-unavailable`);
  } finally {
    paseoOn(secondHome, "plugin", "enable", "multica");
  }

  // Settings → Plugins → multica: the device setting that hides the host buttons.
  await page.goto(`${url}settings`);
  await page.getByText("Plugins", { exact: true }).first().click();
  await page.getByText("multica", { exact: true }).first().click();
  await page.getByTestId("plugin-settings-tab-navigation").click();
  await page.getByTestId("multica-show-host-buttons").first().waitFor({ timeout: 30_000 });
  await settle(page, 1000);
  await shoot(page, `${label}-hosts-setting`);
  const colours = page.getByText("Host colours", { exact: true }).first();
  await colours.waitFor({ timeout: 15_000 });
  await colours.scrollIntoViewIfNeeded();
  await settle(page, 600);
  await shoot(page, `${label}-hosts-colours`);
  await page.close();
}

// Search (issue #61) across two hosts: Laptop (LUM- tickets) and Build box (OPS-, same comments and
// descriptions, other titles). Needs --second-home. Ends with Build box's search failing (a
// "fail-search" file beside its fake state), which is removed again afterwards.
async function searchFor(page, text) {
  const input = page.getByRole("textbox", { name: "Search Multica", exact: true }).filter({ visible: true }).first();
  await input.fill(text);
  return input;
}

async function shootSearch(context, label, compact) {
  const page = await context.newPage();
  await openApp(page, compact);
  await addSecondHost(page, compact);
  // Laptop's own Multica screen. The sidebar item opens whichever host's screen Paseo lists first, and
  // the ids are random on each start, so half the runs began on Build box, where a Build box ticket
  // opens in place and Back leaves the page instead of returning to Search.
  await page.goto(`${url}h/${encodeURIComponent(readFileSync(join(home, "server-id"), "utf8").trim())}/plugin/multica/surface/board`);
  if (compact) await phoneNavigation(page);
  await (await hostChip(page, "Host Build box")).waitFor({ timeout: 30_000 });
  await expectPicker(page, "Laptop", "Search's starting screen");
  await settle(page, 800);
  // Search sits at the top of the navigation (the phone's home screen).
  if (compact) await shoot(page, `${label}-search-nav`);
  await navTo(page, compact, "Open Search");
  const input = page.getByRole("textbox", { name: "Search Multica", exact: true }).filter({ visible: true }).first();
  await input.waitFor({ timeout: 30_000 });
  if (!(await input.evaluate((el) => el === document.activeElement))) throw new Error("Search opened without its input focused");
  await settle(page, 600);

  // A word on both hosts: each host's tickets, merged, tagged with their host.
  await searchFor(page, "retry");
  await page.getByRole("button", { name: /^LUM-1: Retry failed card payments/ }).first().waitFor({ timeout: 30_000 });
  await page.getByRole("button", { name: /^OPS-1: Page the on-call/ }).first().waitFor({ timeout: 30_000 });
  await page.getByRole("button", { name: /^Pull request lumen-demo\/checkout-web number 101/ }).first().waitFor({ timeout: 30_000 });
  await settle(page, 800);
  await shoot(page, `${label}-search-merged`);

  // A ticket key: that ticket first, above everything else.
  await searchFor(page, "lum-12");
  const first = page.getByRole("button", { name: /^LUM-12: / }).first();
  await first.waitFor({ timeout: 30_000 });
  await settle(page, 800);
  await shoot(page, `${label}-search-key`);

  // A word only in a comment, on both hosts (the ops fixtures share the default set's comments).
  await searchFor(page, "NullPointer");
  await page.getByText(/in a comment: .*NullPointer/).first().waitFor({ timeout: 30_000 });
  await page.getByRole("button", { name: /^OPS-12: / }).first().waitFor({ timeout: 30_000 });
  await settle(page, 600);
  if (!compact) await shoot(page, `${label}-search-comment`);

  // Issue #154: closed tickets are always searched, under "Closed" after the open ones; no switch.
  if (await page.getByLabel("Include closed tickets").count()) throw new Error(`${label}: Search still has an Include closed switch`);
  await searchFor(page, "glossary");
  const glossary = page.getByRole("button", { name: /^LUM-18: Publish the glossary page/ }).first();
  await glossary.waitFor({ timeout: 30_000 });
  const closedHeading = page.getByRole("heading", { name: "Closed", exact: true }).first();
  await closedHeading.waitFor({ timeout: 10_000 });
  if ((await closedHeading.boundingBox()).y > (await glossary.boundingBox()).y) throw new Error(`${label}: the done LUM-18 isn't under "Closed"`);
  if (await page.getByText(/^Nothing matches/).count()) throw new Error(`${label}: "glossary" said Nothing matches`);
  await settle(page, 600);
  await shoot(page, `${label}-search-closed`);
  // A closed ticket's key finds it first.
  await searchFor(page, "LUM-18");
  await page.getByRole("heading", { name: "Ticket", exact: true }).first().waitFor({ timeout: 30_000 });
  await glossary.waitFor({ timeout: 30_000 });
  console.log(`${label}: "glossary" found the done LUM-18 under Closed, and "LUM-18" found it first`);

  // A project name, from the navigation's project lists (no search call for it).
  await searchFor(page, "status page");
  await page.getByRole("button", { name: "Project Status page" }).first().waitFor({ timeout: 30_000 });

  // Open a Build box ticket from Laptop's Search: it opens on Build box, and back keeps the query.
  await searchFor(page, "on-call");
  await page.getByRole("button", { name: /^OPS-1: Page the on-call/ }).first().click();
  await page.getByRole("textbox", { name: "Comment", exact: true }).waitFor({ timeout: 30_000 });
  await expectPicker(page, "Build box", "a Build box ticket opened from Search");
  await page.goBack();
  await expectPicker(page, "Laptop", "back to Search");
  const kept = page.getByRole("textbox", { name: "Search Multica", exact: true }).filter({ visible: true }).first();
  await kept.waitFor({ timeout: 30_000 });
  if ((await kept.inputValue()) !== "on-call") throw new Error(`Search lost its query: "${await kept.inputValue()}"`);
  await page.getByRole("button", { name: /^OPS-1: / }).first().waitFor({ timeout: 30_000 });
  console.log(`${label}: a Build box result opened on Build box, and back kept the query`);

  // Empty input: recent searches and recently opened tickets (with their host).
  await page.getByRole("button", { name: "Clear search" }).first().click();
  await page.getByRole("button", { name: /^Recently opened OPS-1/ }).first().waitFor({ timeout: 30_000 });
  await settle(page, 800);
  await shoot(page, `${label}-search-recents`);

  // One host failing: its own error row, while the other host's results still show.
  const failFlag = join(secondHome, "fake-multica", "fail-search");
  writeFileSync(failFlag, "");
  try {
    await searchFor(page, "checkout");
    await page.getByText(/Couldn't search: .*search is unavailable/).first().waitFor({ timeout: 30_000 });
    await page.getByRole("button", { name: /^LUM-\d+: / }).first().waitFor({ timeout: 30_000 });
    await settle(page, 800);
    await shoot(page, `${label}-search-host-failed`);
  } finally {
    rmSync(failFlag, { force: true });
  }
  await page.close();
}

// SWE-2523: Search inside the Inbox sidebar is one session. With Laptop and Build box on, it starts on
// Updates, searches "retry", narrows to tickets and to Build box in place, opens OPS-1 and comes back
// to the same query, sources, kind, row and scroll, with a draft kept on the ticket; Close ends the
// session and the Inbox still has both hosts. Then a failed host against "no results".
async function shootSidebarSearch(context, label, compact) {
  const page = await context.newPage();
  await openApp(page, compact);
  await addSecondHost(page, compact);
  await page.goto(`${url}settings`);
  await page.getByText("Sidebar", { exact: true }).first().click();
  await page.getByText("Default view", { exact: true }).first().click();
  await page.getByRole("menuitem", { name: "Multica", exact: true }).click();
  // A phone starts from Paseo's home, whose menu opens the drawer; a wide layout from Laptop's screen.
  await page.goto(compact ? url : `${url}h/${encodeURIComponent(readFileSync(join(home, "server-id"), "utf8").trim())}/plugin/multica/surface/board`);
  const drawer = page.getByTestId("multica-sidebar-inbox").filter({ visible: true }).first();
  const updates = drawer.getByRole("tab", { name: "Show Updates", exact: true });
  async function showDrawer() {
    if (!compact) return updates.waitFor({ timeout: 30_000 });
    if (compact) await passOnboarding(page, compact);
    const menu = page.getByRole("button", { name: "Open menu", exact: true }).filter({ visible: true }).first();
    for (let tries = 0; tries < 3 && !(await updates.isVisible()); tries++) {
      await updates.or(menu).first().waitFor({ timeout: 8000 }).catch(() => {});
      if (await updates.isVisible()) break;
      if (await menu.isVisible()) await menu.click();
      else await page.keyboard.press("Control+b");
    }
    await updates.waitFor({ timeout: 30_000 });
  }
  await showDrawer();
  await updates.click();
  const find = drawer.getByRole("button", { name: "Search Multica tickets", exact: true });
  const input = drawer.getByRole("textbox", { name: "Search Multica", exact: true });
  const closeSearch = drawer.getByRole("button", { name: "Close search", exact: true });
  const searching = drawer.getByText(/^Searching /);
  const row = (pattern) => drawer.getByRole("button", { name: pattern }).first();
  const lum1 = row(/^LUM-1: Retry failed card payments/);
  const ops1 = row(/^OPS-1: Page the on-call/);
  const pr = row(/^Pull request lumen-demo\/checkout-web number 101/);
  const ticketsOnly = drawer.getByRole("tab", { name: "Show tickets only", exact: true });
  const sourcesButton = drawer.getByRole("button", { name: "Choose search sources", exact: true });
  const tall = async (locator, what) => {
    const box = await locator.boundingBox();
    if (compact && (!box || box.height < 44 || box.width < 44)) throw new Error(`${label}: ${what} is under 44×44 pt: ${JSON.stringify(box)}`);
  };
  // The header at this width: the field's Clear and the sidebar's Close never overlap, the field
  // stays inside the drawer, and on a phone every new control is 44×44 (SWE-2523 review).
  const overlap = (a, b) => a && b && a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
  async function checkHeader(where, extra = []) {
    const clear = await drawer.getByRole("button", { name: "Clear search", exact: true }).boundingBox();
    const close = await closeSearch.boundingBox();
    const field = await input.boundingBox();
    const edge = await drawer.boundingBox();
    if (!clear || !close || overlap(clear, close)) throw new Error(`${label} ${where}: Clear and Close overlap: ${JSON.stringify({ clear, close })}`);
    if (!field || field.width < 40 || field.x < edge.x || close.x + close.width > edge.x + edge.width + 1) throw new Error(`${label} ${where}: the search field doesn't fit: ${JSON.stringify({ field, close, edge })}`);
    for (const [locator, what] of [[closeSearch, "Close"], [sourcesButton, "Sources"], ...extra]) await tall(locator, `${what} at ${where}`);
  }
  async function atWidths(check) {
    if (!compact) return check(`the ${Math.round((await drawer.boundingBox()).width)} px sidebar`);
    const size = page.viewportSize();
    for (const width of [320, 360, size.width]) {
      await page.setViewportSize({ width, height: size.height });
      await settle(page, 300);
      await check(`${width} px`);
    }
  }

  // Empty Search offers the Active tickets, and starts across both hosts.
  await find.click();
  await input.waitFor();
  await drawer.getByRole("heading", { name: "Active tickets", exact: true }).waitFor();
  const both = await searching.textContent();
  if (!both.includes("Laptop") || !both.includes("Build box")) throw new Error(`${label}: Search didn't start on both hosts: ${both}`);

  // Mixed results: All / Tickets, exact rows, both hosts.
  await input.fill("retry");
  await lum1.waitFor({ timeout: 30_000 });
  await ops1.waitFor({ timeout: 30_000 });
  await pr.waitFor({ timeout: 30_000 });
  await ticketsOnly.waitFor();
  const showAll = drawer.getByRole("tab", { name: "Show all results", exact: true });
  await atWidths((where) => checkHeader(where, [[ticketsOnly, "Show tickets only"], [showAll, "Show all results"]]));
  await settle(page, 600);
  await shoot(page, `${label}-sidebar-search-mixed`);
  await ticketsOnly.click();
  await pr.waitFor({ state: "hidden" });

  // Sources in place: only Build box. The query, the kind and the Inbox's own hosts stay.
  await sourcesButton.click();
  const picker = drawer.getByTestId("search-source-picker");
  await picker.waitFor();
  if ((await input.inputValue()) !== "retry") throw new Error(`${label}: opening Sources lost the query`);
  const picked = picker.getByRole("button", { name: /^Search only Build box/ });
  await atWidths((where) => checkHeader(where, [[picked, "Only"], [drawer.getByRole("button", { name: "Done choosing sources", exact: true }), "Done"]]));
  // Esc with the picker open closes the picker, keeping the query.
  if (!compact) {
    await input.focus();
    await page.keyboard.press("Escape");
    await picker.waitFor({ state: "hidden" });
    if ((await input.inputValue()) !== "retry") throw new Error(`${label}: Esc with Sources open cleared the query`);
    await sourcesButton.click();
    await picker.waitFor();
  }
  await settle(page, 400);
  await shoot(page, `${label}-sidebar-search-sources`);
  await picker.getByRole("button", { name: /^Search only Build box/ }).click();
  await drawer.getByRole("button", { name: "Done choosing sources", exact: true }).click();
  await picker.waitFor({ state: "hidden" });
  await ops1.waitFor({ timeout: 30_000 });
  await lum1.waitFor({ state: "hidden", timeout: 10_000 });
  if ((await searching.textContent()).includes("Laptop")) throw new Error(`${label}: Build box only still searches Laptop`);
  if ((await ticketsOnly.getAttribute("aria-selected")) !== "true") throw new Error(`${label}: choosing sources reset Tickets`);

  // Open OPS-1 and leave a draft on it.
  const draft = "Draft from the sidebar search trial.";
  await ops1.click();
  const reader = page.getByTestId("multica-sidebar-ticket");
  const composer = (compact ? reader : page).getByRole("textbox", { name: "Comment", exact: true }).filter({ visible: true }).first();
  await composer.waitFor({ timeout: 30_000 });
  await composer.fill(draft);
  if (compact) {
    await settle(page, 400);
    await shoot(page, `${label}-sidebar-search-ticket`);
    await reader.getByRole("button", { name: "Back to Search", exact: true }).click();
    await reader.waitFor({ state: "hidden" });
  } else {
    await expectPicker(page, "Build box", "OPS-1 opened from the sidebar's Search");
  }
  // The same Search: query, scope, kind and the row (the place is checked on a longer list below).
  if ((await input.inputValue()) !== "retry") throw new Error(`${label}: back from OPS-1 lost the query: ${await input.inputValue()}`);
  await ops1.waitFor();
  if (await lum1.isVisible()) throw new Error(`${label}: back from OPS-1 widened the sources`);
  if ((await ticketsOnly.getAttribute("aria-selected")) !== "true") throw new Error(`${label}: back from OPS-1 lost Tickets`);
  await settle(page, 400);
  await shoot(page, `${label}-sidebar-search-back`);

  // The draft is still on OPS-1.
  await ops1.click();
  await composer.waitFor({ timeout: 30_000 });
  for (let tries = 0; tries < 30 && (await composer.inputValue()) !== draft; tries++) await page.waitForTimeout(100);
  if ((await composer.inputValue()) !== draft) throw new Error(`${label}: OPS-1 lost its draft: ${JSON.stringify(await composer.inputValue())}`);
  await composer.fill("");
  if (compact) {
    await reader.getByRole("button", { name: "Back to Search", exact: true }).click();
    await reader.waitFor({ state: "hidden" });
  }

  if (!compact) {
    // A keyboard in the sidebar: Enter opens the highlighted row, Esc clears and then closes, and
    // focus goes back to the Search button.
    await input.focus();
    await page.keyboard.press("Enter");
    await expectPicker(page, "Build box", "Enter in the sidebar's Search");
    await input.focus();
    await page.keyboard.press("Escape");
    if ((await input.inputValue()) !== "") throw new Error(`${label}: Esc didn't clear the sidebar's Search`);
    await page.keyboard.press("Escape");
    await input.waitFor({ state: "hidden" });
    await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Search Multica tickets", null, { timeout: 5000 });
  } else {
    await closeSearch.click();
    await input.waitFor({ state: "hidden" });
  }
  // Close ended the session; the Inbox is still Updates on both hosts.
  if ((await updates.getAttribute("aria-selected")) !== "true") throw new Error(`${label}: closing Search left Updates`);
  await find.click();
  if ((await input.inputValue()) !== "") throw new Error(`${label}: a new Search kept the closed session's query`);
  const again = await searching.textContent();
  if (!again.includes("Laptop") || !again.includes("Build box")) throw new Error(`${label}: the Inbox lost a host: ${again}`);
  console.log(`${label}: sidebar Search kept query, Build box only, Tickets, OPS-1 across the ticket, the draft stayed, Close ended it with both hosts on`);

  // A list long enough to scroll, on both hosts: the place and the picked row after Back, and after
  // the sidebar view is unmounted and mounted again (Settings → Sidebar, in the app: the session
  // lives on globalThis, a reload would end it).
  const ticketRows = drawer.getByRole("button", { name: /^[A-Z]+-\d+: / });
  const labels = () => ticketRows.evaluateAll((els) => els.filter((el) => el.getClientRects().length).map((el) => el.getAttribute("aria-label")));
  const listScroll = (target) => ticketRows.first().evaluate((element, target) => {
    let list = element.parentElement;
    while (list && !["auto", "scroll"].includes(getComputedStyle(list).overflowY)) list = list.parentElement;
    if (!list) return null;
    if (target !== null) list.scrollTop = target;
    return { top: list.scrollTop, room: list.scrollHeight - list.clientHeight };
  }, target);
  async function settled(text) {
    await input.fill(text);
    await page.waitForFunction(() => !document.querySelector('[aria-label^="Searching "]'), null, { timeout: 30_000 });
    await settle(page, 700);
    return labels();
  }
  let longQuery = null;
  for (const text of ["the", "on", "to", "re", "in"]) {
    await settled(text);
    const scroll = await listScroll(null);
    if (scroll && scroll.room > 200) {
      longQuery = text;
      break;
    }
  }
  if (!longQuery) throw new Error(`${label}: no fixture query gave a sidebar Search list long enough to scroll`);
  const place = (await listScroll(160)).top;
  await settle(page, 400);
  // A row wholly in view, below the top: opened, then the same place and that row picked.
  const target = await ticketRows.evaluateAll((els) => {
    const shown = els.filter((el) => el.getClientRects().length);
    let list = shown[0].parentElement;
    while (list && !["auto", "scroll"].includes(getComputedStyle(list).overflowY)) list = list.parentElement;
    const frame = list.getBoundingClientRect();
    const inView = shown.filter((el) => { const box = el.getBoundingClientRect(); return box.top >= frame.top + 40 && box.bottom <= frame.bottom - 10; });
    return inView[1]?.getAttribute("aria-label") ?? inView[0]?.getAttribute("aria-label");
  });
  const pickedRow = drawer.getByTestId("search-row-highlighted");
  async function samePlace(where) {
    if ((await input.inputValue()) !== longQuery) throw new Error(`${label}: ${where} lost the query: ${await input.inputValue()}`);
    const both = await searching.textContent();
    if (!both.includes("Laptop") || !both.includes("Build box")) throw new Error(`${label}: ${where} changed the sources: ${both}`);
    let now = null;
    for (let tries = 0; tries < 30; tries++) {
      now = (await listScroll(null))?.top;
      if (now !== undefined && Math.abs(now - place) <= 2) break;
      await page.waitForTimeout(100);
    }
    if (Math.abs(now - place) > 2) throw new Error(`${label}: ${where} moved the results (${place} -> ${now})`);
    const highlighted = await pickedRow.getAttribute("aria-label").catch(() => null);
    if (highlighted !== target) throw new Error(`${label}: ${where} lost the picked row: ${highlighted}, wanted ${target}`);
  }
  await drawer.getByRole("button", { name: target, exact: true }).click();
  if (compact) {
    await reader.getByRole("textbox", { name: "Comment", exact: true }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
    await reader.getByRole("button", { name: "Back to Search", exact: true }).click();
    await reader.waitFor({ state: "hidden" });
  } else {
    await page.getByRole("textbox", { name: "Comment", exact: true }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
  }
  await samePlace("Back from the opened row");
  // Unmount the sidebar view and mount it again without a reload.
  const sidebarSettings = page.getByTestId("sidebar-settings").filter({ visible: true }).first();
  await sidebarSettings.click();
  await page.getByText("Sidebar", { exact: true }).filter({ visible: true }).first().click();
  await page.getByRole("button", { name: "View: Multica", exact: true }).click();
  await page.getByRole("menuitem", { name: "Default view", exact: true }).click();
  await page.getByRole("button", { name: "View: Default view", exact: true }).click();
  await page.getByRole("menuitem", { name: "Multica", exact: true }).click();
  if (compact) {
    // History back stays in the app (no reload); Paseo's own Back sits under its leading region here.
    for (let tries = 0; tries < 4 && new URL(page.url()).pathname.includes("settings"); tries++) {
      await page.goBack();
      await settle(page, 400);
    }
  } else {
    await page.getByTestId("settings-back-to-workspace").click();
  }
  const remountInput = drawer.getByRole("textbox", { name: "Search Multica", exact: true });
  if (compact) {
    const menu = page.getByRole("button", { name: "Open menu", exact: true }).filter({ visible: true }).first();
    for (let tries = 0; tries < 3 && !(await remountInput.isVisible()); tries++) {
      await remountInput.or(menu).first().waitFor({ timeout: 8000 }).catch(() => {});
      if (await remountInput.isVisible()) break;
      if (await menu.isVisible()) await menu.click();
      else await page.keyboard.press("Control+b");
    }
  }
  await remountInput.waitFor({ timeout: 30_000 });
  await samePlace("Mounting the sidebar again");
  console.log(`${label}: "${longQuery}" scrolled to ${place}, ${target} opened: Back and a remount of the sidebar kept the query, both hosts, the place (±2 px) and the picked row`);

  // Timings, warm (the answers are cached): a typed key to the frame whose list changes (local
  // narrowing), and on a phone Back to the frame showing Search again. Ten trials each.
  const stats = (values) => {
    const sorted = [...values].sort((a, b) => a - b);
    return { median: Math.round(sorted[Math.floor(sorted.length / 2)]), worst: Math.round(sorted[sorted.length - 1]) };
  };
  let pair = null;
  for (const [a, b] of [["re", "ret"], ["pa", "pay"], ["ch", "che"], ["ca", "car"], ["on", "on-"]]) {
    const before = await settled(a);
    const after = await settled(b);
    if (before.join("|") !== after.join("|")) {
      pair = [a, b, before.join("|")];
      break;
    }
  }
  if (!pair) throw new Error(`${label}: no fixture query pair narrows the list`);
  const narrowing = [];
  for (let trial = 0; trial < 10; trial++) {
    await input.fill(pair[0]);
    await page.waitForFunction((want) => [...document.querySelectorAll('[data-testid="multica-sidebar-inbox"] [aria-label]')].filter((el) => el.getClientRects().length && /^[A-Z]+-\d+: /.test(el.getAttribute("aria-label"))).map((el) => el.getAttribute("aria-label")).join("|") === want, pair[2], { timeout: 15_000 });
    await settle(page, 300);
    await page.evaluate((before) => {
      const now = () => [...document.querySelectorAll('[data-testid="multica-sidebar-inbox"] [aria-label]')].filter((el) => el.getClientRects().length && /^[A-Z]+-\d+: /.test(el.getAttribute("aria-label"))).map((el) => el.getAttribute("aria-label")).join("|");
      window.__narrow = null;
      addEventListener("keydown", () => {
        const start = performance.now();
        const tick = () => (now() !== before ? (window.__narrow = performance.now() - start) : requestAnimationFrame(tick));
        requestAnimationFrame(tick);
      }, { capture: true, once: true });
    }, pair[2]);
    await page.keyboard.type(pair[1].slice(pair[0].length));
    await page.waitForFunction(() => window.__narrow !== null, null, { timeout: 15_000 });
    narrowing.push(await page.evaluate(() => window.__narrow));
  }
  const narrow = stats(narrowing);
  let backTimes = null;
  if (compact) {
    await settled(longQuery);
    const returns = [];
    for (let trial = 0; trial < 10; trial++) {
      await drawer.getByRole("button", { name: target, exact: true }).click();
      const backButton = reader.getByRole("button", { name: "Back to Search", exact: true });
      await backButton.waitFor({ timeout: 30_000 });
      await settle(page, 300);
      await page.evaluate(() => {
        window.__back = null;
        addEventListener("pointerdown", () => {
          const start = performance.now();
          const tick = () => {
            const reader = document.querySelector('[data-testid="multica-sidebar-ticket"]');
            const field = [...document.querySelectorAll('[aria-label="Search Multica"]')].find((el) => el.getClientRects().length);
            if (!reader && field) window.__back = performance.now() - start;
            else requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        }, { capture: true, once: true });
      });
      await backButton.click();
      await page.waitForFunction(() => window.__back !== null, null, { timeout: 15_000 });
      returns.push(await page.evaluate(() => window.__back));
    }
    backTimes = stats(returns);
  }
  const load = readFileSync("/proc/loadavg", "utf8").split(" ")[0];
  console.log(`${label} timings (10 warm trials, load ${load}): narrowing "${pair[0]}" -> "${pair[1]}" median ${narrow.median} ms, worst ${narrow.worst} ms (budget 100 ms median)${backTimes ? `; Back to Search median ${backTimes.median} ms, worst ${backTimes.worst} ms (budget 250 ms)` : ""}`);

  // A slower host lands after a row was picked with the keys: the pick stays on its row.
  if (!compact) {
    const control = join(secondHome, "fake-multica", "comment-control.json");
    writeFileSync(control, JSON.stringify({ readDelayMs: 3500 }));
    try {
      await input.fill("payment");
      await ticketRows.first().waitFor({ timeout: 30_000 });
      await drawer.getByText("Searching Build box…", { exact: true }).waitFor({ timeout: 10_000 });
      await input.focus();
      await page.keyboard.press("ArrowDown");
      const chosen = await pickedRow.getAttribute("aria-label");
      await drawer.getByText("Searching Build box…", { exact: true }).waitFor({ state: "hidden", timeout: 30_000 });
      await settle(page, 400);
      const after = await pickedRow.getAttribute("aria-label");
      if (after !== chosen) throw new Error(`${label}: Build box landing moved the picked row from ${chosen} to ${after}`);
      console.log(`${label}: Build box answered 3.5 s late and the picked row stayed ${chosen}`);
    } finally {
      rmSync(control, { force: true });
    }
  }

  // A host that fails is not "no results".
  const failFlag = join(secondHome, "fake-multica", "fail-search");
  writeFileSync(failFlag, "");
  try {
    await input.fill("ZZZ-999");
    await drawer.getByText(/Couldn't search: .*search is unavailable/).first().waitFor({ timeout: 30_000 });
    await drawer.getByText("Nothing matches “ZZZ-999” where Search could look", { exact: true }).waitFor({ timeout: 30_000 });
    await settle(page, 400);
    await shoot(page, `${label}-sidebar-search-incomplete`);
  } finally {
    rmSync(failFlag, { force: true });
  }
  await page.close();
}

// Connections: add a second Multica instance (the fake's "ops" profile) in the settings, then switch
// to it in the navigation.
async function fillSetting(page, testId, text) {
  const field = page.getByTestId(testId);
  const input = (await field.evaluate((el) => el.tagName === "INPUT" || el.tagName === "TEXTAREA")) ? field : field.locator("input, textarea").first();
  await input.fill(text);
}

// The saved connections' ids, from the settings screen's test ids.
async function savedConnectionIds(page) {
  return page.evaluate(() => [...new Set([...document.querySelectorAll("[data-testid^=\"multica-connection-\"]")].map((el) => el.getAttribute("data-testid").slice("multica-connection-".length)))].filter((id) => !/^(default|label|profile|workspace|add|local)$|^(name|save|remove|done)-/.test(id)));
}

async function pressIn(page, testId) {
  const row = page.getByTestId(testId);
  await row.getByRole("button").first().click().catch(() => row.click());
}

// --only board (issue #154), against FAKE_MULTICA_SCALE=500: on a wide board each column scrolls on
// its own under a header (status, name, count, +) that stays put, as on Multica's board. The wheel over
// Todo scrolls Todo only; scrolling to its end draws more cards; a ticket opened from it and closed
// again, or a visit to the Inbox, finds every column where it was; the columns still scroll sideways.
async function columnState(page) {
  return page.evaluate(() => {
    const out = {};
    for (const column of document.querySelectorAll('[aria-label^="Column "]')) {
      const box = column.getBoundingClientRect();
      if (box.width === 0) continue;
      const name = column.getAttribute("aria-label").slice("Column ".length);
      const header = column.firstElementChild.getBoundingClientRect();
      // The column's own scroller: the one that holds its cards.
      let scroller = null;
      for (const el of column.querySelectorAll("*")) {
        if (/(auto|scroll)/.test(getComputedStyle(el).overflowY) && (!scroller || el.scrollHeight > scroller.scrollHeight)) scroller = el;
      }
      const plus = column.querySelector('[aria-label^="New ticket in "]')?.getBoundingClientRect();
      const cards = [...column.querySelectorAll("[role=button][aria-label]")].filter((el) => /^[A-Z]+-\d+: /.test(el.getAttribute("aria-label")));
      out[name] = {
        headerY: Math.round(header.y),
        top: scroller ? Math.round(scroller.scrollTop) : null,
        scrollHeight: scroller ? scroller.scrollHeight : null,
        clientHeight: scroller ? scroller.clientHeight : null,
        plusShown: Boolean(plus && plus.width > 0 && plus.top >= 0 && plus.bottom <= innerHeight),
        cards: cards.length,
        bottom: Math.round(box.bottom),
        left: Math.round(box.left),
      };
    }
    let page = 0;
    const first = document.querySelector('[aria-label^="Column "]');
    for (let el = first?.parentElement; el; el = el.parentElement) if (/(auto|scroll)/.test(getComputedStyle(el).overflowY)) page += el.scrollTop;
    return { columns: out, pageScroll: page, innerHeight };
  });
}

async function shootPhoneInboxPoc(context, page) {
  const button = (name) => page.getByRole("button", { name, exact: typeof name === "string" }).filter({ visible: true }).first();
  const search = page.getByRole("textbox", { name: "Search Multica" });
  const activeRows = page.getByRole("button", { name: /^Active LUM-/ });
  const composer = page.getByRole("textbox", { name: "Comment", exact: true }).filter({ visible: true }).first();
  const inboxRow = button(/^Retry failed card payments.*, (un)?read$/);
  async function searchTicket(key) {
    await button("Search").click();
    await search.fill(key);
    await button(new RegExp(`^${key}: `)).click();
    await composer.waitFor();
    await page.goBack();
    if (await search.isVisible()) await button("Close search").click();
    await button("Search").waitFor();
  }

  await openMultica(page, true);
  await inboxRow.waitFor();
  await shoot(page, "phone-inbox-poc-home");
  const inbox = page.url();
  await button("Active").click();
  await page.getByText("No active tickets yet", { exact: true }).waitFor();
  await button("Active").click();

  const cdp = await context.newCDPSession(page);
  const box = await inboxRow.boundingBox();
  const x = Math.round(box.x + box.width / 2);
  const y = Math.round(box.y + box.height / 2);
  const touch = (type, touchPoints) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints });
  await touch("touchStart", [{ x, y }]);
  for (let dy = 12; dy <= 108; dy += 12) await touch("touchMove", [{ x, y: y + dy }]);
  await touch("touchEnd", []);
  await search.waitFor({ timeout: 5_000 });
  if (!(await search.evaluate((element) => element === document.activeElement))) throw new Error("Pull-down did not focus Search");
  await button("Close search").click();
  await inboxRow.waitFor();

  for (let number = 1; number <= 6; number++) await searchTicket(`LUM-${number}`);
  await button("Active").click();
  if (await activeRows.count() !== 5 || await button(/^Active LUM-1:/).count()) throw new Error("The sixth ticket did not evict the oldest");
  await shoot(page, "phone-inbox-poc-active");
  await button(/^Active LUM-6:/).click();
  await composer.waitFor();
  await page.goBack();
  if (await button("Active").getAttribute("aria-selected") !== "true") await button("Active").click();
  await button(/^Remove LUM-2 from Active/).click();
  await page.waitForFunction(() => document.querySelectorAll('[aria-label^="Active LUM-"]').length === 4);
  await page.waitForFunction(() => JSON.parse(localStorage.getItem("@paseo:plugin-device-settings:multica/active-tickets") || "{}").values?.tickets?.length === 4);
  await page.reload();
  await passOnboarding(page, true);
  if (await button("Active").getAttribute("aria-selected") !== "true") await button("Active").click();
  await activeRows.nth(3).waitFor();
  if (await activeRows.count() !== 4) throw new Error("Active did not survive relaunch");
  await button(/^Active LUM-6:/).click();
  await composer.waitFor();
  await page.goBack();
  if (await activeRows.count()) await button("Active").click();

  // A notification preview is outside the active set. Next resumes from the last active ticket.
  await inboxRow.click();
  await composer.waitFor();
  await button("Next active ticket").click();
  await button(/^LUM-5: .*Scroll to the top/).waitFor();
  await page.goBack();
  await inboxRow.waitFor();
  await button("Search").click();
  await search.waitFor();
  await shoot(page, "phone-inbox-poc-search");
  await button("Close search").click();
  const archive = button(/^Archive Retry failed card payments/);
  for (const distance of [110, -110]) {
    await swipeLeft(page, inboxRow, distance);
    await archive.waitFor();
    await archive.click();
    await inboxRow.waitFor({ state: "hidden" });
    await button("Undo").click();
    await inboxRow.waitFor();
  }

  // Start with the server's settled Needs me list after the restored row's temporary pin.
  await page.reload();
  await passOnboarding(page, true);
  const kept = button(/^Fix crash when rotating the camera screen.*, read$/);
  function position(row, target) {
    return row.evaluate((element, target) => {
      let list = element.parentElement;
      while (list && !["auto", "scroll"].includes(getComputedStyle(list).overflowY)) list = list.parentElement;
      if (!list) throw new Error("Inbox scroller missing");
      if (target !== null) list.scrollTop = target;
      return list.scrollTop;
    }, target);
  }
  await kept.waitFor();
  const offset = await position(kept, 50);
  if (offset <= 0) throw new Error("The Inbox fixture did not scroll");
  await kept.click();
  await composer.waitFor();
  await page.goBack();
  await kept.waitFor();
  let restored = await position(kept, null);
  for (let tries = 0; tries < 20 && Math.abs(restored - offset) > 1; tries++) {
    await page.waitForTimeout(100);
    restored = await position(kept, null);
  }
  if (Math.abs(restored - offset) > 1) throw new Error(`Back lost the Inbox scroll offset (${offset} -> ${restored})`);

  const issue = fakeState().issues.find((item) => item.identifier === "LUM-1");
  const push = new URL(inbox);
  push.pathname = push.pathname.replace(/surface\/board$/, "surface/issue");
  push.search = new URLSearchParams({ "param.issueId": issue.id, "param.scope": "all", "param.connection": "default", "param.latest": "notification-test" }).toString();
  await page.goto(push.href);
  await button(/^LUM-1: .*Scroll to the top/).waitFor();
  const pushChangedActive = await page.evaluate(() => {
    const settings = JSON.parse(localStorage.getItem("@paseo:plugin-device-settings:multica/active-tickets") || "{}");
    return settings.values?.tickets?.some((ticket) => ticket.identifier === "LUM-1");
  });
  if (pushChangedActive) throw new Error("Opening a cold push promoted the notification ticket");
  const message = "Confirmed from the phone Inbox trial.";
  await composer.fill(message);
  await button("Send comment").click();
  await waitForComments("LUM-1", [message], 15_000);
  await button("Open Inbox").click();
  await page.getByRole("tab", { name: "Show Needs me", exact: true }).waitFor();
  await button("Active").click();
  await button(/^Active LUM-1:/).waitFor();
  console.log("phone POC: pull-down Search and focus, six selections capped at five, removal and relaunch, preview interruption, both swipes and Undo, scroll restoration, cold push link to Inbox, comment promotion");

  await page.goto(`${url}settings`);
  await page.getByText("Sidebar", { exact: true }).first().click();
  await page.getByText("Default view", { exact: true }).first().click();
  await page.getByRole("menuitem", { name: "Multica", exact: true }).click();
  const drawer = page.getByTestId("multica-sidebar-inbox").filter({ visible: true }).first();
  const reader = page.getByTestId("multica-sidebar-ticket");
  const back = reader.getByRole("button", { name: "Back to Inbox", exact: true });
  // A ticket opened from the drawer's Search goes back to that Search, which Close then ends (SWE-2523).
  const backToSearch = reader.getByRole("button", { name: "Back to Search", exact: true });
  const closeSearch = drawer.getByRole("button", { name: "Close search", exact: true });
  async function searchKept(text) {
    await backToSearch.click();
    await reader.waitFor({ state: "hidden" });
    const value = await search.filter({ visible: true }).first().inputValue();
    if (value !== text) throw new Error(`Back from a searched ticket lost the query: ${JSON.stringify(value)}, wanted ${text}`);
    await closeSearch.click();
    await closeSearch.waitFor({ state: "hidden" });
  }
  async function showDrawer() {
    // The drawer shows its Inbox, or the Search session it was left on (SWE-2523).
    const tab = drawer.getByRole("tab", { name: "Show Needs me", exact: true }).or(closeSearch).first();
    const openMenu = page.getByRole("button", { name: "Open menu", exact: true }).filter({ visible: true }).first();
    await tab.or(openMenu).first().waitFor({ timeout: 800 }).catch(() => {});
    if (await openMenu.isVisible()) await openMenu.click();
    else if (!(await tab.isVisible())) await page.keyboard.press("Control+b");
    await tab.waitFor();
  }
  if (!(await drawer.isVisible())) {
    const settingsBack = page.getByRole("button", { name: "Back", exact: true }).filter({ visible: true }).first();
    await settingsBack.click();
    await page.getByText("Sidebar", { exact: true }).filter({ visible: true }).first().waitFor();
    await settingsBack.click();
    await showDrawer();
  }
  const drawerRow = drawer.getByRole("button", { name: /^Fix crash when rotating the camera screen.*, read$/ }).first();
  await drawerRow.waitFor();
  const workspaceUrl = page.url();
  // The drawer is the Inbox alone: no More menu, and its Issues button leads to the main view.
  const openIssues = drawer.getByRole("button", { name: "Issues", exact: true });
  if (await drawer.getByRole("button", { name: "More", exact: true }).count() || await page.getByTestId("multica-sidebar-more").count()) throw new Error("The drawer still has a More menu");
  const viewport = page.viewportSize();
  await page.setViewportSize({ width: 320, height: viewport.height });
  await openIssues.click({ trial: true });
  const issuesBox = await openIssues.boundingBox();
  const searchBox = await drawer.getByRole("button", { name: "Search Multica tickets", exact: true }).boundingBox();
  const refreshBox = await drawer.getByRole("button", { name: "Refresh Inbox", exact: true }).boundingBox();
  if (!issuesBox || !searchBox || !refreshBox || issuesBox.x < 0 || refreshBox.x + refreshBox.width > 320 || issuesBox.x >= searchBox.x || Math.abs(issuesBox.y - searchBox.y) > 4 || Math.abs(refreshBox.y - searchBox.y) > 4) {
    throw new Error(`The drawer toolbar did not fit one row on a narrow phone: ${JSON.stringify({ issuesBox, searchBox, refreshBox })}`);
  }
  for (const name of ["Show Needs me", "Show Updates"]) {
    const box = await drawer.getByRole("tab", { name, exact: true }).boundingBox();
    if (!box || box.x < 0 || box.x + box.width > 320) throw new Error(`${name} was cut off on a narrow phone: ${JSON.stringify(box)}`);
  }
  const otherTabsBox = await drawer.getByRole("button", { name: "Other Inbox tabs", exact: true }).boundingBox();
  if (!otherTabsBox || otherTabsBox.x + otherTabsBox.width > 320) throw new Error("The Inbox tab picker was cut off");
  await shoot(page, "phone-inbox-poc-sidebar-narrow");
  await page.setViewportSize(viewport);
  const drawerOffset = await position(drawerRow, 50);
  await drawerRow.click();
  await composer.waitFor();
  if (page.url() !== workspaceUrl) throw new Error("Opening the sidebar ticket replaced the underlying Paseo screen");
  if (await button("Archive this ticket").isVisible() || await button("Snooze this ticket").isVisible()) throw new Error("Inbox notification actions showed on the workspace ticket");
  await back.click();
  await reader.waitFor({ state: "hidden" });
  await drawerRow.waitFor();
  let drawerRestored = await position(drawerRow, null);
  for (let tries = 0; tries < 20 && Math.abs(drawerRestored - drawerOffset) > 1; tries++) {
    await page.waitForTimeout(100);
    drawerRestored = await position(drawerRow, null);
  }
  if (drawerOffset <= 0 || Math.abs(drawerRestored - drawerOffset) > 1) throw new Error(`Drawer lost its scroll offset (${drawerOffset} -> ${drawerRestored})`);
  await shoot(page, "phone-inbox-poc-sidebar");

  const find = drawer.getByRole("button", { name: "Search Multica tickets", exact: true });
  await find.click();
  await drawer.getByText("Searching Laptop · Lumen", { exact: true }).waitFor();
  await search.fill("ZZZ-999");
  await page.getByText("Nothing matches “ZZZ-999”", { exact: true }).waitFor();
  await shoot(page, "phone-inbox-poc-search-sources");
  await search.fill("LUM-4");
  await drawer.getByRole("button", { name: /^LUM-4: / }).click();
  await button(/^LUM-4: .*Scroll to the top/).waitFor();
  await button("Next active ticket").click();
  await button("Next active ticket").waitFor();
  await searchKept("LUM-4");
  await drawerRow.waitFor();
  for (const number of [5, 6, 3]) {
    await find.click();
    await search.fill(`LUM-${number}`);
    await drawer.getByRole("button", { name: new RegExp(`^LUM-${number}: `) }).click();
    await button(new RegExp(`^LUM-${number}: .*Scroll to the top`)).waitFor();
    if (page.url() !== workspaceUrl) throw new Error("Opening a searched ticket changed the underlying route");
    await searchKept(`LUM-${number}`);
    await drawerRow.waitFor();
  }
  if (page.url() !== workspaceUrl || await reader.isVisible()) throw new Error("One Back did not return to the visible Inbox");

  // SWE-2401: a swipe switches between the ticket and the sidebar's Inbox. Right over the ticket shows
  // the drawer as it was; left in the drawer (Paseo's own gesture closes it) leaves the last ticket
  // in the workspace underneath, once, however often you swipe.
  async function swipeAt(x0, x1, y) {
    await touch("touchStart", [{ x: x0, y }]);
    for (let step = 1; step <= 8; step++) {
      await touch("touchMove", [{ x: x0 + ((x1 - x0) * step) / 8, y }]);
      await page.waitForTimeout(16);
    }
    await touch("touchEnd", []);
  }
  await drawerRow.click();
  await composer.waitFor();
  // No switch from a drag that drifts into a vertical one, or from a drag in the text being edited.
  await touch("touchStart", [{ x: 150, y: 500 }]);
  for (const [x, y] of [[170, 500], [195, 500], [215, 500], [235, 560], [255, 640], [270, 700]]) {
    await touch("touchMove", [{ x, y }]);
    await page.waitForTimeout(16);
  }
  await touch("touchEnd", []);
  await page.waitForTimeout(600);
  if (!(await reader.isVisible())) throw new Error("A drag that drifted into a vertical one closed the reader");
  await composer.click();
  const field = await composer.boundingBox();
  await swipeAt(field.x + 20, field.x + field.width - 10, field.y + field.height / 2);
  await page.waitForTimeout(600);
  if (!(await reader.isVisible())) throw new Error("A drag in the comment being edited closed the reader");
  await composer.blur();
  await swipeAt(150, 330, 500);
  await reader.waitFor({ state: "hidden" });
  await drawerRow.waitFor();
  if (page.url() !== workspaceUrl) throw new Error("Swiping right from the ticket changed the underlying route");
  // Resume names the ticket the swipe left goes to, as a visible 44 pt button at every phone width.
  const resume = (key) => drawer.getByRole("button", { name: `Resume ${key}`, exact: true });
  for (const width of [390, 360, 320]) {
    await page.setViewportSize({ width, height: 844 });
    const fits = (box) => box && box.height >= 44 && box.x >= 0 && box.x + box.width <= width + 1;
    let box = await resume("LUM-12").boundingBox();
    for (let tries = 0; tries < 20 && !fits(box); tries++) {
      await page.waitForTimeout(100);
      box = await resume("LUM-12").boundingBox();
    }
    if (!box || box.height < 44 || box.x < 0 || box.x + box.width > width + 1) throw new Error(`Resume LUM-12 was missing or cut off at ${width} px: ${JSON.stringify(box)}`);
    if (width === 320) await shoot(page, "phone-sidebar-resume");
  }
  await page.setViewportSize({ width: 390, height: 844 });
  // A vertical drag scrolls the Inbox and never switches.
  await touch("touchStart", [{ x: 200, y: 600 }]);
  for (const dy of [30, 80, 160, 260]) await touch("touchMove", [{ x: 206, y: 600 - dy }]);
  await touch("touchEnd", []);
  await page.waitForTimeout(500);
  if (!(await drawer.isVisible()) || page.url() !== workspaceUrl) throw new Error("A vertical drag in the drawer switched views");
  await swipeAt(250, 80, 300);
  await drawer.waitFor({ state: "hidden" });
  await page.waitForURL((target) => target.pathname.endsWith("/plugin/multica/surface/issue") && target.searchParams.get("param.identifier") === "LUM-12");
  await composer.waitFor();
  const swipedTo = page.url();
  const depth = () => page.evaluate(() => history.length);
  const swipedDepth = await depth();
  await shoot(page, "phone-sidebar-swipe-ticket");
  await page.keyboard.press("Control+b");
  await drawerRow.waitFor();
  await page.waitForTimeout(800);
  await swipeAt(250, 80, 300);
  await drawer.waitFor({ state: "hidden" });
  if (page.url() !== swipedTo || (await depth()) !== swipedDepth) throw new Error("A second swipe left pushed the same ticket again");
  // Resume from the keyboard does the same, without another history entry.
  await page.keyboard.press("Control+b");
  await resume("LUM-12").focus();
  await page.keyboard.press("Enter");
  await drawer.waitFor({ state: "hidden" });
  await button(/^LUM-12: .*Scroll to the top/).waitFor();
  if (page.url() !== swipedTo || (await depth()) !== swipedDepth) throw new Error("Resume pushed the ticket already in the workspace again");
  // After the sidebar sends the workspace elsewhere (Issues), the same ticket opened again comes back
  // with a swipe left.
  await page.keyboard.press("Control+b");
  await drawerRow.waitFor();
  await openIssues.click();
  await drawer.waitFor({ state: "hidden" });
  await page.getByRole("button", { name: /^Pull requests, / }).filter({ visible: true }).first().waitFor();
  const multicaHome = page.url();
  await page.keyboard.press("Control+b");
  await drawerRow.waitFor();
  await drawerRow.click();
  await reader.waitFor();
  await reader.getByRole("button", { name: /^LUM-12: .*Scroll to the top/ }).waitFor();
  await swipeAt(150, 330, 500);
  await reader.waitFor({ state: "hidden" });
  await drawerRow.waitFor();
  await page.waitForTimeout(800);
  await swipeAt(250, 80, 300);
  await drawer.waitFor({ state: "hidden" });
  await page.waitForURL((target) => target.href !== multicaHome && target.pathname.endsWith("/plugin/multica/surface/issue") && target.searchParams.get("param.identifier") === "LUM-12");
  await button(/^LUM-12: .*Scroll to the top/).waitFor();
  // And with Resume after Issues, without a swipe: back to LUM-12, one entry deeper, then no deeper.
  await page.keyboard.press("Control+b");
  await openIssues.click();
  await drawer.waitFor({ state: "hidden" });
  await page.getByRole("button", { name: /^Pull requests, / }).filter({ visible: true }).first().waitFor();
  const homeDepth = await depth();
  await page.keyboard.press("Control+b");
  await resume("LUM-12").click();
  await drawer.waitFor({ state: "hidden" });
  await page.waitForURL((target) => target.pathname.endsWith("/plugin/multica/surface/issue") && target.searchParams.get("param.identifier") === "LUM-12");
  await button(/^LUM-12: .*Scroll to the top/).waitFor();
  if ((await depth()) !== homeDepth + 1) throw new Error(`Resume after Issues added ${(await depth()) - homeDepth} history entries`);
  await page.keyboard.press("Control+b");
  await resume("LUM-12").click();
  await drawer.waitFor({ state: "hidden" });
  if ((await depth()) !== homeDepth + 1) throw new Error("A repeated Resume grew the history");
  await page.goto(workspaceUrl);
  await showDrawer();
  console.log("phone POC: swipe right from the ticket to the drawer, swipe left and Resume (touch and keyboard, 320-390 px) to the ticket in the workspace with no history growth on repeats; vertical, drifting and text-edit drags never switch");

  const fixtureHost = `127.0.0.1:${readFileSync(join(home, "port"), "utf8").trim()}`;
  const serverId = readFileSync(join(home, "server-id"), "utf8").trim();
  if (new URL(url).host !== fixtureHost) throw new Error("The phone Inbox regression needs the isolated fixture daemon");
  for (const name of ["Release notes", "Design review"]) {
    const cwd = join(home, "phone-inbox-workspaces", name);
    mkdirSync(cwd, { recursive: true });
    const { workspaceId } = JSON.parse(execFileSync(process.env.PASEO_DEV_BIN || "paseo", [
      "--host", fixtureHost, "workspace", "create", "--isolation", "local", "--path", cwd, "--title", name, "--json",
    ], { encoding: "utf8" }));
    const id = /^[A-Za-z0-9._~-]+$/.test(workspaceId) ? workspaceId : `b64_${Buffer.from(workspaceId).toString("base64url")}`;
    await page.goto(new URL(`/h/${encodeURIComponent(serverId)}/workspace/${encodeURIComponent(id)}`, url).href);
    await page.getByText(name, { exact: true }).filter({ visible: true }).first().waitFor();
    await showDrawer();
    const updates = drawer.getByRole("tab", { name: "Show Updates", exact: true });
    await updates.click();
    const unread = drawer.getByRole("switch", { name: "Unread only", exact: true });
    // Unread on (SWE-1677: the read action says "Mark N read" either way, so the filter button says it).
    const unreadOn = async () => (await drawer.getByRole("button", { name: /^Inbox filter: / }).first().getAttribute("aria-label")) !== "Inbox filter: none";
    if (!(await unreadOn())) await unread.click();
    await untilAsync(unreadOn, "Unread only on", 5000);
    await drawer.getByRole("button", { name: MARK_READ }).first().waitFor();
    await find.click();
    await search.fill("LUM-4");
    const underlying = page.url();
    await drawer.getByRole("button", { name: /^LUM-4: / }).click();
    await reader.getByRole("textbox", { name: "Comment", exact: true }).waitFor();
    await reader.getByRole("button", { name: "Next active ticket", exact: true }).click();
    await reader.getByRole("button", { name: /^LUM-3: .*Scroll to the top/ }).waitFor();
    if (name === "Release notes") {
      // After an in-place advance the top bar names the ticket shown, and a pull request opened from it
      // returns to it (SWE-1662 review at c06d619): one level, not a second copy of the ticket.
      const title = reader.getByTestId("multica-sidebar-ticket-title");
      const titleIs = async (prefix, what) => {
        for (let tries = 0; tries < 30 && !(await title.textContent())?.startsWith(prefix); tries++) await page.waitForTimeout(100);
        const text = await title.textContent();
        if (!text?.startsWith(prefix)) throw new Error(`${what}: the reader's top bar says ${JSON.stringify(text)}, wanted ${prefix}…`);
      };
      await titleIs("LUM-3 · ", "After Next active ticket");
      await shoot(page, "phone-inbox-poc-sidebar-ticket");
      await reader.getByRole("button", { name: "Open pull request lumen-demo/checkout-web number 102", exact: true }).filter({ visible: true }).first().click();
      const toShown = reader.getByRole("button", { name: "Back to LUM-3", exact: true });
      try {
        await toShown.waitFor({ timeout: 10_000 });
      } catch {
        const labels = await reader.getByRole("button", { name: /^Back to / }).evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")));
        throw new Error(`The pull request opened after Next active ticket does not go Back to LUM-3: ${JSON.stringify(labels)}`);
      }
      await titleIs("checkout-web#102", "On the pull request");
      const prBack = reader.getByRole("button", { name: "Back to ticket", exact: true }).filter({ visible: true }).first();
      if (await prBack.isVisible()) await prBack.click();
      else await toShown.click();
      await reader.getByRole("button", { name: /^LUM-3: .*Scroll to the top/ }).filter({ visible: true }).first().waitFor();
      await titleIs("LUM-3 · ", "Back from the pull request");
      if (await reader.getByRole("button", { name: "Back to Search", exact: true }).count() !== 1) throw new Error("Back from the pull request left a second copy of the ticket in the reader");
      await backToSearch.click();
    } else {
      const y = 24;
      await touch("touchStart", [{ x: 4, y }]);
      for (const x of [16, 32, 56, 80, 108]) {
        await touch("touchMove", [{ x, y }]);
      }
      await touch("touchEnd", []);
    }
    await reader.waitFor({ state: "hidden" });
    if (await search.filter({ visible: true }).first().inputValue() !== "LUM-4") throw new Error(`Back to ${name}'s drawer lost its Search`);
    await closeSearch.click();
    // Back and the edge swipe leave Resume on the ticket the reader moved to.
    await drawer.getByRole("button", { name: "Resume LUM-3", exact: true }).waitFor();
    await updates.waitFor();
    await untilAsync(unreadOn, "Unread still on after Back", 5000);
    await drawer.getByRole("button", { name: MARK_READ }).first().waitFor();
    if (!new URL(underlying).pathname.includes("/workspace/") || page.url() !== underlying || await updates.getAttribute("aria-selected") !== "true") {
      throw new Error(`Back from a switched ticket did not restore Updates over ${name}: ${underlying} -> ${page.url()}, selected=${await updates.getAttribute("aria-selected")}`);
    }
    if (name !== "Release notes") {
      // SWE-2401: a swipe left follows the ticket the reader moved to (LUM-3), not the one it opened.
      await swipeAt(250, 80, 300);
      await drawer.waitFor({ state: "hidden" });
      await page.waitForURL((target) => target.pathname.endsWith("/plugin/multica/surface/issue") && target.searchParams.get("param.identifier") === "LUM-3");
      await button(/^LUM-3: .*Scroll to the top/).waitFor();
      if (await button(/^LUM-4: .*Scroll to the top/).isVisible()) throw new Error("The swipe left showed the ticket the reader opened, not the one it moved to");
      const advancedDepth = await page.evaluate(() => history.length);
      await page.keyboard.press("Control+b");
      await drawer.getByRole("button", { name: "Resume LUM-3", exact: true }).click();
      await drawer.waitFor({ state: "hidden" });
      await button(/^LUM-3: .*Scroll to the top/).waitFor();
      if (await page.evaluate(() => history.length) !== advancedDepth) throw new Error("Resume after an advance pushed LUM-3 again");
      await page.goto(underlying);
      await showDrawer();
    }
  }
  // The reader's own stack (SWE-1662 review): a child ticket and a linked PR open on top of the ticket,
  // and Back walks down to it and then the Inbox; Escape in a picker or the chat sheet closes only that
  // layer; the ticket keeps Paseo's Open workspace, which leaves the drawer for that workspace.
  const checkout = join(home, "phone-inbox-workspaces", "Retry timeouts");
  if (!existsSync(join(checkout, ".git"))) {
    mkdirSync(checkout, { recursive: true });
    const git = (...args) => execFileSync("git", ["-C", checkout, "-c", "user.name=Dev", "-c", "user.email=dev@example.invalid", ...args]);
    git("init", "-q", "-b", "lum-1-retry-timeouts");
    writeFileSync(join(checkout, "README.md"), "# checkout-web\n");
    git("add", "README.md");
    git("commit", "-qm", "Initial commit");
    execFileSync(process.env.PASEO_DEV_BIN || "paseo", [
      "--host", fixtureHost, "workspace", "create", "--isolation", "local", "--path", checkout, "--title", "Retry timeouts", "--json",
    ], { encoding: "utf8" });
  }
  const stackUrl = page.url();
  await showDrawer();
  await find.click();
  await search.fill("LUM-1");
  await drawer.getByRole("button", { name: /^LUM-1: / }).click();
  await reader.getByRole("button", { name: /^LUM-1: .*Scroll to the top/ }).waitFor();
  const visibleIn = (locator) => locator.filter({ visible: true }).first();
  const properties = visibleIn(reader.getByRole("button", { name: "Show properties", exact: true }));
  await properties.scrollIntoViewIfNeeded();
  await properties.click();
  const status = visibleIn(reader.getByRole("button", { name: "Change status", exact: true }));
  await status.scrollIntoViewIfNeeded();
  await status.click();
  await visibleIn(page.getByRole("button", { name: "Set status Done", exact: true })).waitFor();
  await page.keyboard.press("Escape");
  await visibleIn(page.getByRole("button", { name: "Set status Done", exact: true })).waitFor({ state: "hidden" });
  await page.waitForTimeout(400);
  if (!(await reader.isVisible())) throw new Error("Escape in the status picker also closed the sidebar reader");
  const chat = visibleIn(reader.getByRole("button", { name: "Chat", exact: true }));
  let chatChecked = false;
  if (await chat.isVisible()) {
    await chat.click();
    await visibleIn(page.getByRole("button", { name: "Close chat", exact: true })).waitFor();
    await page.keyboard.press("Escape");
    await visibleIn(page.getByRole("button", { name: "Close chat", exact: true })).waitFor({ state: "hidden" });
    await page.waitForTimeout(400);
    if (!(await reader.isVisible())) throw new Error("Escape in the chat sheet also closed the sidebar reader");
    chatChecked = true;
  }
  const openWorkspace = visibleIn(reader.getByRole("button", { name: "Open workspace Retry timeouts", exact: true }));
  await openWorkspace.waitFor({ timeout: 15_000 });
  await visibleIn(reader.getByRole("button", { name: "Open sub-issue LUM-3", exact: true })).click();
  await reader.getByRole("button", { name: /^LUM-3: .*Scroll to the top/ }).waitFor();
  const prCard = visibleIn(reader.getByRole("button", { name: "Open pull request lumen-demo/checkout-web number 102", exact: true }));
  await prCard.click();
  const toLum3 = reader.getByRole("button", { name: "Back to LUM-3", exact: true });
  await toLum3.waitFor();
  await shoot(page, "phone-inbox-poc-sidebar-pr");
  if (page.url() !== stackUrl) throw new Error(`Opening a child ticket and its PR changed the underlying route: ${stackUrl} -> ${page.url()}`);
  await toLum3.click();
  await reader.getByRole("button", { name: /^LUM-3: .*Scroll to the top/ }).waitFor();
  await reader.getByRole("button", { name: "Back to LUM-1", exact: true }).click();
  await reader.getByRole("button", { name: /^LUM-1: .*Scroll to the top/ }).waitFor();
  await searchKept("LUM-1");
  await drawer.getByRole("tab", { name: "Show Needs me", exact: true }).or(drawer.getByRole("tab", { name: "Show Updates", exact: true })).first().waitFor();
  if (page.url() !== stackUrl) throw new Error("Back through the reader's stack changed the underlying route");
  await find.click();
  await search.fill("LUM-1");
  await drawer.getByRole("button", { name: /^LUM-1: / }).click();
  await openWorkspace.click();
  await reader.waitFor({ state: "hidden" });
  await page.getByText("Retry timeouts", { exact: true }).filter({ visible: true }).first().waitFor();
  if (page.url() === stackUrl || !new URL(page.url()).pathname.includes("/workspace/")) throw new Error(`Open workspace from the reader did not open the workspace: ${page.url()}`);
  console.log(`phone POC: reader Back walked PR -> LUM-3 -> LUM-1 -> Inbox on one route, Escape closed only the status picker${chatChecked ? " and the chat sheet" : " (no chat button in the reader)"}, and Open workspace left for the workspace`);
  await showDrawer();
  // The drawer opened again over the workspace finds the search it left from; Close ends it.
  if (await search.filter({ visible: true }).first().inputValue() !== "LUM-1") throw new Error("The drawer lost its Search after Open workspace");
  await closeSearch.click();
  await closeSearch.waitFor({ state: "hidden" });
  console.log("phone POC: one Back and the touch edge gesture restored the visible drawer over two workspaces, including scroll, tab and filter checks");
  await openIssues.click();
  await drawer.waitFor({ state: "hidden" });
  // Multica's home in the workspace: Issues, Projects and Pull requests, but no second Inbox or Search.
  await page.getByRole("button", { name: /^Pull requests, / }).filter({ visible: true }).first().waitFor();
  await page.getByRole("button", { name: /^(Show|Hide) projects$/ }).filter({ visible: true }).first().waitFor();
  if (await button(/^Inbox, \d+ unread$/).isVisible() || await button("Open Search").isVisible()) throw new Error("Multica's home repeated the sidebar's Inbox or Search");
  await page.getByRole("button", { name: "Issues", exact: true }).filter({ visible: true }).first().click();
  await boardReady(page);
  if (new URL(page.url()).searchParams.get("param.section") !== "board") throw new Error("Issues did not open its board in the workspace");
  await shoot(page, "phone-inbox-poc-sidebar-home");
  console.log("phone POC: the drawer is the Inbox alone, its toolbar and tabs fit 320 px, the scroll offset survived a ticket, and Issues led to Multica's home and board");

  // SWE-2401: cold links to the Inbox show Multica's home under Paseo's header "Multica", not "Inbox".
  const coldInboxList = new URL(inbox);
  coldInboxList.pathname = coldInboxList.pathname.replace(/surface\/board$/, "surface/issue");
  coldInboxList.search = new URLSearchParams({ "param.issueId": "", "param.scope": "inbox-list", "param.connection": "default" }).toString();
  for (const cold of [inbox, coldInboxList.href]) {
    await page.goto(cold);
    await page.getByRole("button", { name: /^Pull requests, / }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
    await expectSurfaceTitle(page, "Multica", `phone cold link ${new URL(cold).pathname.split("/").pop()}`);
  }
  console.log("phone POC: both cold Inbox links show Multica's home titled Multica");

  // SWE-2401: after the drawer switches connection, Resume and the left swipe bring back the ticket
  // from its own connection, one history entry each, with the comment drafted before the switch.
  await page.goto(`${url}settings`);
  await page.getByText("Plugins", { exact: true }).first().click();
  await page.getByText("multica", { exact: true }).first().click();
  await page.getByTestId("plugin-settings-tab-connections").click();
  await page.getByTestId("multica-connections").waitFor({ timeout: 30_000 });
  await fillSetting(page, "multica-connection-label", "Operations");
  await fillSetting(page, "multica-connection-profile", "ops");
  await pressIn(page, "multica-connection-add");
  await page.locator("[data-testid^=\"multica-connection-operations-\"]").first().waitFor({ timeout: 15_000 });
  await page.goto(inbox);
  await page.getByRole("button", { name: /^Pull requests, / }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
  await showDrawer();
  const operations = drawer.getByRole("button", { name: "Connection Operations", exact: true });
  await operations.waitFor({ timeout: 30_000 });
  const clearFilters = drawer.getByRole("button", { name: "Clear filters", exact: true });
  if (await clearFilters.isVisible()) await clearFilters.click();
  await drawerRow.click();
  await composer.waitFor();
  const draft = "Drafted on Lumen before the switch.";
  await composer.fill(draft);
  await back.click();
  await reader.waitFor({ state: "hidden" });
  await operations.click();
  await drawerRow.waitFor({ state: "hidden", timeout: 30_000 });
  if (!(await resume("LUM-12").isVisible())) throw new Error("Switching the drawer's connection dropped Resume LUM-12");
  const lumenTicket = (target) => target.pathname.endsWith("/plugin/multica/surface/issue") && target.searchParams.get("param.identifier") === "LUM-12" && (target.searchParams.get("param.connection") ?? "default") === "default";
  // Where in the history the page is (history.length can't tell a push from replacing a forward entry).
  const entryIndex = () => page.evaluate(() => navigation.currentEntry.index);
  const checkBack = async (how, before) => {
    await page.waitForURL(lumenTicket, { timeout: 15_000 });
    await button(/^LUM-12: .*Scroll to the top/).waitFor();
    if ((await entryIndex()) !== before + 1) throw new Error(`${how} after switching connection moved ${(await entryIndex()) - before} history entries`);
    if ((await composer.inputValue()) !== draft) throw new Error(`${how} after switching connection lost the draft: "${await composer.inputValue()}"`);
  };
  let before = await entryIndex();
  await showDrawer();
  await resume("LUM-12").click();
  await drawer.waitFor({ state: "hidden" });
  await checkBack("Resume", before);
  await page.goBack();
  await page.getByRole("button", { name: /^Pull requests, / }).filter({ visible: true }).first().waitFor();
  before = await entryIndex();
  await showDrawer();
  await page.waitForTimeout(800);
  await swipeAt(250, 80, 300);
  await drawer.waitFor({ state: "hidden" });
  await checkBack("The left swipe", before);
  await composer.fill("");
  await cdp.detach();
  console.log("phone POC: after switching the drawer to Operations, Resume and the left swipe each pushed Lumen's LUM-12 once, with its draft");
}

// Paseo's header title over a plugin screen.
async function expectSurfaceTitle(page, want, where) {
  const title = page.getByTestId("plugin-surface-title").filter({ visible: true }).first();
  let seen = null;
  for (let tries = 0; tries < 50; tries++) {
    seen = await title.innerText().catch(() => null);
    if (seen?.trim() === want) return;
    await page.waitForTimeout(200);
  }
  throw new Error(`${where}: Paseo's header says ${JSON.stringify(seen)}, not "${want}"`);
}

async function shootPriorityInbox(context, page) {
  await page.goto(`${url}settings`);
  await page.getByText("Sidebar", { exact: true }).first().click();
  await page.getByText("Default view", { exact: true }).first().click();
  await page.getByRole("menuitem", { name: "Multica", exact: true }).click();
  await page.goto(url);
  const drawer = page.getByTestId("multica-sidebar-inbox").filter({ visible: true }).first();
  const zone = drawer.getByTestId("priority-drop-zone");
  async function showDrawer() {
    const openMenu = page.getByRole("button", { name: "Open menu", exact: true }).filter({ visible: true }).first();
    await openMenu.or(zone).first().waitFor();
    if (await openMenu.isVisible()) await openMenu.click();
    await zone.waitFor();
  }
  await showDrawer();
  await zone.getByRole("heading", { name: "Priority · 0", exact: true }).waitFor();
  // The row's one trailing target (SWE-1677): a tap opens its actions, a drag adds it to Priority.
  const handle = drawer.getByRole("button", { name: /^Actions for Retry failed card payments/ }).first();
  // The drawer slides in and its tab row settles after the fonts load, moving the rows: drag only
  // once the grip and the drop zone have held still, and tell a moved grip from a lost drop.
  async function stableBox(locator) {
    let last = null;
    for (let tries = 0; tries < 40; tries++) {
      const box = await locator.boundingBox();
      if (box && last && ["x", "y", "width", "height"].every((key) => Math.abs(box[key] - last[key]) < 0.5)) return box;
      last = box;
      await page.waitForTimeout(150);
    }
    throw new Error(`${locator} never held still: ${JSON.stringify(last)}`);
  }
  await handle.click({ trial: true });
  const from = await stableBox(handle);
  const to = await stableBox(zone);
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 14 });
  await page.mouse.up();
  const dropped = await zone.getByRole("button", { name: /^Priority LUM-1:/ }).waitFor({ timeout: 5000 }).then(() => true, () => false);
  if (!dropped) {
    const after = { handle: await handle.boundingBox(), zone: await zone.boundingBox() };
    const moved = !after.handle || Math.abs(after.handle.y - from.y) > 0.5 || !after.zone || Math.abs(after.zone.y - to.y) > 0.5;
    throw new Error(`${moved ? "The layout moved under the mouse drag" : "The mouse drag reached Priority but was not added"}: ${JSON.stringify({ from, to, after })}`);
  }
  await zone.getByRole("button", { name: "Remove LUM-1 from Priority", exact: true }).click();
  await zone.getByRole("heading", { name: "Priority · 0", exact: true }).waitFor();
  await handle.click({ trial: true });
  const cdp = await context.newCDPSession(page);
  const touchFrom = await handle.boundingBox();
  const touchTo = await zone.boundingBox();
  const origin = { x: touchFrom.x + touchFrom.width / 2, y: touchFrom.y + touchFrom.height / 2 };
  const target = { x: touchTo.x + touchTo.width / 2, y: touchTo.y + touchTo.height / 2 };
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [origin] });
  for (let step = 1; step <= 14; step++) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{
      x: origin.x + (target.x - origin.x) * step / 14,
      y: origin.y + (target.y - origin.y) * step / 14,
    }] });
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await zone.getByRole("button", { name: /^Priority LUM-1:/ }).waitFor({ timeout: 5000 });
  await handle.waitFor({ state: "hidden" });
  await drawer.getByRole("button", { name: "Running", exact: true }).click();
  const running = drawer.getByRole("button", { name: /^Running LUM-/ }).first();
  await running.waitFor();
  const match = (await running.getAttribute("aria-label")).match(/^Running (LUM-\d+): (.*)$/);
  const second = match[1];
  await drawer.getByRole("button", { name: `Add ${match[2]} to Priority`, exact: true }).click();
  await zone.getByRole("heading", { name: "Priority · 2", exact: true }).waitFor();
  await drawer.getByRole("button", { name: new RegExp(`^Running ${second}:`) }).waitFor({ state: "hidden" });
  await shoot(page, "phone-priority-inbox");
  await page.waitForFunction(() => JSON.parse(localStorage.getItem("@paseo:plugin-device-settings:multica/priority-tickets") || "{}").values?.tickets?.length === 2);
  await page.reload();
  await showDrawer();
  await zone.getByRole("heading", { name: "Priority · 2", exact: true }).waitFor();
  await zone.getByRole("button", { name: /^Priority LUM-1:/ }).click();
  const firstUrl = page.url();
  const composer = page.getByRole("textbox", { name: "Comment", exact: true }).filter({ visible: true }).first();
  const send = page.getByRole("button", { name: "Send comment", exact: true }).filter({ visible: true }).first();
  commentControl({ fail: "before", times: 1 });
  await composer.fill("First priority response.");
  await send.click();
  const retry = page.getByRole("button", { name: "Retry sending", exact: true }).filter({ visible: true }).first();
  await retry.waitFor();
  await page.getByRole("button", { name: /^LUM-1: .*Scroll to the top/ }).waitFor();
  if (fakeComments("LUM-1").includes("First priority response.")) throw new Error("A failed priority reply was posted");
  await retry.click();
  await waitForComments("LUM-1", ["First priority response."], 15_000);
  await page.getByRole("button", { name: new RegExp(`^${second}: .*Scroll to the top`) }).waitFor({ timeout: 10000 });
  if (page.url() !== firstUrl) throw new Error("Priority advance added a Back step on the same host");
  await composer.fill("Second priority response.");
  await send.click();
  await waitForComments(second, ["Second priority response."], 15_000);
  await page.getByText("Priority is empty", { exact: true }).waitFor();
  const reader = page.getByTestId("multica-sidebar-ticket");
  await reader.getByRole("button", { name: "Back to Inbox", exact: true }).click();
  await reader.waitFor({ state: "hidden" });
  await zone.getByRole("heading", { name: "Priority · 0", exact: true }).waitFor();
  await drawer.getByRole("tab", { name: "Show Needs me", exact: true }).click();
  await drawer.getByRole("button", { name: /^Retry failed card payments.*, (un)?read$/ }).first().waitFor();
  console.log("phone Priority: dragged an Inbox ticket, added a running ticket, restored after reload, advanced on confirmed replies, and left the Inbox notification in place");
}

async function shootInboxHome(page, label, compact) {
  const row = page.getByRole("button", { name: /^Retry failed card payments.*, (un)?read$/ }).filter({ visible: true }).first();
  const ticket = page.getByRole("textbox", { name: "Comment", exact: true }).filter({ visible: true }).first();
  const list = async () => {
    await page.getByRole("button", { name: /, (un)?read$/ }).filter({ visible: true }).first().waitFor({ timeout: 15_000 });
    await ticket.waitFor({ state: "hidden", timeout: 15_000 });
  };

  await openMultica(page, compact);
  await list();
  const needsMe = page.getByRole("tab", { name: "Show Needs me", exact: true }).filter({ visible: true }).first();
  const first = await needsMe.boundingBox();
  await row.waitFor({ timeout: 15_000 });
  const item = await row.boundingBox();
  if (!first || !item || first.y > 180 || item.x > (compact ? 20 : 580) || (compact && item.width < 340)) {
    throw new Error(`${label}: Inbox is outside the upper-left content area or too narrow: ${JSON.stringify({ first, item })}`);
  }
  await settle(page);
  await shoot(page, `${label}-inbox-home`);
  await row.click();
  await page.getByText("Card declines caused by network blips", { exact: false }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
  await ticket.waitFor({ timeout: 15_000 });
  if (compact) await page.goBack();
  else await navTo(page, compact, /^Inbox, \d+ unread$/);
  await list();

  await navTo(page, compact, /^Issues/);
  await boardReady(page);
  if (await page.getByRole("button", { name: "My issues", exact: true }).count()) throw new Error("My issues is still in the navigation");
  await navTo(page, compact, /^Inbox, \d+ unread$/);
  await list();

  const legacy = new URL(page.url());
  legacy.search = new URLSearchParams({ "param.section": "board", "param.boardView": "mine", "param.entry": "mine" }).toString();
  await page.goto(legacy.href);
  await boardReady(page);
  await page.getByRole("button", { name: "View: All issues" }).filter({ visible: true }).first().click();
  await page.getByRole("menuitem", { name: "Show My work", exact: true }).filter({ visible: true }).first().click();
  await page.getByRole("button", { name: "View: My work" }).filter({ visible: true }).first().waitFor({ timeout: 15_000 });
  // A phone reached by a direct link has a Back button, so start the sidebar flow again.
  if (compact) {
    await page.goto(url);
    await passOnboarding(page, compact);
  }
  await openMultica(page, compact);
  await list();
  console.log(`${label}: first entry, notification ticket, return to list, Issues, legacy My issues link, and entry with saved My work verified`);
}

async function shootBoard(context, label, compact) {
  const page = await context.newPage();
  await openApp(page, compact);
  await openBoard(page, compact);
  if (compact) {
    await checkSwitcher(page, label, "board");
    await checkHeaderTargets(page, label);
    await checkPhoneTitles(page, label);
  } else {
    await checkBoardColumns(page, label);
    await checkCreateNote(page, label);
    await checkRailHighlight(page, label);
    // Last: it leaves the board on one project.
    await checkWideTitles(page, label);
  }
  await page.close();
}

// Wide layouts switch sections in place, and Paseo's title bar names the one shown (SWE-3026).
async function checkWideTitles(page, label) {
  // Paseo's own sidebar has a Search too, so every click is in the rail.
  const inRail = async (name) => {
    await page.getByTestId("multica-workspace-navigation").getByRole("button", { name }).filter({ visible: true }).first().click();
    await settle(page, 500);
  };
  const sections = [[/^Inbox, \d+ unread$/, "Inbox"], ["Open Search", "Search"], [/^Working, /, "Working"], [/^Agents$/, "Agents"], [/^Pull requests/, "Pull requests"], [/^Issues/, "Issues"]];
  for (const [entry, title] of sections) {
    await inRail(entry);
    await expectSurfaceTitle(page, title, `${label}: ${title} in the rail`);
    await shoot(page, `${label}-wide-title-${title.toLowerCase().replace(" ", "-")}`);
  }
  // A project is the board on that project.
  await page.getByRole("button", { name: "Choose project or folder", exact: true }).filter({ visible: true }).first().waitFor();
  await inRail(/^Inbox, \d+ unread$/);
  await inRail("Project Checkout revamp");
  await expectSurfaceTitle(page, "Issues", `${label}: a project in the rail`);
  await shoot(page, `${label}-wide-title-project`);
  await inRail(/^Issues/);
  // A ticket in place keeps the name of the section the rail highlights, and so does Back.
  await boardReady(page);
  await page.locator('[aria-label="Column Todo"]').getByRole("button", { name: /^LUM-\d+: / }).filter({ visible: true }).first().click();
  await page.getByRole("button", { name: "Back to board" }).waitFor({ timeout: 30_000 });
  await expectSurfaceTitle(page, "Issues", `${label}: a ticket opened from Issues`);
  await shoot(page, `${label}-wide-title-ticket`);
  await closeTicket(page, false);
  await expectSurfaceTitle(page, "Issues", `${label}: back from the ticket`);
  console.log(`${label}: ${sections.map(([, title]) => title).join(", ")} and a ticket from Issues are each named in Paseo's title bar`);
}

// A phone's status switcher row (issue #154): the tabs keep most of the row, the working chip is its
// avatar and a count. At 390 wide and again at 360.
async function switcherRow(page) {
  return page.evaluate(() => {
    const tabs = [...document.querySelectorAll("[role=tab]")].filter((el) => el.getBoundingClientRect().width > 0 && /, \d+$/.test(el.getAttribute("aria-label") ?? ""));
    if (!tabs.length) return null;
    let scroller = tabs[0].parentElement;
    while (scroller && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowX)) scroller = scroller.parentElement;
    const strip = scroller.getBoundingClientRect();
    const whole = tabs.filter((el) => {
      const r = el.getBoundingClientRect();
      return r.left >= strip.left - 1 && r.right <= strip.right + 1;
    });
    const chip = [...document.querySelectorAll("[role=button][aria-label]")].find((el) => /(working|waiting).*, show (them|all issues)$/.test(el.getAttribute("aria-label")) && el.getBoundingClientRect().width > 0);
    return { width: innerWidth, strip: Math.round(strip.width), whole: whole.map((el) => el.getAttribute("aria-label")), chip: chip ? Math.round(chip.getBoundingClientRect().width) : null, chipLabel: chip?.getAttribute("aria-label") ?? null };
  });
}

async function checkSwitcher(page, label, name) {
  const original = page.viewportSize();
  for (const [width, height, minStrip] of [[390, 844, 250], [360, 740, 220]]) {
    await page.setViewportSize({ width, height });
    await settle(page, 800);
    const row = await switcherRow(page);
    if (!row) throw new Error(`${label}: no status tabs on the ${name}`);
    if (row.chip !== null && row.chip > 64) throw new Error(`${label}: the working chip takes ${row.chip} px of the ${name}'s status row at ${width}: ${JSON.stringify(row)}`);
    if (row.strip < minStrip || row.whole.length < 2) throw new Error(`${label}: the ${name}'s status tabs get ${row.strip} px at ${width}, ${row.whole.length} whole: ${JSON.stringify(row)}`);
    console.log(`${label}: at ${width} wide the ${name}'s status tabs get ${row.strip} px (${row.whole.join(" | ")} whole), the chip ${row.chip ?? "none"} px (${row.chipLabel ?? "-"})`);
    await shoot(page, `${label}-${name}-switcher-${width}`);
  }
  await page.setViewportSize(original);
  await settle(page, 600);
}

// The phone board's controls (SWE-3030): each at least 44x44, in the viewport, clear of the others, and
// a tap anywhere in that box, its corners included, lands on it. Measured on the page, as a browser
// ignores hitSlop. A status tab scrolled out of its strip is only measured for size.
async function checkHeaderTargets(page, label) {
  const original = page.viewportSize();
  for (const [width, height] of [[390, 844], [360, 740], [320, 640]]) {
    await page.setViewportSize({ width, height });
    await settle(page, 800);
    const controls = await page.evaluate(() => {
      const shown = (el) => el.getBoundingClientRect().width > 0;
      const wanted = [/^Choose project or folder$/, /^View: /, /^Filter by assignee/, /(working|waiting).*, show (them|all issues)$/, /^New ticket in /];
      const buttons = [...document.querySelectorAll("[role=button][aria-label]")].filter(shown);
      const found = wanted.map((name) => buttons.find((el) => name.test(el.getAttribute("aria-label"))) ?? String(name));
      const missing = found.filter((el) => typeof el === "string");
      const tabs = [...document.querySelectorAll("[role=tab][aria-label]")].filter((el) => shown(el) && /, \d+$/.test(el.getAttribute("aria-label")));
      if (!tabs.length) missing.push("status tabs");
      if (missing.length) return { missing };
      let strip = tabs[0].parentElement;
      while (!/(auto|scroll)/.test(getComputedStyle(strip).overflowX)) strip = strip.parentElement;
      const clip = strip.getBoundingClientRect();
      const boxes = [...found, ...tabs].map((el) => {
        const { left, top, right, bottom, width, height } = el.getBoundingClientRect();
        const whole = !tabs.includes(el) || (left >= clip.left - 0.5 && right <= clip.right + 0.5);
        const points = [[(left + right) / 2, (top + bottom) / 2], [left + 2, top + 2], [right - 2, top + 2], [left + 2, bottom - 2], [right - 2, bottom - 2]];
        const misses = whole ? points.map(([x, y]) => document.elementFromPoint(x, y)).filter((hit) => !hit || !el.contains(hit)).map((hit) => hit?.closest("[aria-label]")?.getAttribute("aria-label") ?? "nothing") : [];
        return { name: el.getAttribute("aria-label"), left, top, right, bottom, width, height, whole, misses };
      });
      return { missing, boxes };
    });
    const fail = (what, detail) => {
      throw new Error(`${label}: board controls at ${width}: ${what}: ${JSON.stringify(detail)}`);
    };
    if (controls.missing.length) fail("not shown", controls.missing);
    const small = controls.boxes.filter((box) => box.width < 44 || box.height < 44);
    if (small.length) fail("under 44x44", small.map((box) => `${box.name} ${Math.round(box.width)}x${Math.round(box.height)}`));
    const whole = controls.boxes.filter((box) => box.whole);
    for (const box of whole) {
      if (box.left < -0.5 || box.right > width + 0.5) fail("off screen", box);
      if (box.misses.length) fail(`a tap on ${box.name} lands on`, box.misses);
      const over = whole.find((other) => other !== box && box.left + 0.5 < other.right && other.left + 0.5 < box.right && box.top + 0.5 < other.bottom && other.top + 0.5 < box.bottom);
      if (over) fail("overlap", [box, over]);
    }
    console.log(`${label}: at ${width} wide all ${controls.boxes.length} board controls are at least 44x44 and apart (${controls.boxes.map((box) => `${box.name} ${Math.round(box.width)}x${Math.round(box.height)}`).join(" | ")})`);
    if (width === 320) await shoot(page, `${label}-board-targets-320`);
  }
  await page.setViewportSize(original);
  await settle(page, 600);
}

// Each phone screen is titled by its section in Paseo's header bar (issue #154), not "Multica".
async function checkPhoneTitles(page, label) {
  const titled = async (title) =>
    page.waitForFunction((text) => [...document.querySelectorAll("div, span, h1, h2")].some((el) => {
      if (el.children.length || el.textContent.trim() !== text) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.top >= 0 && r.bottom <= 60;
    }), title, { timeout: 15_000 }).then(() => true, () => false);
  for (const [entry, title] of [[/^Inbox, \d+ unread$/, "Inbox"], [/^Working, /, "Working"], [/^Agents$/, "Agents"], [/^Pull requests/, "Pull requests"], [/^Issues/, "Issues"]]) {
    await navTo(page, true, entry);
    if (!(await titled(title))) {
      await shoot(page, `${label}-title-failed`);
      throw new Error(`${label}: the ${title} screen's header doesn't say "${title}"`);
    }
  }
  console.log(`${label}: Inbox, Working, Agents, Pull requests, and Issues each name themselves in the header`);
  await shoot(page, `${label}-title-issues`);
}

// The create form says that an agent assigned there starts at once, except in Backlog (issue #154).
async function checkCreateNote(page, label) {
  const note = page.getByText("Builder starts working on it when you create it.", { exact: true });
  for (const [column, shown] of [["Todo", true], ["Backlog", false]]) {
    await page.getByRole("button", { name: `New ticket in ${column}`, exact: true }).first().click();
    await page.getByLabel("Title", { exact: true }).waitFor({ timeout: 10_000 });
    await page.getByRole("button", { name: "Choose assignee" }).click();
    await page.getByRole("button", { name: "Builder", exact: true }).click();
    await settle(page, 400);
    const visible = await note.isVisible().catch(() => false);
    if (visible !== shown) throw new Error(`${label}: creating in ${column} with Builder ${shown ? "doesn't say" : "says"} that Builder starts`);
    if (shown) await shoot(page, `${label}-create-agent-starts`);
    await page.keyboard.press("Escape");
    await page.getByLabel("Title", { exact: true }).waitFor({ state: "hidden", timeout: 5000 });
  }
  console.log(`${label}: the create form says Builder starts in Todo, and nothing in Backlog`);
}

// With the chat panel open on the Inbox, the rail keeps Inbox selected (issue #154).
async function checkRailHighlight(page, label) {
  await navTo(page, false, /^Inbox, \d+ unread$/);
  await page.getByRole("button", { name: /, (un)?read$/ }).first().waitFor({ timeout: 30_000 });
  const headerChat = page.getByRole("button", { name: "Chat", exact: true }).filter({ visible: true }).last();
  await headerChat.click();
  await settle(page, 1000);
  const rows = await page.evaluate(() => {
    const bg = (re) => {
      const el = [...document.querySelectorAll("[role=button][aria-label]")].find((item) => re.test(item.getAttribute("aria-label")) && item.getBoundingClientRect().width > 0);
      return el ? getComputedStyle(el).backgroundColor : null;
    };
    return { inbox: bg(/^Inbox, \d+ unread$/), chat: bg(/^Chat, \d+ unread$/), working: bg(/^Working, /) };
  });
  await shoot(page, `${label}-rail-chat-open`);
  if (!rows.chat || !rows.inbox || rows.inbox === rows.chat || rows.chat !== rows.working) throw new Error(`${label}: with the chat panel open the rail highlights ${JSON.stringify(rows)}`);
  console.log(`${label}: with the chat panel open the rail keeps Inbox selected`);
  await headerChat.click();
  await settle(page, 600);
}

async function checkBoardColumns(page, label) {
  const fail = (what, detail) => {
    throw new Error(`${label}: ${what}: ${JSON.stringify(detail)}`);
  };
  await page.locator('[aria-label="Column Todo"]').waitFor({ timeout: 30_000 });
  await settle(page, 1500);
  const before = await columnState(page);
  const todo = before.columns.Todo;
  if (!todo || todo.scrollHeight <= todo.clientHeight) fail("Todo should have more cards than fit (FAKE_MULTICA_SCALE=500?)", todo);
  for (const [name, column] of Object.entries(before.columns)) if (column.bottom > before.innerHeight + 1) fail(`column ${name} runs past the window`, column);
  // The wheel over Todo scrolls Todo, and nothing else.
  const box = await page.locator('[aria-label="Column Todo"]').boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let i = 0; i < 6; i++) {
    await page.mouse.wheel(0, 400);
    await page.waitForTimeout(60);
  }
  await settle(page, 600);
  const after = await columnState(page);
  if (!(after.columns.Todo.top > 0)) fail("the wheel over Todo did not scroll Todo", after.columns.Todo);
  if (after.pageScroll !== before.pageScroll) fail("the wheel over Todo scrolled the board as a whole", { before: before.pageScroll, after: after.pageScroll });
  for (const [name, column] of Object.entries(after.columns)) {
    if (column.headerY !== before.columns[name].headerY) fail(`column ${name}'s header moved`, { before: before.columns[name].headerY, after: column.headerY });
    if (name !== "Todo" && column.top !== before.columns[name].top) fail(`column ${name} scrolled with Todo`, column);
    if (!column.plusShown) fail(`column ${name}'s + is off screen`, column);
  }
  console.log(`${label}: the wheel over Todo scrolled Todo alone (${after.columns.Todo.top} px); every header and + stayed put`);
  await shoot(page, `${label}-board-columns`);
  // Its end draws more cards (paging per column, idle fill).
  const drawn = after.columns.Todo.cards;
  for (let i = 0; i < 12; i++) {
    await page.mouse.wheel(0, 3000);
    await page.waitForTimeout(200);
  }
  await settle(page, 1000);
  const deeper = await columnState(page);
  if (!(deeper.columns.Todo.cards > drawn)) fail("scrolling to Todo's end drew no more cards", { drawn, now: deeper.columns.Todo.cards });
  console.log(`${label}: Todo drew more cards at its end (${drawn} -> ${deeper.columns.Todo.cards})`);
  // Back to a middle place, then a ticket and back: each column where it was.
  await page.evaluate(() => {
    const column = document.querySelector('[aria-label="Column Todo"]');
    const scrollers = [...column.querySelectorAll("*")].filter((el) => /(auto|scroll)/.test(getComputedStyle(el).overflowY));
    scrollers.sort((a, b) => b.scrollHeight - a.scrollHeight)[0].scrollTop = 900;
  });
  await settle(page, 600);
  const placed = await columnState(page);
  const card = await page.evaluate(() => {
    const column = document.querySelector('[aria-label="Column Todo"]');
    const cards = [...column.querySelectorAll("[role=button][aria-label]")].filter((el) => {
      const r = el.getBoundingClientRect();
      return /^[A-Z]+-\d+: /.test(el.getAttribute("aria-label")) && r.top > 150 && r.bottom < innerHeight - 20;
    });
    return cards[0]?.getAttribute("aria-label") ?? null;
  });
  if (!card) fail("no Todo card in view to open", placed.columns.Todo);
  await page.getByRole("button", { name: card, exact: true }).first().click();
  await page.getByRole("button", { name: "Back to board" }).waitFor({ timeout: 30_000 });
  await settle(page, 800);
  await page.getByRole("button", { name: "Back to board" }).click();
  await page.locator('[aria-label="Column Todo"]').waitFor({ timeout: 30_000 });
  await settle(page, 800);
  const back = await columnState(page);
  for (const [name, column] of Object.entries(back.columns)) {
    if (Math.abs(column.top - placed.columns[name].top) > 2) fail(`column ${name} lost its scroll after a ticket`, { before: placed.columns[name].top, after: column.top });
  }
  console.log(`${label}: back from ${card.split(":")[0]}, Todo was still at ${back.columns.Todo.top} px and the others where they were`);
  // The Inbox and back: the board was kept, scrolled as it was.
  await navTo(page, false, /^Inbox, \d+ unread$/);
  await page.getByRole("button", { name: /, (un)?read$/ }).first().waitFor({ timeout: 30_000 });
  await navTo(page, false, /^Issues/);
  await page.locator('[aria-label="Column Todo"]').waitFor({ timeout: 30_000 });
  await settle(page, 800);
  const again = await columnState(page);
  if (Math.abs(again.columns.Todo.top - placed.columns.Todo.top) > 2) fail("Todo lost its scroll after the Inbox", { before: placed.columns.Todo.top, after: again.columns.Todo.top });
  console.log(`${label}: after the Inbox, Todo was still at ${again.columns.Todo.top} px`);
  // The columns still scroll sideways together.
  const leftBefore = again.columns.Backlog.left;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(500, 0);
  await settle(page, 600);
  const sideways = await columnState(page);
  if (!(sideways.columns.Backlog.left < leftBefore)) fail("the columns did not scroll sideways", { before: leftBefore, after: sideways.columns.Backlog.left });
  console.log(`${label}: the columns scroll sideways (Backlog ${leftBefore} -> ${sideways.columns.Backlog.left})`);
}

// --only local-help (SWE-2524): the local agent tools on Connections and the routing of local agents'
// pushes on Notifications. On a Multica host (fresh, plain) it checks the tools are off, adds Local
// (Paseo) and checks them on, checks Notifications with it, then removes it again and checks
// Notifications says nothing is pushed for local agents; on a host without Multica (local-help-local) it
// checks the default local connection says so. On Notifications it checks each route against the
// switches: Only what needs me off pushes a routine finish, pushes off pushes nothing, a kind off
// names that switch; then Defaults puts them back. The disclosures open and close from the keyboard
// on desktop and by tap on a phone.
async function shootLocalHelp(context, label, compact) {
  const page = await context.newPage();
  await openApp(page, compact);
  await page.goto(`${url}settings`);
  await page.getByText("Plugins", { exact: true }).first().click();
  await page.getByText("multica", { exact: true }).first().click();
  await page.getByTestId("plugin-settings-tab-connections").click();
  const state = page.getByTestId("multica-local-tools-state");
  await state.waitFor({ timeout: 30_000 });
  const stateText = async (pattern) => {
    await state.getByText(pattern).first().waitFor({ timeout: 15_000 });
    return (await state.innerText()).replace(/\s+/g, " ");
  };
  const toggle = async (testId) => {
    const button = page.getByTestId(testId).getByRole("button").first();
    if (compact) await button.tap().catch(() => button.click());
    else {
      await button.focus();
      await page.keyboard.press("Enter");
    }
    await settle(page, 400);
  };
  // Paseo's plugin Details show where the plugin was installed from: a path on this machine. Keep it
  // out of the PNGs (the shots below never need it).
  const shootHere = async (name) => {
    await page.evaluate(() => {
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) if (/^\s*\/(home|Users|tmp|private)\//.test(node.nodeValue ?? "")) node.nodeValue = "/path/to/paseo-multica";
    });
    await shoot(page, name);
  };
  const defaultLocal = (await page.getByTestId("multica-connection-default").innerText()).includes("Local (Paseo)");
  await toggle("multica-local-tools-more");
  await page.getByTestId("multica-local-tools-scope").waitFor({ timeout: 10_000 });
  for (const tool of ["Set ticket status", "Add a note", "Create a ticket"]) await page.getByTestId("multica-local-tools").getByText(tool, { exact: true }).waitFor({ timeout: 5000 });
  if (defaultLocal) {
    console.log(`${label}: ${await stateText(/^On\. Multica isn't set up/)}`);
    await page.getByTestId("multica-local-tools").scrollIntoViewIfNeeded();
    await settle(page, 400);
    await shootHere(`${label}-local-help-connections-local`);
  } else {
    console.log(`${label}: ${await stateText(/^Off\. This host shows Multica only/)}`);
    await page.getByTestId("multica-local-tools").scrollIntoViewIfNeeded();
    await settle(page, 400);
    await shootHere(`${label}-local-help-connections-remote`);
    await pressIn(page, "multica-connection-local");
    console.log(`${label}: ${await stateText(/^On\. Local \(Paseo\) is saved/)}`);
    await page.getByTestId("multica-local-tools").scrollIntoViewIfNeeded();
    await settle(page, 400);
    await shootHere(`${label}-local-help-connections-mixed`);
  }
  await toggle("multica-local-tools-more");
  if (await page.getByTestId("multica-local-tools-scope").count()) throw new Error(`${label}: Hide didn't close the local tools' details`);

  const notifications = async () => {
    await page.getByTestId("plugin-settings-tab-notifications").click();
    await page.getByTestId("multica-push-routing").waitFor({ timeout: 30_000 });
  };
  await notifications();
  await page.getByTestId("multica-push-route-agent_waiting").waitFor({ timeout: 15_000 });
  if (await page.getByTestId("multica-push-routing-state").count()) throw new Error(`${label}: Notifications says local agents can't be pushed on a host with a local connection`);
  const route = (kind) => page.getByTestId(`multica-push-route-${kind}`);
  const expect = async (kind, pattern) => route(kind).getByText(pattern).first().waitFor({ timeout: 10_000 }).catch(async () => {
    throw new Error(`${label}: the ${kind} route says "${(await route(kind).innerText()).replace(/\s+/g, " ")}", expected ${pattern}`);
  });
  const flip = async (testId) => {
    await page.getByTestId(testId).getByRole("switch").first().click();
    await settle(page, 600);
  };
  await expect("agent_waiting", /^Pushed, under Agents waiting on you\./);
  await expect("task_failed", /^Pushed, under Failed runs\./);
  await expect("agent_comment", /^Not pushed while Only what needs me is on/);
  await toggle("multica-push-routing-more");
  await page.getByTestId("multica-push-routing").getByText("Missed one?", { exact: true }).waitFor({ timeout: 5000 });
  await page.getByTestId("multica-push-routing").scrollIntoViewIfNeeded();
  await settle(page, 400);
  await shootHere(`${label}-local-help-notifications`);
  await flip("multica-push-needs-me");
  await expect("agent_comment", /^Pushed, under Comments from agents\./);
  await flip("multica-push-task_failed");
  await expect("task_failed", /^Not pushed: Failed runs is off\./);
  await page.getByTestId("multica-push-routing").scrollIntoViewIfNeeded();
  await settle(page, 400);
  await shootHere(`${label}-local-help-notifications-changed`);
  await flip("multica-push-enabled");
  for (const kind of ["agent_waiting", "task_failed", "agent_comment"]) await expect(kind, /^Not pushed: notifications are off\./);
  await pressIn(page, "multica-push-defaults");
  await settle(page, 600);
  await expect("agent_waiting", /^Pushed/);
  await expect("agent_comment", /^Not pushed while Only what needs me is on/);
  console.log(`${label}: every route follows the switches, and Defaults puts them back`);
  if (!defaultLocal) {
    // Leave the host as it was (Edit, Remove, Confirm remove), then Notifications on a Multica-only
    // host: no routes, and a line saying nothing is pushed for local agents and where to add one.
    await page.getByTestId("plugin-settings-tab-connections").click();
    await page.getByTestId("multica-connections").waitFor({ timeout: 30_000 });
    await pressIn(page, "multica-connection-paseo");
    await pressIn(page, "multica-connection-remove-paseo");
    await pressIn(page, "multica-connection-remove-paseo");
    await stateText(/^Off\./);
    await notifications();
    const line = page.getByTestId("multica-push-routing-state");
    await line.getByText(/^Nothing is pushed for local agents: this host has no Local \(Paseo\) connection/).first().waitFor({ timeout: 15_000 });
    if (await page.getByTestId("multica-push-route-agent_waiting").count()) throw new Error(`${label}: Notifications shows local routes on a Multica-only host`);
    await page.getByTestId("multica-push-routing").scrollIntoViewIfNeeded();
    await settle(page, 400);
    await shootHere(`${label}-local-help-notifications-remote`);
    console.log(`${label}: ${(await line.innerText()).replace(/\s+/g, " ")}`);
  }
  await page.close();
}

async function shootConnections(context, label, compact) {
  const page = await context.newPage();
  await openApp(page, compact);
  await page.goto(`${url}settings`);
  await page.getByText("Plugins", { exact: true }).first().click();
  await page.getByText("multica", { exact: true }).first().click();
  await page.getByTestId("plugin-settings-tab-connections").click();
  await page.getByTestId("multica-connections").waitFor({ timeout: 30_000 });
  // Connections are saved on the host and outlive a daemon restart: start from none (Edit, Remove, Confirm remove).
  for (const id of await savedConnectionIds(page)) {
    await pressIn(page, `multica-connection-${id}`);
    await pressIn(page, `multica-connection-remove-${id}`);
    await pressIn(page, `multica-connection-remove-${id}`);
    await settle(page, 600);
  }
  // Item 3: the default connection is named after its workspace, not "Default".
  const defaultRow = page.getByTestId("multica-connection-default");
  await defaultRow.getByText("Lumen", { exact: true }).waitFor({ timeout: 15_000 });
  console.log(`${label}: the default connection's row is named "Lumen"`);
  // Item 4: neutral placeholders, so they don't look like the values just entered.
  for (const [id, expected] of [["multica-connection-label", "e.g. Staging"], ["multica-connection-profile", "e.g. staging"]]) {
    const field = page.getByTestId(id);
    const input = (await field.evaluate((el) => el.tagName === "INPUT" || el.tagName === "TEXTAREA")) ? field : field.locator("input, textarea").first();
    const placeholder = await input.getAttribute("placeholder");
    if (placeholder !== expected) throw new Error(`${label}: the ${id} placeholder is "${placeholder}", expected "${expected}"`);
  }
  await fillSetting(page, "multica-connection-label", "Operations");
  await fillSetting(page, "multica-connection-profile", "ops");
  await page.getByText("The profile's default").first().waitFor({ timeout: 10_000 }).catch(() => {});
  await settle(page, 1500);
  await shoot(page, `${label}-connections-form`);
  await pressIn(page, "multica-connection-add");
  await page.locator("[data-testid^=\"multica-connection-operations-\"]").first().waitFor({ timeout: 15_000 });
  await settle(page, 800);
  await shoot(page, `${label}-connections-settings`);

  // Item 4: the same name, then the same profile again: Add stays off and the hint says which.
  const addRow = page.getByTestId("multica-connection-add");
  const placeholderAfter = await page.getByTestId("multica-connection-label").locator("input, textarea").first().getAttribute("placeholder").catch(() => null);
  if (placeholderAfter !== null && placeholderAfter !== "e.g. Staging") throw new Error(`${label}: after Add the Name placeholder is "${placeholderAfter}"`);
  await fillSetting(page, "multica-connection-label", "Operations");
  await fillSetting(page, "multica-connection-profile", "ops");
  await addRow.getByText("A connection named Operations already exists. Pick another name.").waitFor({ timeout: 10_000 });
  await fillSetting(page, "multica-connection-label", "Ops again");
  await addRow.getByText("Profile ops is already added as Operations.").waitFor({ timeout: 10_000 });
  await settle(page, 400);
  await shoot(page, `${label}-connections-duplicate`);
  const disabled = await addRow.getByRole("button").first().evaluate((el) => el.getAttribute("aria-disabled") === "true" || el.hasAttribute("disabled"));
  if (!disabled) throw new Error(`${label}: Add is on for a duplicate profile`);
  console.log(`${label}: Add is off for a duplicate name and a duplicate profile, and the hint says which`);
  await fillSetting(page, "multica-connection-label", "");
  await fillSetting(page, "multica-connection-profile", "");

  // Item 3: Remove asks first; Edit renames; the default can be named.
  const opsId = (await savedConnectionIds(page)).find((id) => id.startsWith("operations-"));
  await pressIn(page, `multica-connection-${opsId}`);
  await page.getByTestId(`multica-connection-remove-${opsId}`).waitFor({ timeout: 10_000 });
  await settle(page, 400);
  await shoot(page, `${label}-connections-edit`);
  await pressIn(page, `multica-connection-remove-${opsId}`);
  await page.getByText("Confirm remove").first().waitFor({ timeout: 10_000 });
  await settle(page, 600);
  await shoot(page, `${label}-connections-confirm`);
  if ((await page.getByTestId(`multica-connection-remove-${opsId}`).count()) === 0) throw new Error(`${label}: Remove removed the connection on the first press`);
  await pressIn(page, `multica-connection-done-${opsId}`);
  await settle(page, 600);
  if (!(await savedConnectionIds(page)).includes(opsId)) throw new Error(`${label}: Done after a first Remove press removed the connection`);
  console.log(`${label}: Remove asks for a confirmation and Done keeps the connection`);
  await pressIn(page, `multica-connection-${opsId}`);
  await fillSetting(page, `multica-connection-name-${opsId}`, "Ops East");
  await pressIn(page, `multica-connection-save-${opsId}`);
  await page.getByTestId(`multica-connection-${opsId}`).getByText("Ops East", { exact: true }).waitFor({ timeout: 15_000 });
  await pressIn(page, `multica-connection-${opsId}`);
  await fillSetting(page, `multica-connection-name-${opsId}`, "Operations");
  await pressIn(page, `multica-connection-save-${opsId}`);
  await page.getByTestId(`multica-connection-${opsId}`).getByText("Operations", { exact: true }).waitFor({ timeout: 15_000 });
  console.log(`${label}: a connection can be renamed`);
  await pressIn(page, "multica-connection-default");
  await fillSetting(page, "multica-connection-name-default", "Home base");
  await pressIn(page, "multica-connection-save-default");
  await page.getByTestId("multica-connection-default").getByText("Home base", { exact: true }).waitFor({ timeout: 15_000 });
  await settle(page, 400);
  await shoot(page, `${label}-connections-default-named`);
  // Emptying the name goes back to the workspace's.
  await pressIn(page, "multica-connection-default");
  await fillSetting(page, "multica-connection-name-default", "");
  await pressIn(page, "multica-connection-save-default");
  await page.getByTestId("multica-connection-default").getByText("Lumen", { exact: true }).waitFor({ timeout: 15_000 });
  console.log(`${label}: the default connection can be named, and goes back to "Lumen"`);

  await page.goto(url);
  await passOnboarding(page, compact);
  await openMultica(page, compact);
  if (compact) await phoneNavigation(page);
  const operations = page.getByRole("button", { name: "Connection Operations", exact: true }).first();
  await operations.waitFor({ timeout: 30_000 });
  await page.getByRole("button", { name: "Connection Lumen", exact: true }).first().waitFor({ timeout: 15_000 });
  if (compact) {
    await checkChipTap(page, "Connection Operations", label);
    await checkChipTap(page, "Connection Lumen", label);
  }
  await navTo(page, compact, /^Inbox, \d+ unread$/);
  await page.getByRole("button", { name: /, (un)?read$/ }).first().waitFor({ timeout: 30_000 });
  await settle(page, 1000);
  if (compact) {
    await phoneHomeFromInbox(page);
    await shoot(page, `${label}-connections-switcher`);
    await operations.click();
    await settle(page, 800);
    await shoot(page, `${label}-connections-switched`);
    await navTo(page, compact, /^Issues/);
  } else {
    await shoot(page, `${label}-connections-switcher`);
    await operations.click();
    await page.getByText("Page the on-call when the billing", { exact: false }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
    await settle(page, 1000);
    await shoot(page, `${label}-connections-switched`);
    await navTo(page, compact, /^Issues/);
  }
  await page.getByText("OPS-", { exact: false }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
  await settle(page, 1200);
  await shoot(page, `${label}-connections-board`);
  await page.close();
}

// The local connection (issue #88): Paseo workspaces as tickets, from `dev-daemon.sh seed-local`. LW-1 has
// a finished agent with two turns, LW-2 a running one, LW-3 a failed one.
async function shootLocal(context, label, compact) {
  const page = await context.newPage();
  await openApp(page, compact);
  await page.goto(`${url}settings`);
  await page.getByText("Plugins", { exact: true }).first().click();
  await page.getByText("multica", { exact: true }).first().click();
  await page.getByTestId("plugin-settings-tab-connections").click();
  await page.getByTestId("multica-connections").waitFor({ timeout: 30_000 });
  const add = page.getByTestId("multica-connection-local");
  if (await add.isVisible({ timeout: 10_000 }).catch(() => false)) {
    await settle(page, 600);
    await shoot(page, `${label}-local-settings`);
    await add.getByRole("button").first().click().catch(() => add.click());
    await page.getByTestId("multica-connection-paseo").waitFor({ timeout: 15_000 });
  }
  await page.goto(url);
  await passOnboarding(page, compact);
  await openMultica(page, compact);
  if (compact) await phoneNavigation(page);
  const local = page.getByRole("button", { name: "Connection Local", exact: true }).first();
  await local.waitFor({ timeout: 30_000 });
  if (compact) {
    for (let i = 0; i < 3 && !(await local.isVisible().catch(() => false)); i++) {
      await page.goBack();
      await settle(page, 600);
    }
  }
  await local.click();
  await settle(page, 800);
  await navTo(page, compact, /^Issues/);
  await page.getByText("LW-", { exact: false }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
  await settle(page, 1500);
  await shoot(page, `${label}-local-board`);
  // Issue #154: the waiting and working chip ("1 waiting · 2 working") left the status tabs about one
  // name; on a phone it is the avatar, a warning dot and the count.
  if (compact) await checkSwitcher(page, label, "local-board");
  // A phone shows one column at a time; LW-1 is In Review.
  if (compact) {
    await page.getByRole("tab", { name: /^In Review, \d+$/ }).first().click();
    await settle(page, 800);
    await shoot(page, `${label}-local-board-review`);
  }
  await openTicket(page, /^LW-1: /, "A 429 now waits");
  await shoot(page, `${label}-local-ticket`);
  const transcript = page.getByRole("button", { name: "Show transcript of Fake agent's run", exact: true }).last();
  await transcript.scrollIntoViewIfNeeded();
  await transcript.click();
  await page.getByText("npm test -- payment-client", { exact: false }).first().waitFor({ timeout: 15_000 });
  await page.getByText("npm test -- payment-client", { exact: false }).first().evaluate((el) => el.scrollIntoView({ block: "center" }));
  await settle(page, 800);
  await shoot(page, `${label}-local-ticket-run`);
  await closeTicket(page, compact);
  if (compact) await page.getByRole("tab", { name: /^In Progress, \d+$/ }).first().click();
  await openTicket(page, /^LW-2: /, "Make the settings pages follow the dark theme");
  await settle(page, 1000);
  await shoot(page, `${label}-local-ticket-running`);
  await page.close();
}

// Writes on a local connection (issue #89), on a host without Multica (start the dev daemon with
// PASEO_DEV_NO_MULTICA=1, then `seed-local`): the default connection is the local one with no setup.
// Creates a draft, assigns it (a worktree workspace and an agent start), sends three comments while
// the agent's turn runs (they queue, in order, once each), stops the turn, edits the fields and
// archives the ticket. A fresh daemon per size.
function agentControl(value) {
  const path = join(home, "fake-agent", "control.json");
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(value ?? {}));
}

async function propertiesShown(page, compact) {
  if (!compact) return;
  const show = page.getByRole("button", { name: "Show properties", exact: true });
  if (await show.isVisible().catch(() => false)) await show.click();
  await settle(page, 300);
}

async function shootLocalWrite(context, label, compact) {
  const page = await context.newPage();
  await openApp(page, compact);
  await page.goto(`${url}settings`);
  await page.getByText("Plugins", { exact: true }).first().click();
  await page.getByText("multica", { exact: true }).first().click();
  await page.getByTestId("plugin-settings-tab-connections").click();
  await page.getByText("Default · Local (Paseo)", { exact: true }).waitFor({ timeout: 30_000 });
  if ((await page.getByTestId("multica-connection-local").count()) !== 0) throw new Error("offered to add a local connection while the default is local");
  await settle(page, 500);
  await shoot(page, `${label}-local-default-settings`);
  await page.goto(url);
  await passOnboarding(page, compact);
  await openMultica(page, compact);
  // Multica opens on the Inbox (SWE-1661): the board is under Issues.
  await navTo(page, compact, /^Issues/);
  await page.getByText("LW-", { exact: false }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
  await settle(page, 1000);

  // A draft: written by hand in a project, no agent yet.
  if (compact) await page.getByRole("tab", { name: /^Todo, \d+$/ }).first().click();
  await page.getByRole("button", { name: "New ticket in Todo" }).first().click();
  await page.getByLabel("Title", { exact: true }).waitFor({ timeout: 5000 });
  if ((await page.getByText("Agent writes it", { exact: true }).count()) !== 0) throw new Error("Quick Create showed on a local connection");
  await page.getByLabel("Title", { exact: true }).fill("Speed up the product page");
  await page.getByLabel("Description", { exact: true }).fill("The product page takes 3 s to render on a phone. Render the first screen on the server.");
  await page.getByRole("button", { name: "Choose project", exact: true }).click();
  await page.getByRole("button", { name: "lumen-web", exact: true }).last().click();
  await page.getByRole("button", { name: "Choose priority" }).click();
  await page.getByRole("button", { name: "High", exact: true }).click();
  await settle(page, 300);
  await shoot(page, `${label}-local-create`);
  await page.getByRole("button", { name: /^Create(?! another)/ }).click();
  await page.getByText("None yet: assign an agent to start it", { exact: false }).first().waitFor({ timeout: 20_000 }).catch(async () => {
    await propertiesShown(page, compact);
    await page.getByText("None yet: assign an agent to start it", { exact: false }).first().waitFor({ timeout: 10_000 });
  });
  await settle(page, 800);
  await shoot(page, `${label}-local-draft`);

  // Assign: the workspace and its agent start; each turn runs 30 s so comments queue behind it.
  agentControl({ delayMs: 30_000 });
  await propertiesShown(page, compact);
  await page.getByRole("button", { name: "Change assignee" }).first().click();
  await page.getByRole("button", { name: "Fake agent · Echo 1", exact: true }).first().click();
  await page.getByLabel("Fake agent is working").first().waitFor({ timeout: 30_000 });
  await settle(page, 800);
  const box = page.getByRole("textbox", { name: "Comment", exact: true });
  const send = page.getByRole("button", { name: "Send comment", exact: true });
  const texts = [1, 2, 3].map((n) => `Also check the image sizes (${n} of 3)`);
  const started = Date.now();
  for (const text of texts) {
    await box.fill(text);
    await send.click();
  }
  await page.getByText("Queued · Fake agent ", { exact: false }).first().waitFor({ timeout: 20_000 });
  await toLatest(page);
  await settle(page, 800);
  const order = await page.getByText(/^Also check the image sizes \(\d of 3\)$/).allTextContents();
  console.log(`${label}: three comments during a running turn, queued after ${Date.now() - started} ms, shown in order: ${JSON.stringify(order)}`);
  if (JSON.stringify(order) !== JSON.stringify(texts)) throw new Error(`queued comments out of order or repeated: ${JSON.stringify(order)}`);
  if ((await page.getByLabel("Fake agent is working").count()) === 0) throw new Error("a comment interrupted the running turn");
  await shoot(page, `${label}-local-queued`);

  // Stop: the turn ends as stopped, and the queued comments go on (as Multica's queued runs do).
  agentControl({});
  await page.getByRole("button", { name: "Stop run", exact: true }).first().click();
  await page.getByRole("button", { name: "Confirm stop run" }).click();
  await page.getByText("Stopped Fake agent's run.", { exact: false }).first().waitFor({ timeout: 20_000 });
  await page.getByText("Done: Also check the image sizes", { exact: false }).filter({ visible: true }).first().waitFor({ timeout: 40_000 });
  await settle(page, 1500);
  await page.getByText(/run stopped|stopped/i).first().evaluate((el) => el.scrollIntoView({ block: "center" })).catch(() => {});
  await settle(page, 500);
  await shoot(page, `${label}-local-stopped`);

  // Fields: priority, a label, Blocked by hand and back to Automatic, then the title.
  await propertiesShown(page, compact);
  await page.getByRole("button", { name: "Change priority" }).first().click();
  await page.getByRole("button", { name: "Low", exact: true }).first().click();
  await settle(page, 600);
  await page.getByRole("button", { name: "Change labels" }).first().click();
  await page.getByRole("button", { name: "design", exact: true }).first().click();
  await settle(page, 600);
  await page.getByRole("button", { name: /^Close labels editor/ }).first().click().catch(() => {});
  await page.getByRole("button", { name: "Change status" }).first().click();
  await page.getByRole("button", { name: "Set status Blocked" }).first().click();
  await page.getByText("Blocked", { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 10_000 });
  await page.getByRole("button", { name: "Change status" }).first().click();
  await page.getByRole("button", { name: "Set status Automatic" }).first().click();
  await page.getByRole("button", { name: "Edit title and description" }).first().click();
  await page.getByLabel("Ticket title", { exact: true }).fill("Speed up the product page with server rendering");
  await page.getByRole("button", { name: "Save title and description" }).click();
  const renamed = page.getByText("Speed up the product page with server rendering", { exact: true }).filter({ visible: true }).first();
  await renamed.waitFor({ timeout: 15_000 });
  await renamed.scrollIntoViewIfNeeded();
  await settle(page, 1200);
  await shoot(page, `${label}-local-edited`);

  // Archive: the workspace goes, the ticket stays on the board as Done.
  await propertiesShown(page, compact);
  await page.getByRole("button", { name: "Archive workspace", exact: true }).first().click();
  await page.getByRole("button", { name: "Confirm archive workspace" }).click();
  await page.getByText("Archived", { exact: true }).first().waitFor({ timeout: 20_000 }).catch(() => {});
  await settle(page, 800);
  await closeTicket(page, compact);
  if (compact) await page.getByRole("tab", { name: /^Done, \d+$/ }).first().click();
  else {
    const done = page.getByLabel("Show done issues");
    if (!(await done.isChecked().catch(() => true))) await done.check();
  }
  const card = page.getByText("Speed up the product page with server rendering", { exact: false }).filter({ visible: true }).first();
  await card.waitFor({ timeout: 20_000 });
  await card.scrollIntoViewIfNeeded().catch(() => {});
  await settle(page, 1200);
  await shoot(page, `${label}-local-archived`);
  await page.close();
}

// An agent waiting on you (issue #96), on a host without Multica after `seed-local`: "Rotate the API
// keys" asks a permission and waits. It shows "Waiting on you" on its board card, first in the Working
// list, on its inbox row and in the ticket's header; after Allow (the fake agent then keeps working
// for a few seconds) it is working again within a moment. A fresh daemon per size.
async function shootLocalWaiting(context, label, compact) {
  const page = await context.newPage();
  const title = "Rotate the API keys";
  const visible = (text) => page.getByText(text, { exact: true }).filter({ visible: true }).first();
  await openApp(page, compact);
  await openMultica(page, compact);
  await navTo(page, compact, /^Issues/);
  if (compact) await page.getByRole("tab", { name: /^In Progress, \d+$/ }).first().click();
  const card = page.getByRole("button", { name: new RegExp(`: ${title}$`) }).filter({ visible: true }).first();
  await card.waitFor({ timeout: 30_000 });
  await card.getByText("Waiting on you", { exact: true }).waitFor({ timeout: 30_000 });
  const chip = page.getByRole("button", { name: /^\d+ waiting( · \d+ working)?, show them$/ }).filter({ visible: true }).first();
  await chip.waitFor({ timeout: 10_000 });
  console.log(`${label}: board card waits on you; the chip says "${await chip.getAttribute("aria-label")}"`);
  await settle(page, 1200);
  await shoot(page, `${label}-local-waiting-board`);

  // The Working list: the waiting ticket first, under its own heading.
  await navTo(page, compact, /^Working, /);
  const heading = visible("Waiting on you");
  await heading.waitFor({ timeout: 20_000 });
  const rows = await page.getByRole("button", { name: /^[A-Z]+-\d+: / }).filter({ visible: true }).evaluateAll((items) => items.map((item) => item.getAttribute("aria-label")));
  console.log(`${label}: Working list ${JSON.stringify(rows)}`);
  if (!rows[0]?.endsWith(`: ${title}`)) throw new Error("the waiting ticket isn't first in the Working list");
  const rail = await page.getByRole("button", { name: /^Working, / }).first().getAttribute("aria-label").catch(() => null);
  if (rail) console.log(`${label}: rail says "${rail}"`);
  await settle(page, 800);
  await shoot(page, `${label}-local-waiting-working`);

  // Agents: a row per provider and model, under the provider; the one asking says so.
  await navTo(page, compact, /^Agents/);
  await visible("waiting on you").waitFor({ timeout: 20_000 });
  await settle(page, 800);
  await shoot(page, `${label}-local-waiting-agents`);

  // The inbox row.
  await navTo(page, compact, /^Inbox, /);
  const row = page.getByRole("button", { name: new RegExp(`^${title}, (un)?read$`) }).filter({ visible: true }).first();
  await row.waitFor({ timeout: 30_000 });
  await row.getByText("Waiting on you", { exact: true }).waitFor({ timeout: 10_000 });
  await settle(page, 1000);
  await shoot(page, `${label}-local-waiting-inbox`);

  // The ticket: its header says so; Allow, and it is working again.
  await row.click();
  const waitingChip = page.getByLabel("Fake agent is waiting on you", { exact: true }).filter({ visible: true }).first();
  await waitingChip.waitFor({ timeout: 30_000 });
  const allow = page.getByRole("button", { name: "Allow Run ./scripts/rotate-keys --env staging", exact: true }).filter({ visible: true }).first();
  await allow.waitFor({ timeout: 30_000 });
  // The thread waits too (issue #157): the run row is still and says so, the line under the comment
  // says the agent waits for your permission, nothing in it says working, and no time ticks.
  const waitingRow = page.getByLabel("Fake agent is waiting on you", { exact: true }).filter({ visible: true }).last();
  await page.getByLabel("Fake agent is waiting for your permission", { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 10_000 });
  if ((await page.getByLabel("Fake agent is waiting on you", { exact: true }).filter({ visible: true }).count()) < 2) throw new Error("the run row doesn't say the agent waits on you");
  for (const working of ["Fake agent is working on this", "Fake agent is working"]) {
    if (await page.getByLabel(working, { exact: true }).filter({ visible: true }).count()) throw new Error(`the thread says "${working}" while the agent waits on you`);
  }
  const rowText = await waitingRow.innerText();
  await page.waitForTimeout(2500);
  if ((await waitingRow.innerText()) !== rowText) throw new Error(`the waiting run row changed: ${JSON.stringify(rowText)} then ${JSON.stringify(await waitingRow.innerText())}`);
  if (/\d+s\b/.test(rowText)) throw new Error(`the waiting run row shows a time: ${JSON.stringify(rowText)}`);
  await settle(page, 1000);
  await shoot(page, `${label}-local-waiting-ticket`);
  // The execution log's row, with the properties shown: when the run started, and that it waits.
  await page.getByRole("button", { name: "Show properties" }).filter({ visible: true }).first().click();
  const logRow = page.getByLabel(/, Fake agent, waiting on you$/).filter({ visible: true }).first();
  await logRow.waitFor({ timeout: 5_000 });
  const logText = (await logRow.innerText()).replace(/\s+/g, " ");
  if (!/\d{1,2}:\d{2}.* · Waiting on you$/.test(logText)) throw new Error(`the waiting run's execution log row reads ${JSON.stringify(logText)}`);
  await logRow.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await settle(page, 600);
  await shoot(page, `${label}-local-waiting-log`);
  await page.getByRole("button", { name: "Hide properties" }).filter({ visible: true }).first().click();
  console.log(`${label}: the thread's run row, the line under the comment and the execution log (${JSON.stringify(logText)}) wait, still`);
  agentControl({ delayMs: 15_000 });
  try {
    const clicked = Date.now();
    await allow.click();
    await waitingChip.waitFor({ state: "hidden", timeout: 5000 });
    const latency = Date.now() - clicked;
    console.log(`${label}: allowed; "waiting on you" left the header ${latency} ms later`);
    if (latency > 2500) throw new Error(`the header still said waiting after ${latency} ms`);
    await page.getByLabel("Fake agent is working", { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 5_000 });
    await settle(page, 300);
    await shoot(page, `${label}-local-waiting-allowed`);
    // The agent runs its tool call now (15 s): the Working list has it as working, no waiting group.
    await navTo(page, compact, /^Working, /);
    const working = page.getByRole("button", { name: new RegExp(`: ${title}$`) }).filter({ visible: true }).first();
    await working.getByText("Working", { exact: true }).first().waitFor({ timeout: 5000 });
    if (await visible("Waiting on you").isVisible().catch(() => false)) throw new Error("the Working list still has a waiting group");
    console.log(`${label}: the Working list has it working ${Date.now() - clicked} ms after Allow`);
    // Past the "Allowed" toast.
    await settle(page, 4000);
    await shoot(page, `${label}-local-waiting-working-again`);
  } finally {
    agentControl({});
  }
  await page.close();
}

// Chat on a local connection (issue #106, --only local-chat), on a host without Multica after
// `seed-local` (a fresh daemon per size): the seeded chats (read, one unread reply, one still replying)
// listed, Stop on the one replying, New chat in a project with the grouped picker, two messages during
// a running turn answered in order once each (and how long after its turn ended each reply showed), a
// failed turn, a reload mid-send, Allow and Deny on permission cards (the request also in the inbox),
// no Copy link, Make this a ticket, a daemon restart keeping every chat, and no chat on the board, the
// inbox or Working as a ticket. With --second-home (a Multica fake) it instead shoots the chat list
// merged across both hosts.
const SEEDED_CHATS = ["How do I run the checkout tests locally?", "Draft release notes for the retry change.", "Compare the two plans for the router upgrade."];
const chatRowName = (text, rest = "") => new RegExp(`^Chat ${(text.length > 30 ? text.slice(0, 29) : text).replace(/[.?*+()[\]]/g, "\\$&")}.* with Fake agent${rest}`);

// The chat agent (a background agent) whose first message starts with `text`, and its conversation
// as "user: …" / "assistant: …" lines, oldest first.
async function localChatLines(client, text) {
  const { entries } = await client.agents.list({ includeBackground: true, page: { limit: 200 } });
  for (const { agent } of entries) {
    if (!agent.metadata?.["multica.chat"]) continue;
    const page = await client.agents.ref(agent.id).timeline.refetch({ direction: "tail", limit: 400 });
    const lines = page.entries.filter((entry) => entry.item.type === "user_message" || entry.item.type === "assistant_message").map((entry) => ({ line: `${entry.item.type === "user_message" ? "user" : "assistant"}: ${entry.item.text ?? ""}`, at: Date.parse(entry.timestamp) }));
    if (lines[0]?.line.startsWith(`user: ${text}`)) return { agent, lines };
  }
  return { agent: null, lines: [] };
}

async function waitForLocalChat(client, text, check, what, ms = 40_000) {
  const deadline = Date.now() + ms;
  for (;;) {
    const found = await localChatLines(client, text);
    if (check(found.lines.map((entry) => entry.line))) return found;
    if (Date.now() > deadline) throw new Error(`${what}: got ${JSON.stringify(found.lines.map((entry) => entry.line))}`);
    await new Promise((done) => setTimeout(done, 300));
  }
}

// Each of `texts` sent once, in this order, each followed by its own reply.
function answeredInOrder(texts) {
  return (lines) => {
    const mine = lines.filter((line) => texts.some((text) => line === `user: ${text}`));
    if (JSON.stringify(mine) !== JSON.stringify(texts.map((text) => `user: ${text}`))) return false;
    return texts.every((text) => {
      const at = lines.indexOf(`user: ${text}`);
      return lines[at + 1]?.startsWith("assistant: ");
    });
  };
}

// No chat on the board, in Working or in the inbox (other than a permission row) as a ticket.
async function noChatAsTicket(page, compact, label, titles) {
  const seen = async (where) => {
    for (const title of titles) {
      const hit = page.getByText(title.slice(0, 25), { exact: false }).filter({ visible: true });
      if (await hit.count()) {
        const inChat = await hit.first().evaluate((el) => Boolean(el.closest("[aria-label^='Chat '], [aria-label='Message']")));
        if (!inChat) throw new Error(`a chat ("${title}") showed on ${where}`);
      }
    }
  };
  await navTo(page, compact, /^Issues/);
  const card = page.getByRole("button", { name: /^[A-Z]+-\d+: / });
  await card.filter({ visible: true }).first().waitFor({ timeout: 30_000 });
  await settle(page, 800);
  const cards = new Set(await card.evaluateAll((items) => items.map((item) => item.getAttribute("aria-label"))));
  // A phone shows one column at a time.
  if (compact) {
    const tabs = page.getByRole("tab", { name: /, \d+$/ });
    for (let i = 0; i < (await tabs.count()); i++) {
      await tabs.nth(i).click();
      await settle(page, 400);
      for (const name of await card.evaluateAll((items) => items.map((item) => item.getAttribute("aria-label")))) cards.add(name);
    }
  }
  if ([...cards].some((name) => titles.some((title) => name.includes(title.slice(0, 20))))) throw new Error(`a chat is a card: ${JSON.stringify([...cards])}`);
  if (!compact) await seen("the board");
  await navTo(page, compact, /^Working, /);
  await settle(page, 800);
  const working = await page.getByRole("button", { name: /^[A-Z]+-\d+: / }).filter({ visible: true }).evaluateAll((items) => items.map((item) => item.getAttribute("aria-label")));
  if (working.some((name) => titles.some((title) => name.includes(title.slice(0, 20))))) throw new Error(`a chat is in Working: ${JSON.stringify(working)}`);
  await navTo(page, compact, /^Inbox, /);
  await settle(page, 800);
  const rows = await page.getByRole("button", { name: /, (un)?read$/ }).filter({ visible: true }).evaluateAll((items) => items.map((item) => item.getAttribute("aria-label")));
  if (rows.some((name) => titles.some((title) => name.startsWith(title.slice(0, 20))))) throw new Error(`a chat is an inbox row: ${JSON.stringify(rows)}`);
  console.log(`${label}: no chat on the board (${cards.size} cards), in Working (${working.length}) or the inbox (${rows.length} rows)`);
  return [...cards];
}

function restartLocalDaemon() {
  const port = readFileSync(join(home, "port"), "utf8").trim();
  const env = { ...process.env, PASEO_DEV_HOME: home, PASEO_DEV_PORT: port, PASEO_DEV_NO_MULTICA: "1", KEEP_STATE: "1" };
  execFileSync(join(repo, "scripts", "dev-daemon.sh"), ["stop"], { stdio: "ignore", env });
  execFileSync(join(repo, "scripts", "dev-daemon.sh"), ["start"], { stdio: "ignore", env });
  // Brings the harness's fake agent provider back (and adds nothing: the seed is idempotent).
  execFileSync(join(repo, "scripts", "dev-daemon.sh"), ["seed-local"], { stdio: "ignore", env });
}

async function shootLocalChatHosts(context, label, compact) {
  const page = await context.newPage();
  await openApp(page, compact);
  await addSecondHost(page, compact);
  await openMultica(page, compact).catch(() => {});
  await openChatSection(page, compact);
  const local = page.getByRole("button", { name: chatRowName(SEEDED_CHATS[0]) }).first();
  await local.waitFor({ timeout: 30_000 });
  await page.getByRole("button", { name: /^Chat What to check in a payments PR with Reviewer/ }).first().waitFor({ timeout: 30_000 });
  await settle(page, 800);
  await shoot(page, `${label}-local-chat-hosts`);
  await page.getByRole("button", { name: /^Chat What to check in a payments PR with Reviewer/ }).first().click();
  await page.getByText("Amounts", { exact: false }).filter({ visible: true }).first().waitFor({ timeout: 15_000 });
  console.log(`${label}: the local host's chats and the Multica host's in one list; a Multica chat opened from it`);
  await page.close();
}

async function shootLocalChat(context, label, compact) {
  if (secondHome) return shootLocalChatHosts(context, label, compact);
  const page = await context.newPage();
  const client = await localClient();
  const visible = (text, exact = true) => page.getByText(text, { exact }).filter({ visible: true }).first();
  const box = page.getByRole("textbox", { name: "Message", exact: true }).filter({ visible: true }).first();
  const send = page.getByRole("button", { name: "Send message", exact: true }).filter({ visible: true }).first();
  const say = async (text) => {
    await box.fill(text);
    await send.click();
    if ((await box.inputValue()) !== "") throw new Error("the box kept the text after Send");
  };
  const allChats = async () => {
    await page.getByRole("button", { name: "All chats", exact: true }).filter({ visible: true }).first().click();
    await page.getByRole("button", { name: "New chat", exact: true }).filter({ visible: true }).first().waitFor({ timeout: 15_000 });
  };
  const reopen = async (name) => {
    if (await box.isVisible().catch(() => false)) return;
    await openMultica(page, compact).catch(() => {});
    await openChatSection(page, compact);
    // A phone's Chat screen opens on the chat shown last.
    if (!(await box.isVisible().catch(() => false))) await page.getByRole("button", { name }).first().click();
    await box.waitFor({ timeout: 15_000 });
  };
  try {
    await openApp(page, compact);
    await openMultica(page, compact);
    await noChatAsTicket(page, compact, label, SEEDED_CHATS);

    // The list: three seeded chats, one read, one with an unread reply, one still replying.
    await openChatSection(page, compact);
    await page.getByRole("button", { name: chatRowName(SEEDED_CHATS[0], "$") }).first().waitFor({ timeout: 30_000 });
    await page.getByRole("button", { name: chatRowName(SEEDED_CHATS[1], ", 1 unread$") }).first().waitFor({ timeout: 15_000 });
    await page.getByRole("button", { name: chatRowName(SEEDED_CHATS[2], ", replying$") }).first().waitFor({ timeout: 15_000 });
    await settle(page, 800);
    await shoot(page, `${label}-local-chat-list`);

    // A conversation: opening it marks it read. No Copy link: a local chat has no address.
    await page.getByRole("button", { name: chatRowName(SEEDED_CHATS[1]) }).first().click();
    await visible("The work is in", false).waitFor({ timeout: 15_000 });
    await settle(page, 800);
    await shoot(page, `${label}-local-chat-conversation`);
    await page.getByRole("button", { name: "More actions", exact: true }).filter({ visible: true }).first().click();
    await page.getByRole("button", { name: "Make this a ticket", exact: true }).filter({ visible: true }).first().waitFor({ timeout: 5000 });
    if (await page.getByRole("button", { name: "Copy link", exact: true }).filter({ visible: true }).count()) throw new Error("a local chat offered Copy link");
    await page.keyboard.press("Escape");
    await settle(page, 400);
    if (await page.getByRole("button", { name: "Make this a ticket", exact: true }).filter({ visible: true }).count()) {
      await page.getByRole("button", { name: "More actions", exact: true }).filter({ visible: true }).first().click();
      await settle(page, 300);
    }
    await allChats();
    await page.getByRole("button", { name: chatRowName(SEEDED_CHATS[1], "$") }).first().waitFor({ timeout: 15_000 });
    console.log(`${label}: opening a chat marked it read; its menu has no Copy link`);

    // Stop: the chat still replying stops, and says so.
    await page.getByRole("button", { name: chatRowName(SEEDED_CHATS[2]) }).first().click();
    const stop = page.getByRole("button", { name: "Stop the reply", exact: true }).filter({ visible: true }).first();
    await stop.waitFor({ timeout: 15_000 });
    await settle(page, 600);
    await shoot(page, `${label}-local-chat-running`);
    await stop.click();
    await visible("Stopped before it replied.").waitFor({ timeout: 15_000 });
    await settle(page, 600);
    await shoot(page, `${label}-local-chat-stopped`);
    console.log(`${label}: Stop ended the reply in flight`);
    await allChats();

    // New chat: where it works (the scratch folder or a project), then the agent from the grouped picker.
    await page.getByRole("button", { name: "New chat", exact: true }).filter({ visible: true }).first().click();
    await page.getByRole("button", { name: "Work in a scratch folder", exact: true }).first().waitFor({ timeout: 15_000 });
    await page.getByRole("button", { name: "Work in lumen-web", exact: true }).first().click();
    await showChatAgent(page, "Chat with Fake agent · Echo 1");
    await settle(page, 400);
    await shoot(page, `${label}-local-chat-new`);
    await page.getByRole("button", { name: "Chat with Fake agent · Echo 1", exact: true }).first().click();
    await box.waitFor({ timeout: 15_000 });
    await visible("in lumen-web", false).waitFor({ timeout: 10_000 });

    // Two messages during a running turn: the second waits, each gets its own turn, in order, once.
    agentControl({ delayMs: 6000 });
    const first = `Why does the image cache miss after a deploy? (${label})`;
    const second = `And is it the same on a phone? (${label})`;
    await say(first);
    await visible(/Fake agent is replying/).waitFor({ timeout: 15_000 });
    await say(second);
    await page.getByLabel("Your message, queued").filter({ visible: true }).first().waitFor({ timeout: 15_000 });
    // Each reply is timed the moment it shows, whatever the script does meanwhile. settle() has no place
    // before the clock is read: on a page that never goes network-idle it waits out Playwright's 30 s,
    // and replies shown long before were measured as 25 s late (SWE-2870).
    const shown = Promise.all([first, second].map((text) => visible(`Done: ${text}`).waitFor({ timeout: 40_000 }).then(() => Date.now())));
    shown.catch(() => {}); // Awaited below; a failed shot must not leave it unhandled.
    await page.waitForTimeout(300);
    await shoot(page, `${label}-local-chat-replying`);
    const shownAt = await shown;
    const { lines } = await localChatLines(client, first);
    const latencies = [first, second].map((text, index) => shownAt[index] - lines.find((entry) => entry.line === `assistant: Done: ${text}`).at);
    console.log(`${label}: replies showed ${latencies.join(" ms and ")} ms after their turns ended`);
    if (latencies.some((ms) => ms > 1000)) throw new Error(`a reply took ${Math.max(...latencies)} ms to show`);
    await waitForLocalChat(client, first, answeredInOrder([first, second]), "two messages during a turn");
    await page.getByText(/Fake agent is replying/).filter({ visible: true }).first().waitFor({ state: "hidden", timeout: 10_000 });
    await settle(page, 600);
    await shoot(page, `${label}-local-chat-replied`);
    console.log(`${label}: two messages sent during a turn were answered in order, once each`);
    agentControl({});
    // Replies that land while the chat is open are read (the rail's count stays at 0).
    if (!compact) {
      await page.getByRole("button", { name: "Chat, 0 unread", exact: true }).first().waitFor({ timeout: 5000 });
      console.log(`${label}: replies read while the chat was open left nothing unread`);
    }

    // Make this a ticket (before the [fail] and [ask] messages, which its agent would act on): the
    // ticket starts in the chat's project, the chat quoted.
    await page.getByRole("button", { name: "More actions", exact: true }).filter({ visible: true }).first().click();
    await page.getByRole("button", { name: "Make this a ticket", exact: true }).filter({ visible: true }).first().click();
    const title = page.getByRole("textbox", { name: "Title", exact: true }).filter({ visible: true }).first();
    await title.waitFor({ timeout: 10_000 });
    if (!(await title.inputValue()).startsWith("Why does the image cache miss")) throw new Error(`ticket title ${await title.inputValue()}`);
    await settle(page, 400);
    await shoot(page, `${label}-local-chat-ticket`);
    // The chat's agent comes preset, so it starts at once: a worktree workspace in the chat's project.
    await page.getByRole("button", { name: /^Start now/ }).filter({ visible: true }).first().click();
    await page.getByText(/^LW-\d+$/).filter({ visible: true }).first().waitFor({ timeout: 30_000 }).catch(() => {});
    let made = null;
    for (const deadline = Date.now() + 30_000; !made; await page.waitForTimeout(400)) {
      made = (await client.workspaces.list()).entries.find((workspace) => (workspace.title ?? workspace.name ?? "").startsWith("Why does the image cache miss"));
      if (!made && Date.now() > deadline) throw new Error("Make this a ticket made no workspace");
    }
    await settle(page, 1200);
    await shoot(page, `${label}-local-chat-ticket-made`);
    console.log(`${label}: Make this a ticket started "${made.title ?? made.name}" in its project`);

    // Back to the chat (the panel stays on it on wide layouts).
    await reopen(chatRowName(first));
    // The ticket just made is behind the chat: its key and title go ahead of the message as text, the
    // form a local agent can use (issue #156), and the chat is still named from the message.
    // (A phone's chat is its own screen here, not a sheet over the ticket.)
    if (!compact) {
      const aboutChip = page.getByLabel(/will go with your message/).filter({ visible: true }).first();
      await aboutChip.waitFor({ timeout: 15_000 });
      await shoot(page, `${label}-local-chat-context`);
      const about = `Which file holds the cache key? (${label})`;
      await say(about);
      const sentAbout = await waitForLocalChat(client, first, (lines) => lines.some((line) => /^user: Context: \S+ "Why does the image cache miss[^"]*"\n\nWhich file holds the cache key\?/.test(line)), "the ticket as context");
      if (sentAbout.lines.some((entry) => entry.line.includes("mention://"))) throw new Error("a local chat got a Multica mention");
      console.log(`${label}: a local chat got the ticket's key and title as a Context line ahead of the message`);
      await visible(`Done: Context:`).waitFor({ timeout: 40_000 }).catch(() => {});
    }
    // A failed turn.
    const failing = `Check the payment logs [fail] (${label})`;
    await say(failing);
    await page.getByLabel(/^The reply failed: /).filter({ visible: true }).first().waitFor({ timeout: 20_000 });
    await settle(page, 600);
    await shoot(page, `${label}-local-chat-failed`);
    console.log(`${label}: a failed turn shows as failed`);

    // A reload mid-send: a message waiting behind a running turn, the page reloaded at once; both go
    // through once each, in order.
    agentControl({ delayMs: 4000 });
    const before = `Is the cache warmed on start? (${label})`;
    const during = `And after a restart? (${label})`;
    await say(before);
    await visible(/Fake agent is replying/).waitFor({ timeout: 15_000 });
    await say(during);
    await page.reload();
    await passOnboarding(page, compact);
    await waitForLocalChat(client, first, answeredInOrder([first, second, before, during]), "a reload mid-send", 60_000);
    agentControl({});
    await reopen(chatRowName(first));
    await visible(`Done: ${during}`).waitFor({ timeout: 30_000 });
    console.log(`${label}: a reload mid-send sent each message once, in order`);

    // Permissions: the card in the chat (and a row in the inbox), Allow, then Deny.
    const asking = `Clear the image cache [ask] (${label})`;
    await say(asking);
    const allow = page.getByRole("button", { name: "Allow Run git status", exact: true }).filter({ visible: true }).first();
    await allow.waitFor({ timeout: 20_000 });
    await settle(page, 600);
    await shoot(page, `${label}-local-chat-permission`);
    if (!compact) {
      // The panel stays on the chat; the inbox lists the request as the chat's.
      await navTo(page, compact, /^Inbox, /);
      const row = page.getByRole("button", { name: /^Why does the image cache miss.*, (un)?read$/ }).filter({ visible: true }).first();
      await row.waitFor({ timeout: 20_000 });
      const fresh = page.getByRole("button", { name: /^Show \d+ new notification/ }).filter({ visible: true }).first();
      if (await fresh.isVisible().catch(() => false)) await fresh.click();
      await row.click();
      // Two panes: the pane says the chat is waiting. Too narrow for two beside the chat panel (issue
      // #157: the Paseo sidebar open), the list stays alone and the chat itself is the detail.
      await settle(page, 600);
      if (await page.getByTestId("inbox-ticket-pane").isVisible()) await visible("A chat's agent is waiting for you.").waitFor({ timeout: 10_000 });
      else await allow.waitFor({ timeout: 10_000 });
      await settle(page, 800);
      await shoot(page, `${label}-local-chat-inbox`);
      console.log(`${label}: the permission request is in the inbox as the chat's`);
    }
    await allow.click();
    await visible(`Done: Clear the image cache (${label})`).waitFor({ timeout: 20_000 });
    const denying = `Delete the old builds [ask] (${label})`;
    await say(denying);
    const deny = page.getByRole("button", { name: "Deny Run git status", exact: true }).filter({ visible: true }).first();
    await deny.waitFor({ timeout: 20_000 });
    await deny.click();
    await visible(/didn't run/i).waitFor({ timeout: 20_000 });
    await settle(page, 800);
    await shoot(page, `${label}-local-chat-denied`);
    console.log(`${label}: Allow ran the tool and finished the turn; Deny answered without running it`);

    // A daemon restart keeps every chat, with its read state.
    restartLocalDaemon();
    await page.goto(url);
    await passOnboarding(page, compact);
    await openMultica(page, compact).catch(() => {});
    // The chat shown last comes back (in the panel, or the phone's Chat screen); its list from there.
    if (await box.waitFor({ timeout: 15_000 }).then(() => true, () => false)) {
      await visible(`Done: ${during}`).waitFor({ timeout: 15_000 });
      // Past the page's start-up (the device's settings reopen the chat shown last once they load).
      await settle(page, 2500);
      await allChats();
    } else {
      // A phone's Chat screen opens on the chat shown last.
      await openChatSection(page, compact);
      if (await box.isVisible().catch(() => false)) await allChats();
    }
    await page.getByRole("button", { name: chatRowName(first) }).first().waitFor({ timeout: 30_000 });
    for (const text of SEEDED_CHATS) await page.getByRole("button", { name: chatRowName(text) }).first().waitFor({ timeout: 15_000 });
    await page.getByRole("button", { name: chatRowName(SEEDED_CHATS[1], "$") }).first().waitFor({ timeout: 15_000 });
    await settle(page, 800);
    await shoot(page, `${label}-local-chat-restarted`);
    console.log(`${label}: after a daemon restart all four chats are listed, read state kept`);
    // The page came back on the ticket made from the chat.
    if (!compact && (await page.getByRole("button", { name: "Back to board" }).isVisible().catch(() => false))) await closeTicket(page, compact);
    // The chat made into a ticket is that ticket once; the chat itself is no card.
    const cards = await noChatAsTicket(page, compact, label, SEEDED_CHATS);
    const twins = cards.filter((name) => name.includes(": Why does the image cache miss"));
    if (twins.length !== 1) throw new Error(`the chat made into a ticket shows ${twins.length} times: ${JSON.stringify(cards)}`);
  } finally {
    agentControl({});
    await Promise.resolve(client.close?.()).catch(() => {});
  }
  await page.close();
}

// The inbox of a local connection (issue #90). See --only local-inbox above.
async function localClient() {
  const { createPaseoClient } = await import("@getpaseo/client");
  const client = createPaseoClient({ url: `ws://127.0.0.1:${readFileSync(join(home, "port"), "utf8").trim()}/ws` });
  await client.connect();
  return client;
}

async function agentOf(client, title) {
  const { entries } = await client.agents.list({ page: { limit: 200 } });
  const found = entries.find((entry) => entry.agent.title === title);
  if (!found) throw new Error(`no agent for "${title}"`);
  return found.agent;
}

// Sends a prompt to a ticket's agent from outside the browser, as Paseo itself would, and resolves
// with the moment the daemon said the turn was over.
async function agentFinishes(client, title, text) {
  const agent = await agentOf(client, title);
  await client.agents.ref(agent.id).run(text, { timeoutMs: 20_000 });
  return Date.now();
}

async function rowBoxes(page) {
  const rows = page.getByRole("button", { name: /, (un)?read$/ }).filter({ visible: true });
  const boxes = new Map();
  for (let i = 0; i < (await rows.count()); i++) {
    const name = await rows.nth(i).getAttribute("aria-label");
    const box = await rows.nth(i).boundingBox();
    if (name && box && box.y >= 0 && box.y < (page.viewportSize()?.height ?? 0)) boxes.set(name.replace(/, (un)?read$/, ""), Math.round(box.y));
  }
  return boxes;
}

async function shootLocalInbox(context, label, compact) {
  const page = await context.newPage();
  const button = (name) => page.getByRole("button", { name, exact: true }).filter({ visible: true }).first();
  const visible = (text) => page.getByText(text, { exact: false }).filter({ visible: true }).first();
  const row = (title) => page.getByRole("button", { name: new RegExp(`^${title}, (un)?read$`) }).filter({ visible: true }).first();
  const toList = async () => {
    if (compact) {
      for (let i = 0; i < 4 && !(await page.getByRole("tab", { name: "Show Inbox" }).filter({ visible: true }).count()); i++) {
        await page.goBack();
        await settle(page, 500);
      }
    }
  };
  await openApp(page, compact);
  await openMultica(page, compact);
  const entry = await boardInbox(page, compact);
  await settle(page, 2000);
  const railCount = Number(/(\d+) unread/.exec(await entry.getAttribute("aria-label"))[1]);
  await entry.click();
  await row("Rotate the API keys").waitFor({ timeout: 30_000 });
  await settle(page, 1200);
  const unreadRows = await page.getByRole("button", { name: /, unread$/ }).filter({ visible: true }).count();
  console.log(`${label}: the navigation says ${railCount} unread; the list has ${unreadRows} unread rows`);
  if (railCount !== unreadRows || railCount === 0) throw new Error("the navigation's count doesn't match the list");
  await shoot(page, `${label}-local-inbox`);

  // A question: opens at the agent's answer; reply.
  await row("Search suggestions").click();
  await visible("Should they also include out-of-stock products?").waitFor({ timeout: 30_000 });
  await settle(page, 1200);
  await shoot(page, `${label}-local-inbox-question`);
  await page.getByRole("textbox", { name: "Comment", exact: true }).fill("Yes, include them, marked as out of stock.");
  await button("Send comment").click();
  await visible("Done: Yes, include them").waitFor({ timeout: 30_000 });
  console.log(`${label}: replied to the question; the agent answered`);

  // A permission: Allow on the ticket, and the agent carries on.
  await toList();
  await row("Rotate the API keys").click();
  const allow = button("Allow Run ./scripts/rotate-keys --env staging");
  await allow.waitFor({ timeout: 30_000 });
  await settle(page, 1000);
  await shoot(page, `${label}-local-inbox-permission`);
  await allow.click();
  await visible("Rotated the staging keys").waitFor({ timeout: 30_000 });
  await settle(page, 1200);
  await shoot(page, `${label}-local-inbox-allowed`);
  console.log(`${label}: allowed the permission; the agent ran the script and answered`);

  // Archive a failed run's ticket, then Undo.
  await toList();
  await row("Flaky payment tests").click();
  await visible("the mock clock is shared").waitFor({ timeout: 30_000 });
  await settle(page, 800);
  await button("Archive this ticket").click();
  await button("Undo").waitFor({ timeout: 10_000 });
  await settle(page, 300);
  await shoot(page, `${label}-local-inbox-undo`);
  await button("Undo").click();
  await toList();
  await row("Flaky payment tests").waitFor({ timeout: 15_000 });
  console.log(`${label}: archived, Undo brought the row back`);

  // Snooze, and see it under Snoozed.
  await row("Cache headers for status").click();
  await visible("Cache-Control: public, max-age=10").waitFor({ timeout: 30_000 });
  await button("Snooze this ticket").click();
  await page.getByRole("menuitem", { name: /^Snooze for 1 hour, until / }).filter({ visible: true }).first().click();
  await settle(page, 800);
  await toList();
  await page.getByRole("tab", { name: "Show Snoozed" }).filter({ visible: true }).first().click();
  await row("Cache headers for status").waitFor({ timeout: 15_000 });
  await settle(page, 800);
  await shoot(page, `${label}-local-inbox-snoozed`);
  await page.getByRole("tab", { name: "Show Inbox" }).filter({ visible: true }).first().click();
  await row("Rotate the API keys").waitFor({ timeout: 15_000 });
  await settle(page, 1500);

  // An agent finishing while the list is open: the snoozed ticket comes back with a new row, within a
  // moment, and the rows on screen stay where they were.
  const client = await localClient();
  try {
    const before = await rowBoxes(page);
    const finished = agentFinishes(client, "Cache headers for status", "Also send an ETag on /status so repeat requests get a 304.");
    const fresh = row("Cache headers for status");
    await fresh.waitFor({ state: "attached", timeout: 15_000 });
    const seen = Date.now();
    const latency = seen - (await finished);
    await settle(page, 1000);
    const after = await rowBoxes(page);
    const moved = [...before].filter(([name, y]) => after.has(name) && Math.abs(after.get(name) - y) > 1);
    console.log(`${label}: the agent finished; its row was in the list ${latency} ms later; rows on screen before: ${before.size}, moved: ${moved.length}`);
    if (moved.length) throw new Error(`rows moved under the reader: ${JSON.stringify(moved.map(([name, y]) => [name, y, after.get(name)]))}`);
    if (latency > 2000) throw new Error(`the new row took ${latency} ms`);
    await shoot(page, `${label}-local-inbox-live`);
    await button(/^Show \d+ new notifications?$/).click().catch(() => page.getByRole("button", { name: /^Show \d+ new notification/ }).first().click());
    await settle(page, 800);
    if (!(await row("Cache headers for status").isVisible())) throw new Error("the new row isn't in view after Show new");
    console.log(`${label}: "new" brought the new row into view`);

    // Jump to next walks the unread rows.
    const unread = (await page.getByRole("button", { name: /, unread$/ }).filter({ visible: true }).allTextContents()).length;
    const first = page.getByRole("button", { name: /, unread$/ }).filter({ visible: true }).first();
    const firstName = (await first.getAttribute("aria-label")).replace(/, unread$/, "");
    await first.click();
    await visible(firstName).waitFor({ timeout: 15_000 });
    await jumpControl(page).waitFor({ timeout: 15_000 });
    await toggleJump(page);
    const walked = [firstName];
    for (let i = 0; i < unread + 2; i++) {
      const next = page.getByRole("button", { name: NEXT_NEEDING_YOU }).filter({ visible: true }).first();
      if (!(await next.waitFor({ timeout: 3000 }).then(() => true, () => false))) {
        const labels = await page.getByRole("button", { name: /^(Next|All caught up|Previous)/ }).evaluateAll((items) => items.map((item) => item.getAttribute("aria-label")));
        console.log(`${label}: no Next needing you; the buttons say ${JSON.stringify(labels)}`);
        break;
      }
      const target = (await next.getAttribute("aria-label")).replace(NEXT_NEEDING_YOU, "");
      await next.click();
      await settle(page, 1000);
      walked.push(target);
    }
    await settle(page, 600);
    await shoot(page, `${label}-local-inbox-next`);
    console.log(`${label}: Jump to next walked ${JSON.stringify(walked)} (${unread} unread at the start)`);
    await toggleJump(page);

    // The board's Working badge follows an agent starting, through the same stream.
    if (!compact) {
      await navTo(page, compact, /^Issues/);
      await page.getByText("LW-", { exact: false }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
      await settle(page, 1000);
      agentControl({ delayMs: 6000 });
      const badges = () => page.getByLabel(/working$/).filter({ visible: true }).count();
      const already = await badges();
      const agent = await agentOf(client, "Search suggestions");
      const startedAt = Date.now();
      const running = client.agents.ref(agent.id).run("Also put recent searches first.", { timeoutMs: 20_000 });
      const deadline = Date.now() + 10_000;
      while ((await badges()) <= already && Date.now() < deadline) await page.waitForTimeout(20);
      const shown = Date.now();
      console.log(`${label}: the board showed the Working badge ${shown - startedAt} ms after the prompt was sent (the turn takes 6 s)`);
      await settle(page, 600);
      await shoot(page, `${label}-local-inbox-board-working`);
      agentControl({});
      await running.catch(() => {});
    }
  } finally {
    agentControl({});
    await client.close();
  }

  // Two hosts: this local one and a Multica one, in one inbox.
  if (secondHome) {
    await addSecondHost(page, compact);
    await openMultica(page, compact);
    await (await hostChip(page, "Host Build box")).waitFor({ timeout: 30_000 });
    await navTo(page, compact, /^Inbox, \d+ unread$/);
    await page.getByLabel("On Build box", { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
    await page.getByLabel("On Laptop", { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
    await settle(page, 1500);
    await shoot(page, `${label}-local-inbox-hosts`);
    console.log(`${label}: the merged inbox shows both hosts' rows`);
  }
  await page.close();
}

// A host without Multica and without projects (issue #91): what a new user sees first.
async function shootLocalEmpty(context, label, compact) {
  const page = await context.newPage();
  await openApp(page, compact);
  await openMultica(page, compact);
  await navTo(page, compact, /^Inbox, /);
  const caughtUp = page.getByText("You're all caught up", { exact: true });
  await caughtUp.waitFor({ timeout: 30_000 });
  await settle(page, 500);
  await shoot(page, `${label}-inbox-create-empty`);
  await page.getByRole("button", { name: "Create ticket", exact: true }).click();
  await page.getByRole("textbox", { name: "Title", exact: true }).waitFor();
  await page.getByRole("button", { name: "Close", exact: true }).filter({ visible: true }).last().click();
  await caughtUp.waitFor();
  // The phone opens Multica at the Inbox (SWE-1661): navTo reaches Issues through its menu, where the
  // browser's Back would leave Multica.
  await navTo(page, compact, /^Issues/);
  await page.getByText("No projects yet", { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
  await settle(page, 800);
  await shoot(page, `${label}-local-empty-board`);
  // New ticket: the project picker says where projects come from.
  if (compact) await page.goBack();
  await settle(page, 500);
  await page.getByRole("button", { name: /^New (issue|ticket)$/ }).filter({ visible: true }).first().click();
  await page.getByRole("button", { name: "Choose project", exact: true }).click();
  await page.getByText("No projects on this host yet", { exact: false }).first().waitFor({ timeout: 10_000 });
  await settle(page, 500);
  await shoot(page, `${label}-local-empty-new`);
  console.log(`${label}: the empty board and New ticket say how to start`);
  // Chat with no agent provider (issue #156): New chat says where to turn one on, and the list has no
  // empty "Archived chats" fold.
  await page.keyboard.press("Escape");
  await settle(page, 400);
  await openChatSection(page, compact);
  if (await page.getByRole("button", { name: /archived chats$/i }).filter({ visible: true }).count()) throw new Error("an empty Archived chats fold is shown");
  await page.getByRole("button", { name: "New chat", exact: true }).filter({ visible: true }).first().click();
  await page.getByText("Turn one on in Paseo's Settings → Providers.", { exact: false }).filter({ visible: true }).first().waitFor({ timeout: 15_000 });
  await settle(page, 400);
  await shoot(page, `${label}-local-empty-chat`);
  console.log(`${label}: New chat with no provider says where to turn one on; no empty archive fold`);
  await page.close();
}

// Browser checks on a local connection (issue #91). See --only local-check above.
async function shootLocalCheck(context, label, compact) {
  // Every frame from the page to its daemon goes through here: `lose` drops every answer on the socket
  // that carries the next comment the page sends (the frame reaches the daemon, its reply never comes
  // back), until the page reloads, as when a connection dies mid-send.
  let lose = false;
  let sends = 0;
  let lost = false;
  await context.routeWebSocket(/\/ws(\?|$)/, (ws) => {
    const server = ws.connectToServer();
    let muted = false;
    ws.onMessage((message) => {
      server.send(message);
      if (String(message).includes("multica.comment.add")) {
        sends++;
        if (lose) {
          lose = false;
          muted = true;
          lost = true;
        }
      }
    });
    server.onMessage((message) => {
      if (!muted) ws.send(message);
    });
  });
  const page = await context.newPage();
  const button = (name) => page.getByRole("button", { name, exact: true }).filter({ visible: true }).first();
  const visible = (text) => page.getByText(text, { exact: false }).filter({ visible: true }).first();
  const board = async () => {
    await navTo(page, compact, /^Issues/);
    await page.getByText("LW-", { exact: false }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
  };
  const open = async (key, columnTab) => {
    if (compact && columnTab) await page.getByRole("tab", { name: new RegExp(`^${columnTab}, \\d+$`) }).first().click();
    await page.getByRole("button", { name: new RegExp(`^${key}: `) }).first().click();
    await settle(page, 1200);
  };
  await openApp(page, compact);
  await openMultica(page, compact);
  await board();
  const client = await localClient();
  try {
    // Assign from the grouped picker: provider, then model.
    await open("LW-4", "Todo");
    await propertiesShown(page, compact);
    await page.getByRole("button", { name: "Change assignee" }).first().click();
    await button("Fake agent · Echo mini").waitFor({ timeout: 15_000 });
    await settle(page, 500);
    await shoot(page, `${label}-local-assignee`);
    await button("Fake agent · Echo mini").click();
    await visible("Done: Upgrade the router").waitFor({ timeout: 30_000 });
    const agent = await agentOf(client, "Upgrade the router");
    if (agent.model !== "echo-mini") throw new Error(`the agent runs ${agent.model}, not the model picked`);
    console.log(`${label}: assigned Fake agent · Echo mini; the agent runs ${agent.model}`);

    // The agent calls the plugin's tools (as a real agent would, over Paseo's MCP server): its
    // note and the status it sets show on the open ticket.
    // scripts/fake-agent/script.json makes this turn call multica_add_note and multica_set_status.
    const prompt = "Check the router docs before the upgrade.";
    const started = Date.now();
    await client.agents.ref(agent.id).run(prompt, { timeoutMs: 20_000 });
    await visible("The router docs still describe version 5").waitFor({ timeout: 15_000 });
    await page.getByText("Blocked", { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 15_000 });
    console.log(`${label}: the agent's note and Blocked status showed ${Date.now() - started} ms after its turn started`);
    await visible("The router docs still describe version 5").evaluate((el) => el.scrollIntoView({ block: "center" }));
    await settle(page, 800);
    await shoot(page, `${label}-local-agent-note`);
    await closeTicket(page, compact);

    // Deny a permission: the agent carries on without running it.
    await open("SA-2", "In Progress");
    const deny = button("Deny Run ./scripts/rotate-keys --env staging");
    await deny.waitFor({ timeout: 30_000 });
    await deny.click();
    await visible("Understood: I didn't run").waitFor({ timeout: 30_000 });
    if (await page.getByRole("button", { name: "Allow Run ./scripts/rotate-keys --env staging" }).isVisible().catch(() => false)) throw new Error("the permission card stayed after Deny");
    await settle(page, 1000);
    await shoot(page, `${label}-local-denied`);
    console.log(`${label}: denied the permission; the agent answered without running the script`);
    await closeTicket(page, compact);

    // Retry exactly once: the answer to a comment is lost on the way back and the socket drops.
    await open("LW-5", "In Review");
    const text = "Put recent searches above the popular ones (sent once).";
    lose = true;
    await page.getByRole("textbox", { name: "Comment", exact: true }).fill(text);
    await button("Send comment").click();
    for (let i = 0; i < 50 && !lost; i++) await page.waitForTimeout(100);
    if (!lost) throw new Error("the comment never went out");
    // The daemon has it; the page never heard back. Reload: the outbox sends it again.
    await page.waitForTimeout(1500);
    const retried = Date.now();
    await page.reload();
    await passOnboarding(page, compact);
    await openMultica(page, compact).catch(() => {});
    if (!(await page.getByRole("textbox", { name: "Comment", exact: true }).isVisible().catch(() => false))) {
      await board();
      await open("LW-5", "In Review");
    }
    for (let i = 0; i < 60 && sends < 2; i++) {
      const retry = page.getByRole("button", { name: /^Retry/ }).filter({ visible: true }).first();
      if (await retry.isVisible().catch(() => false)) await retry.click().catch(() => {});
      await page.waitForTimeout(500);
    }
    if (sends < 2) throw new Error("the comment was never sent again after the lost answer");
    await visible(`Done: ${text}`).waitFor({ timeout: 30_000 });
    await settle(page, 2000);
    const shown = await page.getByText(text, { exact: true }).filter({ visible: true }).count();
    const timeline = await client.agents.ref((await agentOf(client, "Search suggestions")).id).timeline.refetch({ direction: "tail", limit: 50 });
    const posted = timeline.entries.filter((entry) => entry.item.type === "user_message" && entry.item.text === text).length;
    const answered = timeline.entries.filter((entry) => entry.item.type === "assistant_message" && entry.item.text === `Done: ${text}`).length;
    console.log(`${label}: lost the answer to a comment; sent ${sends} times, ${Date.now() - retried} ms to deliver; Paseo has it ${posted} time(s), answered ${answered} time(s); the page shows it ${shown} time(s)`);
    if (posted !== 1 || answered !== 1 || shown !== 1) throw new Error("the retried comment wasn't delivered exactly once");
    await shoot(page, `${label}-local-retry`);
    await closeTicket(page, compact);

    // Snooze runs out (PASEO_DEV_SNOOZE_SECONDS): the row comes back to the Inbox tab by itself.
    await navTo(page, compact, /^Inbox, \d+ unread$/);
    const row = (title) => page.getByRole("button", { name: new RegExp(`^${title}, (un)?read$`) }).filter({ visible: true }).first();
    await row("Cache headers for status").click();
    await visible("Cache-Control: public, max-age=10").waitFor({ timeout: 30_000 });
    await button("Snooze this ticket").click();
    await page.getByRole("menuitem", { name: /^Snooze for 1 hour, until / }).filter({ visible: true }).first().click();
    const snoozed = Date.now();
    if (compact) {
      for (let i = 0; i < 4 && !(await page.getByRole("tab", { name: "Show Inbox" }).filter({ visible: true }).count()); i++) {
        await page.goBack();
        await settle(page, 500);
      }
    }
    await page.getByRole("tab", { name: "Show Inbox" }).filter({ visible: true }).first().click();
    await page.waitForFunction(() => !document.body.innerText.includes("Cache headers for status"), null, { timeout: 10_000 }).catch(() => {});
    await row("Cache headers for status").waitFor({ timeout: 60_000 });
    const back = Date.now() - snoozed;
    console.log(`${label}: the snoozed row came back to the inbox ${back} ms after snoozing (snoozes last ${process.env.PASEO_DEV_SNOOZE_SECONDS ?? "?"} s here)`);
    await settle(page, 800);
    await shoot(page, `${label}-local-snooze-back`);
  } finally {
    await client.close();
  }
  await page.close();
}

// The navigation's Paseo section (issue #63), with a second host: run `scripts/dev-daemon.sh
// seed-paseo` on both dev daemons first. The rail (wide) or the home (phone) lists both hosts'
// workspaces with their terminals; a terminal row opens it; "+" on a workspace opens a new terminal
// there; a ticket whose run directory is in a workspace (or whose PR branch is one's) offers Open
// workspace / Open terminal here.
// Types `pwd` into the terminals it opens (check them with `paseo terminal capture`).
async function backToMultica(page, compact) {
  // Paseo's sidebar (the menu on a phone) leads back to Multica.
  await openMultica(page, compact);
  // The phone opens Multica at the Inbox (SWE-1661), whose More menu holds the navigation. The
  // browser's Back would step through the terminal to Paseo's own screens instead.
  if (compact) await phoneNavigation(page);
  await page.getByRole("button", { name: "Open Search", exact: true }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
  await settle(page, 600);
}

async function typeInTerminal(page, text, compact) {
  await settle(page, 1500);
  // Paseo keeps other tabs' terminals in the page: click where the shown one is drawn.
  const size = page.viewportSize();
  await page.mouse.click(compact ? size.width / 2 : (320 + size.width) / 2, size.height / 3);
  await page.keyboard.type(text);
  await page.keyboard.press("Enter");
  await settle(page, compact ? 3000 : 1200);
}

async function scrollToPaseo(page) {
  const header = page.getByRole("button", { name: "Hide Paseo workspaces" }).filter({ visible: true }).first();
  await header.waitFor({ timeout: 30_000 });
  await page.getByRole("button", { name: /^Terminal dev server/ }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
  // The navigation scrolls on its own: wheel over it until the section's heading is near the top.
  const box = await page.getByRole("button", { name: "Open Search", exact: true }).filter({ visible: true }).first().boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + 40);
  for (let i = 0; i < 20; i++) {
    const top = (await header.boundingBox())?.y ?? 0;
    if (top < 220) break;
    await page.mouse.wheel(0, Math.min(400, top - 160));
    await page.waitForTimeout(150);
  }
  await settle(page, 600);
}

async function shootPaseo(context, label, compact) {
  const page = await context.newPage();
  await openApp(page, compact);
  await addSecondHost(page, compact);
  await openMultica(page, compact);
  if (compact) await phoneNavigation(page);
  await (await hostChip(page, "Host Build box")).waitFor({ timeout: 30_000 });
  await scrollToPaseo(page);
  if (existsSync(join(home, "paseo-no-project"))) {
    // seed-paseo on Paseo 0.22 or later adds "Scratch pad", a managed workspace in no project: it sits
    // under one "No project" group, which has no New workspace button.
    await page.getByRole("button", { name: /^Workspace Scratch pad/ }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
    await page.getByText("No project", { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
    if (await page.getByRole("button", { name: "New workspace in No project" }).count()) throw new Error("the No project group offers New workspace");
    console.log(`${label}: the Paseo section listed Scratch pad under No project, without New workspace`);
  }
  await shoot(page, `${label}-paseo-nav`);

  // A terminal row opens Paseo's terminal on that host.
  await page.getByRole("button", { name: /^Terminal dev server/ }).filter({ visible: true }).first().click();
  await typeInTerminal(page, "pwd", compact);
  await shoot(page, `${label}-paseo-terminal`);
  await backToMultica(page, compact);

  // "+" on a workspace: a new terminal in that workspace's directory.
  await scrollToPaseo(page);
  await page.getByRole("button", { name: "New terminal in Release notes" }).filter({ visible: true }).first().click();
  await typeInTerminal(page, "pwd", compact);
  await shoot(page, `${label}-paseo-new-terminal`);
  await backToMultica(page, compact);

  // A ticket whose agent works inside the "Agent runs" workspace.
  await navTo(page, compact, /^Issues on Laptop/);
  await boardReady(page);
  const board = page.url();
  // LUM-1: its run directory is inside "Agent runs", and its PR's branch is the "Retry timeouts" checkout.
  await openTicket(page, TICKET, "Understood, timeouts only");
  const here = page.getByRole("button", { name: "Open terminal in LUM-1's run directory" }).filter({ visible: true }).first();
  await here.waitFor({ timeout: 30_000 });
  await here.scrollIntoViewIfNeeded();
  await settle(page, 600);
  await shoot(page, `${label}-paseo-ticket`);
  await here.click();
  await typeInTerminal(page, "pwd", compact);
  await shoot(page, `${label}-paseo-ticket-terminal`);
  if (!compact) {
    // The Multica sidebar view (Settings → Sidebar) in place of Paseo's own holds the Inbox alone
    // (SWE-1662), so Paseo's workspaces are reached from Multica's navigation beside the board: its
    // Paseo section still lists them and a row opens that workspace, the sidebar's Inbox beside it.
    await page.getByTestId("sidebar-settings").click();
    await page.getByText("Sidebar", { exact: true }).first().click();
    await page.getByText("Default view", { exact: true }).first().click();
    await page.getByRole("menuitem", { name: "Multica" }).click();
    await page.getByTestId("settings-back-to-workspace").click();
    const inbox = page.getByTestId("plugin-sidebar-view").getByTestId("multica-sidebar-inbox");
    // With Build box beside Laptop, the 320 px sidebar folds Snoozed and Archived into "Other"
    // (SWE-2548), so the Inbox's tab line shows either Archived or that menu, never both.
    const inboxTabs = inbox.getByRole("tab", { name: "Show Archived" }).or(inbox.getByRole("button", { name: /^Other Inbox tabs/ }));
    await inboxTabs.waitFor({ timeout: 30_000 });
    await page.goto(board);
    await boardReady(page);
    const view = page.getByRole("button", { name: "Hide Paseo workspaces" }).filter({ visible: true }).first();
    await view.waitFor({ timeout: 30_000 });
    const workspace = page.getByRole("button", { name: /^Workspace Agent runs/ }).filter({ visible: true }).first();
    await workspace.waitFor({ timeout: 30_000 });
    // The navigation scrolls on its own: wheel over it until the section's heading is near the top.
    const box = await view.boundingBox();
    await page.mouse.move(box.x + 40, 300);
    for (let i = 0; i < 20 && ((await view.boundingBox())?.y ?? 0) > 220; i++) {
      await page.mouse.wheel(0, 300);
      await page.waitForTimeout(150);
    }
    await settle(page, 600);
    await workspace.click();
    // The workspace's own screen, not the board (whose cards say LUM-1 too).
    await page.waitForFunction(() => !location.pathname.includes("/plugin/multica/"), null, { timeout: 30_000 });
    if (await page.getByTestId("plugin-surface-body").filter({ visible: true }).count()) throw new Error("the Paseo section's workspace row left the board on screen");
    await page.getByText("LUM-1", { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
    await inboxTabs.waitFor({ timeout: 30_000 });
    await settle(page, 1200);
    await shoot(page, `${label}-paseo-sidebar-view`);
    console.log(`${label}: with the Multica sidebar view, the board's navigation listed Paseo's workspaces and opened Agent runs beside the sidebar's Inbox`);
  }
  await page.close();
}

// The ticket command prompt (issue #62): `pwd` prints the run directory, a long `sleep` counts down
// and Stop kills it, large output is cut to its tail, a ticket on the second host runs there, and
// the host setting hides the box.
async function runCommand(page, text, done) {
  const input = page.getByRole("textbox", { name: "Command", exact: true }).filter({ visible: true }).first();
  await input.fill(text);
  await page.getByRole("button", { name: "Run command" }).filter({ visible: true }).first().click();
  if (done) await page.getByLabel("Command result").filter({ hasText: done }).first().waitFor({ timeout: 60_000 });
}

async function openCommandBox(page) {
  const toggle = page.getByRole("button", { name: "Show Run a command" }).filter({ visible: true }).first();
  await toggle.waitFor({ timeout: 30_000 });
  await toggle.scrollIntoViewIfNeeded();
  await toggle.click();
  await settle(page, 400);
}

async function showCommandBox(page) {
  const box = page.getByRole("button", { name: "Hide Run a command" }).filter({ visible: true }).first();
  await box.evaluate((el) => el.scrollIntoView({ block: "start" }));
  await settle(page, 600);
}

async function shootCommand(context, label, compact) {
  const page = await context.newPage();
  await openApp(page, compact);
  await addSecondHost(page, compact);
  await openMultica(page, compact);
  if (compact) await phoneNavigation(page);
  await (await hostChip(page, "Host Build box")).waitFor({ timeout: 30_000 });
  await navTo(page, compact, /^Issues on Laptop/);
  await boardReady(page);
  await openTicket(page, TICKET, "Understood, timeouts only");
  await openCommandBox(page);
  await runCommand(page, "pwd", "Exit 0");
  await page.getByText("/multica-runs/lumen/00000001/workdir", { exact: false }).last().waitFor({ timeout: 10_000 });
  await showCommandBox(page);
  await shoot(page, `${label}-command-pwd`);

  await runCommand(page, "sleep 600", null);
  await page.getByText(/^Stops in 1:5\d$/).first().waitFor({ timeout: 20_000 });
  await page.getByRole("button", { name: "Keep running" }).filter({ visible: true }).first().click();
  await page.getByText(/^Stops in 6:5\d$/).first().waitFor({ timeout: 20_000 });
  await showCommandBox(page);
  await shoot(page, `${label}-command-running`);
  await page.getByRole("button", { name: "Stop command" }).filter({ visible: true }).first().click();
  await page.getByLabel("Command result").filter({ hasText: "Stopped" }).first().waitFor({ timeout: 20_000 });
  console.log(`${label}: Stop ended the sleep`);

  const started = Date.now();
  await runCommand(page, "seq 1 300000", "output truncated");
  console.log(`${label}: 300,000 lines in ${Date.now() - started} ms`);
  // Still responsive: the box collapses and opens again at once.
  const t0 = Date.now();
  await page.getByRole("button", { name: "Hide Run a command" }).filter({ visible: true }).first().click();
  await page.getByRole("button", { name: "Show Run a command" }).filter({ visible: true }).first().click();
  await page.getByText("Showing the last 200 KB of output.").first().waitFor({ timeout: 5_000 });
  console.log(`${label}: toggled with the large output in ${Date.now() - t0} ms`);
  await showCommandBox(page);
  await shoot(page, `${label}-command-large`);

  if (!compact) {
    // A ticket on the second host runs there.
    await page.getByRole("button", { name: "Back to board" }).click();
    await navTo(page, compact, /^Issues on Build box/);
    await boardReady(page);
    await page.getByRole("button", { name: /^OPS-1: / }).first().click();
    await openCommandBox(page);
    await runCommand(page, "pwd; printf 'on this host\\n'", "Exit 0");
    await page.getByText("/multica-runs/ops/", { exact: false }).last().waitFor({ timeout: 10_000 });
    await showCommandBox(page);
    await shoot(page, `${label}-command-other-host`);
  }

  // Off in the host's settings: no box.
  await page.goto(`${url}settings`);
  await page.getByText("Plugins", { exact: true }).first().click();
  await page.getByText("multica", { exact: true }).first().click();
  await page.getByText("Commands", { exact: true }).first().click();
  const allow = page.getByTestId("multica-allow-commands");
  await allow.waitFor({ timeout: 30_000 });
  await settle(page, 800);
  await shoot(page, `${label}-command-settings`);
  await allow.getByRole("switch").first().click();
  await settle(page, 1000);
  await page.goto(url);
  await openApp(page, compact);
  await openMultica(page, compact);
  // The sidebar reopens the last ticket, once it has loaded.
  const comment = page.getByRole("textbox", { name: "Comment", exact: true });
  if (await comment.waitFor({ timeout: 10_000 }).then(() => true, () => false)) await closeTicket(page, compact);
  await navTo(page, compact, /^Issues on Laptop/);
  await boardReady(page);
  await page.getByRole("button", { name: TICKET }).filter({ visible: true }).first().click();
  await page.getByText("Understood, timeouts only", { exact: false }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
  await settle(page, 2000);
  if ((await page.getByRole("button", { name: /Run a command$/ }).count()) !== 0) throw new Error("the command box showed with the setting off");
  console.log(`${label}: the setting off hides the box`);
  await page.close();
}

// Wide: the selected Paseo sidebar owns Inbox, including when it is collapsed, and has no More menu.
// The workspace keeps Multica's navigation for Issues, Projects and Pull requests, without a second
// Inbox or Search; asked for the Inbox, it shows Issues (SWE-2401). A ticket and its composer stay in the workspace. Selecting the default view
// restores the full-screen fallback.
// Archive all from the open Inbox, then the empty state (SWE-1666). Paseo keeps other screens
// mounted under display:none, and one of them can hold its own "You're all caught up", so only a
// visible copy counts.
async function archiveAll(page, label) {
  await page.getByRole("button", { name: "Inbox actions", exact: true }).filter({ visible: true }).first().click();
  await page.getByRole("button", { name: "Archive all", exact: true }).filter({ visible: true }).first().click();
  await shoot(page, `${label}-inbox-confirm-archive-all`);
  await page.getByRole("button", { name: "Confirm archive all" }).filter({ visible: true }).first().click();
  await page.getByText("You're all caught up", { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
  if (await page.getByRole("button", { name: /, (un)?read$/ }).filter({ visible: true }).count()) throw new Error("Archive all left rows in the Inbox");
  await settle(page, 800);
  await shoot(page, `${label}-inbox-empty`);
  console.log(`${label}: Archive all emptied the Inbox and showed "You're all caught up"`);
}

async function shootSidebarView(page, label) {
  const workspace = new URL(page.url());
  workspace.search = "";
  workspace.searchParams.set("param.section", "inbox");
  await page.getByTestId("sidebar-settings").click();
  await page.getByText("Sidebar", { exact: true }).first().click();
  await page.getByText("Default view", { exact: true }).first().click();
  await page.getByRole("menuitem", { name: "Multica" }).click();
  await page.getByTestId("settings-back-to-workspace").click();
  const sidebar = page.getByTestId("plugin-sidebar-view");
  const inbox = sidebar.getByTestId("multica-sidebar-inbox");
  const archived = inbox.getByRole("tab", { name: "Show Archived" });
  const rail = page.getByTestId("multica-workspace-navigation");
  const inboxInSidebar = page.getByText("Inbox is in the Paseo sidebar", { exact: true });
  await page.goto(workspace.href);
  await archived.waitFor();
  await rail.waitFor();
  await boardReady(page);
  if (await inboxInSidebar.count()) throw new Error("The workspace showed an Inbox placeholder beside the sidebar's Inbox");
  await expectSurfaceTitle(page, "Multica", "desktop cold board link to the Inbox");
  if (await page.getByRole("tab", { name: "Show Archived" }).count() !== 1) throw new Error("The workspace showed a duplicate Inbox");
  if (await rail.getByRole("button", { name: /^Inbox, \d+ unread$/ }).count() || await rail.getByRole("button", { name: "Open Search", exact: true }).count()) {
    throw new Error("The workspace navigation repeated the sidebar's Inbox or Search");
  }
  for (const name of [/^Issues/, /^Pull requests, /]) await rail.getByRole("button", { name }).first().waitFor();
  await rail.getByRole("button", { name: /projects$/ }).first().waitFor();
  if (await inbox.getByRole("button", { name: "More", exact: true }).count() || await page.getByTestId("multica-sidebar-more").count()) throw new Error("The sidebar still has a More menu");
  // Paseo's default sidebar width: the toolbar stays one row and every tab stays in view.
  const edge = await sidebar.boundingBox();
  if (await inbox.getByRole("button", { name: "Issues", exact: true }).count()) throw new Error("The wide sidebar repeated the navigation's Issues");
  const toolbar = await Promise.all(["Search Multica tickets", "Running", "Refresh Inbox"].map((name) => inbox.getByRole("button", { name, exact: true }).boundingBox()));
  if (toolbar.some((box) => !box || Math.abs(box.y - toolbar[0].y) > 4 || box.x + box.width > edge.x + edge.width)) throw new Error(`The sidebar toolbar wrapped: ${JSON.stringify(toolbar)}`);
  for (const tab of await inbox.getByRole("tab").all()) {
    const box = await tab.boundingBox();
    if (!box || box.x + box.width > edge.x + edge.width) throw new Error(`An Inbox tab was cut off: ${JSON.stringify(box)}`);
  }
  await shoot(page, `${label}-sidebar-view`);
  // The other cold link, and G I from Pull requests, say "Multica" too (SWE-2401).
  const inboxList = new URL(workspace.href);
  inboxList.pathname = inboxList.pathname.replace(/surface\/board$/, "surface/issue");
  inboxList.search = new URLSearchParams({ "param.issueId": "", "param.scope": "inbox-list", "param.connection": "default" }).toString();
  await page.goto(inboxList.href);
  await archived.waitFor();
  await rail.getByRole("button", { name: /^Pull requests, / }).first().waitFor();
  await expectSurfaceTitle(page, "Multica", "desktop cold inbox-list link");
  await page.goto(workspace.href);
  await boardReady(page);
  await rail.getByRole("button", { name: /^Pull requests, / }).first().click();
  await page.getByText("checkout-web#101", { exact: false }).or(page.getByText(/^#\d+/)).filter({ visible: true }).first().waitFor({ timeout: 15_000 });
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press("g");
  await page.keyboard.press("i");
  await boardReady(page);
  await expectSurfaceTitle(page, "Multica", "desktop G I from Pull requests");
  await inbox.getByRole("button", { name: /, (un)?read$/ }).first().click();
  await page.getByRole("textbox", { name: /comment/i }).filter({ visible: true }).first().waitFor();
  // The ticket keeps Multica's navigation beside it, still without a second Inbox or Search.
  const ticketRail = rail.filter({ visible: true }).first();
  await ticketRail.waitFor();
  for (const name of [/^Issues/, /^Pull requests, /, /projects$/]) await ticketRail.getByRole("button", { name }).first().waitFor();
  if (await ticketRail.getByRole("button", { name: /^Inbox, \d+ unread$/ }).count() || await ticketRail.getByRole("button", { name: "Open Search", exact: true }).count()) {
    throw new Error("The sidebar ticket's navigation repeated the sidebar's Inbox or Search");
  }
  await shoot(page, `${label}-sidebar-ticket`);
  await ticketRail.getByRole("button", { name: /^Pull requests, / }).first().click();
  await page.waitForFunction(() => new URL(location.href).searchParams.get("param.section") === "prs", null, { timeout: 15_000 });
  await page.goBack();
  await page.getByRole("textbox", { name: /comment/i }).filter({ visible: true }).first().waitFor();
  const menu = page.getByTestId("menu-button").filter({ visible: true }).first();
  if (await inbox.isVisible()) await menu.click();
  await settle(page, 600);
  if (!(await inbox.isVisible())) await menu.click();
  await archived.waitFor();
  await page.goto(`${url}settings`);
  await page.getByText("Sidebar", { exact: true }).first().click();
  await page.getByRole("button", { name: "View: Multica", exact: true }).click();
  await page.getByRole("menuitem", { name: "Default view", exact: true }).click();
  await page.goto(workspace.href);
  await rail.waitFor();
  await page.getByRole("tab", { name: "Show Archived" }).waitFor();
  console.log(`${label}: Inbox stayed in the Paseo sidebar with no More menu and fit its width, the workspace kept Issues, Projects and Pull requests, a ticket opened in the workspace, and Default view restored the fallback`);
}

// Multica theme (issue #103): the board, a ticket, the inbox and chat in dark mode; the board and a
// ticket with the setting off (the Paseo theme's colours); the setting itself, and that turning it
// off changes the plugin's colours at once, without a reload.
async function themeContext(label, scheme, multicaTheme) {
  const compact = label === "phone";
  const context = await browser.newContext({ viewport: SIZES[label], deviceScaleFactor: compact ? 2 : 1, locale: "en-US", timezoneId: "UTC", colorScheme: scheme });
  const page = await context.newPage();
  await openApp(page, compact);
  await page.evaluate((on) => localStorage.setItem("@paseo:plugin-device-settings:multica/appearance", JSON.stringify({ version: 1, values: { multicaTheme: on } })), multicaTheme);
  await page.reload();
  await passOnboarding(page, compact);
  await themeBoard(page, compact);
  return { context, page, compact };
}

// Multica opens on the Inbox (SWE-1661), so go to Issues before shooting or opening the board.
async function themeBoard(page, compact) {
  await openMultica(page, compact);
  await navTo(page, compact, /^Issues/);
  await boardReady(page);
  await settle(page, 1000);
}

async function themeTicket(page, compact, name) {
  await page.getByRole("button", { name: /^LUM-1: / }).first().click();
  await page.getByRole("textbox", { name: "Comment", exact: true }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
  await settle(page, 1500);
  await shoot(page, name);
  if (compact) await page.goBack();
  else await page.getByRole("button", { name: "Back to board" }).click();
  await settle(page, 800);
}

async function shootTheme(label) {
  {
    const { context, page, compact } = await themeContext(label, "dark", true);
    await shoot(page, `${label}-theme-dark-board`);
    await themeTicket(page, compact, `${label}-theme-dark-ticket`);
    await navTo(page, compact, /^Inbox, \d+ unread$/);
    await page.getByRole("button", { name: /, (un)?read$/ }).first().waitFor({ timeout: 30_000 });
    if (!compact) {
      await page.getByRole("button", { name: /^Retry failed card payments.*unread$/ }).click();
      await page.getByText("Understood, timeouts only", { exact: false }).first().waitFor({ timeout: 30_000 });
    }
    await settle(page, 1200);
    await shoot(page, `${label}-theme-dark-inbox`);
    await navTo(page, compact, /^Chat, \d+ unread$/);
    await page.getByRole("button", { name: /^Chat .* with / }).filter({ visible: true }).first().click();
    await page.getByRole("textbox", { name: "Message", exact: true }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
    await settle(page, 1500);
    await shoot(page, `${label}-theme-dark-chat`);
    await context.close();
  }
  {
    const { context, page, compact } = await themeContext(label, "light", false);
    await shoot(page, `${label}-theme-off-board`);
    await themeTicket(page, compact, `${label}-theme-off-ticket`);
    await context.close();
  }
  {
    const { context, page } = await themeContext(label, "light", true);
    // The plugin's own Appearance tab, not Paseo's Appearance entry beside it.
    await openSettingsTab(page, "appearance");
    const toggle = page.getByTestId("multica-theme").first();
    await toggle.waitFor({ timeout: 30_000 });
    await settle(page, 800);
    await shoot(page, `${label}-theme-setting`);
    // The Chat row at the top of the tab is the plugin's own: it must change colour at once.
    const hint = page.getByText("Chat with an agent", { exact: true }).filter({ visible: true }).first();
    const before = await hint.evaluate((e) => getComputedStyle(e).color);
    await page.getByRole("switch", { name: "Multica theme" }).filter({ visible: true }).first().click();
    await settle(page, 300);
    await shoot(page, `${label}-theme-setting-off`);
    const after = await hint.evaluate((e) => getComputedStyle(e).color);
    console.log(`${label}: "Chat with an agent" with the Multica theme ${before}, a moment after turning it off ${after}`);
    if (before === after) throw new Error(`${label}: turning the Multica theme off didn't change the plugin's colours at once (${before})`);
    await context.close();
  }
  {
    // The plugin's optional Paseo themes: "Multica Dark" picked in Paseo's Appearance, Paseo's own
    // chrome in Multica's colours around the Multica screens.
    const { context, page, compact } = await themeContext(label, "light", true);
    await page.goto(`${url}settings`);
    if (compact) await page.getByText("Appearance", { exact: true }).filter({ visible: true }).first().click();
    else await page.getByText("Appearance", { exact: true }).first().click();
    await page.getByText("Multica Dark", { exact: true }).filter({ visible: true }).first().click();
    await settle(page, 800);
    await shoot(page, `${label}-theme-paseo-themes`);
    await page.goto(url);
    await passOnboarding(page, compact);
    await themeBoard(page, compact);
    await shoot(page, `${label}-theme-paseo-dark-board`);
    await context.close();
  }
}


// The two-host pass of --only inbox-filters (`--second-home`, an Operations fake as "Build box"):
// merged options with host tags, a host a filter empties with its quiet line, a preset saved while
// Build box was hidden reaching it once shown again, and Build box stopped while filtered.
async function shootInboxFiltersHosts(context, label, compact) {
  const page = await context.newPage();
  const button = (name) => page.getByRole("button", { name, exact: true }).filter({ visible: true }).first();
  const anyRole = (name) => page.getByLabel(name, { exact: true }).filter({ visible: true }).first();
  const switcher = () => page.getByRole("button", { name: /^Inbox filter: / }).filter({ visible: true }).first();
  const menuOpen = () => anyRole("Search filters").isVisible().catch(() => false);
  const openMenu = async () => {
    await switcher().click();
    await anyRole("Search filters").waitFor({ timeout: 10_000 });
    await settle(page, 400);
  };
  const closeMenu = async () => {
    if (!(await menuOpen())) return;
    if (compact) await button("Done filtering").click();
    else {
      await anyRole("Search filters").focus();
      for (let i = 0; i < 3 && (await menuOpen()); i++) {
        await page.keyboard.press("Escape");
        await page.waitForTimeout(200);
      }
    }
    await anyRole("Search filters").waitFor({ state: "hidden", timeout: 5000 }).catch(() => {});
    await settle(page, 400);
  };
  const toInbox = async () => {
    await navTo(page, compact, /^Inbox, \d+ unread$/);
    await page.getByRole("button", { name: /, (un)?read$/ }).first().waitFor({ timeout: 30_000 });
    await settle(page, 1200);
  };
  const toggleHost = async (name) => {
    if (compact) await navTo(page, compact, `Host ${name}`);
    else await (await hostChip(page, `Host ${name}`)).click();
    await settle(page, 800);
  };
  await openApp(page, compact);
  await addSecondHost(page, compact);
  await openMultica(page, compact);
  if (compact) await phoneNavigation(page);
  await (await hostChip(page, "Host Build box")).waitFor({ timeout: 30_000 });
  await toInbox();
  await page.getByLabel("On Build box", { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });

  // Options from both hosts: "on-call" only Build box has, tagged with it; Host is offered.
  await openMenu();
  await anyRole("Search filters").fill("on-c");
  const onCall = page.getByRole("checkbox", { name: "Label: on-call (Build box)" }).filter({ visible: true }).first();
  await onCall.waitFor({ timeout: 10_000 });
  await settle(page, 300);
  await shoot(page, `${label}-inbox-filters-hosts-options`);
  await onCall.click();
  await anyRole("Search filters").fill("");
  await closeMenu();
  // Laptop has no such label: its rows go, with a quiet line saying why.
  const note = page.getByText("Laptop has no label “on-call”", { exact: true }).filter({ visible: true }).first();
  await note.waitFor({ timeout: 10_000 });
  const shown = await page.getByRole("button", { name: /, (un)?read$/ }).filter({ visible: true }).evaluateAll((els) => els.map((el) => el.closest("[aria-label]")?.getAttribute("aria-label")));
  console.log(`${label}: on-call shows ${shown.length} row(s), with "Laptop has no label “on-call”"`);
  await shoot(page, `${label}-inbox-filters-hosts-quiet`);

  // Hide Build box: the on-call filter has nothing to apply to and is kept, not deleted.
  await toggleHost("Build box");
  await toInbox();
  if ((await switcher().getAttribute("aria-label")) !== "Inbox filter: none") throw new Error(`${label}: a filter for Build box only still applies with Build box hidden: ${await switcher().getAttribute("aria-label")}`);
  await anyRole("Not applied here: Label: on-call").waitFor({ timeout: 5000 });
  await shoot(page, `${label}-inbox-filters-hosts-ignored`);
  console.log(`${label}: with Build box hidden, on-call is kept, struck through`);
  // Save a preset with only Laptop shown: Unread.
  await page.getByRole("switch", { name: "Unread only" }).filter({ visible: true }).first().click();
  await openMenu();
  await anyRole("Save current filter").click();
  await anyRole("Name for this filter").fill("Laptop unread");
  await button("Save the name").click();
  await settle(page, 800);
  await closeMenu();
  const presetsFile = join(secondHome, "plugin-data", "multica", "inbox-presets.json");
  const onBuildBox = () => (existsSync(presetsFile) ? readFileSync(presetsFile, "utf8").includes("Laptop unread") : false);
  if (onBuildBox()) throw new Error(`${label}: the preset reached Build box while it was hidden`);
  // Show Build box again: the preset reaches it (one repair write), and on-call applies again.
  await toggleHost("Build box");
  await toInbox();
  const deadline = Date.now() + 15_000;
  while (!onBuildBox() && Date.now() < deadline) await page.waitForTimeout(300);
  if (!onBuildBox()) throw new Error(`${label}: the preset saved while Build box was hidden never reached it`);
  console.log(`${label}: a preset saved with Build box hidden reached it once shown`);
  await openMenu();
  await anyRole("Saved filter: Laptop unread").waitFor({ timeout: 5000 });
  await shoot(page, `${label}-inbox-filters-hosts-preset`);
  await anyRole("Saved filter: Laptop unread").click();
  await closeMenu();

  // Build box stops while filtered: the filter stays, its rows stay dimmed.
  const before = await switcher().getAttribute("aria-label");
  secondDaemon("stop");
  try {
    await waitForBuildBoxStatus(page, compact, true);
    await assertNoBuildBoxWarning(page);
    await settle(page, 800);
    if ((await switcher().getAttribute("aria-label")) !== before) throw new Error(`${label}: the filter changed when Build box stopped`);
    await openMenu();
    await settle(page, 300);
    await shoot(page, `${label}-inbox-filters-hosts-down`);
    await closeMenu();
    console.log(`${label}: Build box stopped while filtered; the filter stayed (${before})`);
  } finally {
    secondDaemon("start");
  }
  await page.close();
}

// Follow-up to #138 (`--only inbox-filters-old --second-home <home-b>`): Build box runs the plugin from
// before #141 (start it from a checkout of that commit). Its rows lack the new fields and it has no
// filter options, presets or scoped bulk. Filters it can answer apply to its rows; the others leave
// its rows out with the update line; a scoped bulk never calls it; nothing fails on the page.
async function shootInboxFiltersOld(context, label, compact) {
  const page = await context.newPage();
  const problems = [];
  page.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error" || /multica\.inbox\.(filter-options|presets|bulk-rows)/.test(message.text())) problems.push(`console ${message.type()}: ${message.text().slice(0, 300)}`);
  });
  const button = (name) => page.getByRole("button", { name, exact: true }).filter({ visible: true }).first();
  const anyRole = (name) => page.getByLabel(name, { exact: true }).filter({ visible: true }).first();
  const rowNames = async () => page.getByRole("button", { name: /, (un)?read$/ }).filter({ visible: true }).evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")));
  // Inbox rows with Build box's tag (the navigation has host tags too).
  const buildBoxRows = () => page.getByRole("button", { name: /, (un)?read$/ }).filter({ visible: true, has: page.getByLabel("On Build box", { exact: true }) });
  const switcher = () => page.getByRole("button", { name: /^Inbox filter: / }).filter({ visible: true }).first();
  const menuOpen = () => anyRole("Search filters").isVisible().catch(() => false);
  const openMenu = async () => {
    if (!(await menuOpen())) await switcher().click();
    await anyRole("Search filters").waitFor({ timeout: 10_000 });
    await settle(page, 300);
  };
  const closeMenu = async () => {
    if (!(await menuOpen())) return;
    if (compact) await button("Done filtering").click();
    else
      for (let i = 0; i < 3 && (await menuOpen()); i++) {
        await anyRole("Search filters").focus();
        await page.keyboard.press("Escape");
        await page.waitForTimeout(200);
      }
    await anyRole("Search filters").waitFor({ state: "hidden", timeout: 5000 }).catch(() => {});
    await settle(page, 400);
  };
  const pick = async (query, name) => {
    await openMenu();
    await anyRole("Search filters").fill(query);
    await page.getByRole("checkbox", { name }).filter({ visible: true }).first().click();
    await anyRole("Search filters").fill("");
    await closeMenu();
    await settle(page, 800);
  };
  const clear = async () => {
    await openMenu();
    await anyRole("Saved filter: All").click();
    await closeMenu();
  };
  await openApp(page, compact);
  await addSecondHost(page, compact);
  await openMultica(page, compact);
  if (compact) await phoneNavigation(page);
  await (await hostChip(page, "Host Build box")).waitFor({ timeout: 30_000 });
  await navTo(page, compact, /^Inbox, \d+ unread$/);
  await buildBoxRows().first().waitFor({ timeout: 30_000 });
  // The screen is drawn by the copy of the plugin on the host Paseo's header picker names: Laptop's
  // (the new one), showing both hosts' rows.
  if ((await pickerLabel(page)) !== "Laptop") {
    await pickHost(page, "Laptop");
    // A phone stays on the inbox, now Laptop's; wide layouts go back to it.
    if (!compact) await navTo(page, compact, /^Inbox, \d+ unread$/);
  }
  await switcher().waitFor({ timeout: 30_000 });
  await buildBoxRows().first().waitFor({ timeout: 30_000 });
  await settle(page, 2500);
  const all = await rowNames();
  const old = await buildBoxRows().count();
  console.log(`${label}: ${all.length} rows, ${old} from Build box (old plugin)`);

  // Unread: both hosts answer it.
  await page.getByRole("switch", { name: "Unread only" }).filter({ visible: true }).first().click();
  await settle(page, 800);
  const unreadOld = await buildBoxRows().count();
  if (unreadOld === 0) throw new Error(`${label}: Unread left out Build box's rows, which can answer it`);
  if ((await rowNames()).some((name) => !name.endsWith(", unread"))) throw new Error(`${label}: Unread shows a read row`);
  console.log(`${label}: Unread keeps ${unreadOld} Build box rows`);
  // Scoped bulk with Build box rows shown: only Laptop is called; Build box is said to need an update.
  const buildLog = join(secondHome, "fake-multica", "calls.log");
  const mark = readFileSync(buildLog, "utf8").length;
  await button("Inbox actions").click();
  await settle(page, 400);
  await shoot(page, `${label}-inbox-filters-old-bulk`);
  const markRead = page.getByRole("button", { name: /^Mark \d+ matching as read$/ }).filter({ visible: true }).first();
  const markLabel = await markRead.getAttribute("aria-label");
  await page.getByText(/^Build box needs a plugin update for bulk actions/).filter({ visible: true }).first().waitFor({ timeout: 5000 });
  await markRead.click();
  await settle(page, 2500);
  const buildCalls = readFileSync(buildLog, "utf8").slice(mark);
  if (/inbox (read|archive)/.test(buildCalls)) throw new Error(`${label}: the scoped bulk called Build box: ${buildCalls}`);
  if ((await buildBoxRows().count()) !== unreadOld) throw new Error(`${label}: Build box's rows changed after a scoped bulk that must not touch them`);
  console.log(`${label}: "${markLabel}" read Laptop's rows only; Build box untouched`);
  await clear();

  // Status (by name) and From (by name, an old row has no actor id) answer on Build box too.
  await pick("in progress", /^Status: In Progress/);
  const statusOld = await buildBoxRows().count();
  console.log(`${label}: Status: In Progress keeps ${statusOld} Build box rows`);
  if (statusOld === 0) throw new Error(`${label}: Status left out Build box's rows`);
  await clear();
  // Label: Build box can't answer; its rows go, with the update line.
  await pick("bug", /^Label: bug/);
  // (Rows that leave fade out first.)
  for (let i = 0; i < 25 && (await buildBoxRows().count()) !== 0; i++) await page.waitForTimeout(200);
  if ((await buildBoxRows().count()) !== 0) {
    const where = await buildBoxRows().evaluateAll((els) => els.map((el) => { const r = el.getBoundingClientRect(); let at = el; while (at && !/, (un)?read$/.test(at.getAttribute?.("aria-label") ?? "")) at = at.parentElement; return `${at?.getAttribute("aria-label")} @${Math.round(r.x)},${Math.round(r.y)} op ${getComputedStyle(el.closest("[style]") ?? el).opacity}`; }));
    throw new Error(`${label}: a label filter shows Build box's unfiltered rows: ${where.join("; ")}`);
  }
  await page.getByText("Build box needs a plugin update to filter by label", { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 5000 });
  // Issue #189: under it, how to update Build box; its plugin predates the update RPCs, so by hand.
  await page.getByText("Update Build box by hand: paseo plugin update multica", { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 15_000 });
  await shoot(page, `${label}-inbox-filters-old-label`);
  console.log(`${label}: Label: bug leaves Build box out with the update line, and says how to update it`);
  await clear();
  // Presets still work with one host that has none.
  await openMenu();
  await anyRole("Saved filter: Mentions & assigned").click();
  await closeMenu();
  await clear();
  if (problems.length) throw new Error(`${label}: errors on the page:\n${problems.join("\n")}`);
  console.log(`${label}: no errors on the page`);
  await page.close();
}

// Inbox filters (issue #138, `--only inbox-filters`, a fresh daemon per size; `--second-home` with an
// Operations fake adds the two-host pass). Checks what the issue asks and shoots each switcher state.
async function shootInboxFilters(context, label, compact) {
  const page = await context.newPage();
  const button = (name) => page.getByRole("button", { name, exact: true }).filter({ visible: true }).first();
  const anyRole = (name) => page.getByLabel(name, { exact: true }).filter({ visible: true }).first();
  const rowsShown = async () => page.getByRole("button", { name: /, (un)?read$/ }).filter({ visible: true }).count();
  const rowNames = async () => (await page.getByRole("button", { name: /, (un)?read$/ }).filter({ visible: true }).evaluateAll((els) => els.map((el) => el.getAttribute("aria-label"))));
  const switcher = () => page.getByRole("button", { name: /^Inbox filter: / }).filter({ visible: true }).first();
  // The "All" row's count in the menu: every row of the tab.
  const countAll = async () => {
    await openMenu();
    const text = await anyRole("Saved filter: All").innerText();
    await closeMenu();
    return Number(/(\d+)/.exec(text)[1]);
  };
  const switcherSays = async () => (await switcher().getAttribute("aria-label")).replace(/^Inbox filter: /, "");
  const expectSwitcher = async (want, where) => {
    const deadline = Date.now() + 8000;
    let seen = "";
    while (Date.now() < deadline) {
      seen = await switcherSays().catch(() => "");
      if (seen === want) return;
      await page.waitForTimeout(200);
    }
    throw new Error(`${label}: ${where}: the switcher says "${seen}", expected "${want}"`);
  };
  const openMenu = async () => {
    await switcher().click();
    await anyRole("Search filters").waitFor({ timeout: 10_000 });
    await settle(page, 400);
  };
  const menuOpen = () => anyRole("Search filters").isVisible().catch(() => false);
  // Esc clears the search, then closes the menu (wide); the sheet has Done.
  const closeMenu = async () => {
    if (!(await menuOpen())) return;
    if (compact) await button("Done filtering").click();
    else {
      await anyRole("Search filters").focus();
      for (let i = 0; i < 3 && (await menuOpen()); i++) {
        await page.keyboard.press("Escape");
        await page.waitForTimeout(200);
      }
    }
    await anyRole("Search filters").waitFor({ state: "hidden", timeout: 5000 }).catch(() => {});
    await settle(page, 400);
    if (await menuOpen()) throw new Error(`${label}: the filter menu didn't close`);
  };
  await openApp(page, compact);
  await openMultica(page, compact);
  await navTo(page, compact, /^Inbox, \d+ unread$/);
  await page.getByRole("button", { name: /, (un)?read$/ }).first().waitFor({ timeout: 30_000 });
  await settle(page, 1200);
  const total = await rowsShown();
  await expectSwitcher("none", "no filter");
  await shoot(page, `${label}-inbox-filters-none`);
  console.log(`${label}: ${total} rows, switcher "none"`);
  await openMenu();
  await shoot(page, `${label}-inbox-filters-menu`);
  // Type-ahead across every filter: "ment" finds Type: Mentions; Enter picks it.
  await anyRole("Search filters").click();
  await page.keyboard.type("ment");
  await settle(page, 300);
  await shoot(page, `${label}-inbox-filters-search`);
  await page.keyboard.press("Enter");
  await settle(page, 400);
  await closeMenu();
  await expectSwitcher("1 filter", "after picking Mentions");
  const mentions = await rowsShown();
  const countLabel = await page.getByLabel(/^\d+ of \d+ shown$/).filter({ visible: true }).first().getAttribute("aria-label");
  console.log(`${label}: Type: Mentions shows ${mentions} of ${total} (${countLabel})`);
  if (!(mentions > 0 && mentions < total)) throw new Error(`${label}: Mentions should narrow the list`);
  if (countLabel !== `${mentions} of ${total} shown`) throw new Error(`${label}: the count beside the tab says "${countLabel}"`);
  await button("Change filter Type: Mentions").waitFor({ timeout: 5000 });
  // The tab and board count the entire side even with filters applied.
  const navUnread = async () =>
    Number(/Needs me\s*(\d+)/.exec(await page.getByRole("tab", { name: "Show Needs me" }).filter({ visible: true }).first().innerText())[1]);
  const filteredUnread = await page.getByRole("button", { name: /, unread$/ }).filter({ visible: true }).count();
  if ((await navUnread()) <= filteredUnread) throw new Error(`${label}: the navigation's unread count follows the filter`);
  await shoot(page, `${label}-inbox-filters-unsaved`);

  // The filter never resets by itself: other tabs, a ticket, another screen, a reload.
  const same = async (where) => {
    await expectSwitcher("1 filter", where);
    await page.getByRole("tab", { name: "Show Needs me" }).filter({ visible: true }).first().waitFor({ timeout: 10_000 });
    const tabSelected = await page.getByRole("tab", { name: "Show Needs me" }).filter({ visible: true }).first().getAttribute("aria-selected");
    if (tabSelected === "true") {
      await page.getByRole("button", { name: /, (un)?read$/ }).first().waitFor({ timeout: 30_000 });
      await settle(page, 600);
      const now = await rowsShown();
      if (now !== mentions) throw new Error(`${label}: ${where}: ${now} rows, expected ${mentions}`);
    }
    console.log(`${label}: filter kept ${where}`);
  };
  await page.getByRole("tab", { name: "Show Archived" }).filter({ visible: true }).first().click();
  await settle(page, 800);
  await expectSwitcher("1 filter", "on the Archived tab");
  await page.getByRole("tab", { name: "Show Needs me" }).filter({ visible: true }).first().click();
  await settle(page, 800);
  await same("after Archived and back");
  await page.getByRole("button", { name: /, (un)?read$/ }).filter({ visible: true }).first().click();
  await page.getByRole("textbox", { name: "Comment", exact: true }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
  await settle(page, 800);
  if (compact) {
    await page.goBack();
    await settle(page, 800);
  }
  await same("after opening a row");
  const wholeUnread = await navUnread();
  await navTo(page, compact, /^Issues/);
  await boardReady(page);
  await page.getByRole("button", { name: `Inbox, ${wholeUnread} unread` }).filter({ visible: true }).first().waitFor();
  await navTo(page, compact, /^Inbox, \d+ unread$/);
  await same("after the board and back");
  await page.reload();
  await passOnboarding(page, compact);
  await openMultica(page, compact).catch(() => {});
  if (compact) await page.getByRole("button", { name: "New issue", exact: true }).waitFor({ timeout: 30_000 }).catch(() => {});
  if (!(await switcher().isVisible().catch(() => false))) await navTo(page, compact, /^Inbox, \d+ unread$/);
  await same("after a reload");
  if ((await navUnread()) !== wholeUnread) throw new Error(`${label}: the navigation's unread count changed with the filter`);

  // Save it as a preset: the switcher names it and the chips go.
  await openMenu();
  await anyRole("Save current filter").click();
  await anyRole("Name for this filter").fill("My mentions");
  await settle(page, 200);
  await shoot(page, `${label}-inbox-filters-save`);
  await button("Save the name").click();
  await settle(page, 600);
  await closeMenu();
  await expectSwitcher("My mentions", "after saving");
  if (await page.getByRole("button", { name: /^Change filter / }).filter({ visible: true }).count()) throw new Error(`${label}: chips shown under a preset`);
  await shoot(page, `${label}-inbox-filters-preset`);
  // Changed since: "• edited", with Update, Save as new and Revert in the menu.
  await page.getByRole("switch", { name: "Unread only" }).filter({ visible: true }).first().click();
  await expectSwitcher("My mentions • edited", "after turning Unread on");
  await shoot(page, `${label}-inbox-filters-edited`);
  // One line: Unread and the switcher (with a preset's name and "edited") side by side.
  {
    const unreadBox = await page.getByRole("switch", { name: "Unread only" }).filter({ visible: true }).first().boundingBox();
    const switcherBox = await switcher().boundingBox();
    if (Math.abs(unreadBox.y - switcherBox.y) > 1 || switcherBox.x + switcherBox.width > SIZES[label].width) throw new Error(`${label}: the filter row isn't one line (${JSON.stringify({ unreadBox, switcherBox })})`);
    console.log(`${label}: filter row one line, switcher ${Math.round(switcherBox.width)}x${Math.round(switcherBox.height)}`);
  }
  await openMenu();
  await anyRole("Update My mentions").waitFor({ timeout: 5000 });
  await anyRole("Save as new filter").waitFor({ timeout: 5000 });
  await shoot(page, `${label}-inbox-filters-edited-menu`);
  await anyRole("Revert My mentions").click();
  await settle(page, 400);
  await closeMenu();
  await expectSwitcher("My mentions", "after Revert");

  // Phone: a long press on the Inbox tab opens the presets.
  if (compact) {
    const tab = page.getByRole("tab", { name: "Show Needs me" }).filter({ visible: true }).first();
    const box = await tab.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(900);
    await page.mouse.up();
    await anyRole("Saved filter: All").waitFor({ timeout: 5000 });
    await settle(page, 400);
    await shoot(page, `${label}-inbox-filters-long-press`);
    await closeMenu();
    console.log(`${label}: a long press on the Inbox tab opened the presets`);
  }

  // Presets from the keyboard (wide): ] and [ cycle All and the presets.
  if (!compact) {
    await page.locator("body").click({ position: { x: 1200, y: 600 } });
    await page.keyboard.press("]");
    await expectSwitcher("none", "] after the last preset");
    await page.keyboard.press("]");
    await expectSwitcher("Mentions & assigned", "] from All");
    await page.keyboard.press("[");
    await expectSwitcher("none", "[ back to All");
    // Shift+U toggles Unread, F opens the menu.
    await page.keyboard.press("Shift+U");
    await expectSwitcher("1 filter", "Shift+U");
    await page.keyboard.press("Shift+U");
    await expectSwitcher("none", "Shift+U again");
    await page.keyboard.press("f");
    await anyRole("Search filters").waitFor({ timeout: 5000 });
    await closeMenu();
    console.log(`${label}: ] [ Shift+U and F work`);
  }

  // Scoped bulk actions: only the matching rows change, by id, never the whole-inbox route.
  await openMenu();
  await anyRole("Saved filter: Mentions & assigned").click();
  await settle(page, 400);
  await closeMenu();
  await expectSwitcher("Mentions & assigned", "picking the starter");
  const scoped = await rowNames();
  const allBefore = await countAll();
  const before = await navUnread();
  const unreadScoped = scoped.filter((name) => / unread$/.test(name)).length;
  const callsLog = join(home, "fake-multica", "calls.log");
  const mark = readFileSync(callsLog, "utf8").length;
  await button("Inbox actions").click();
  await settle(page, 400);
  await shoot(page, `${label}-inbox-filters-bulk`);
  if (unreadScoped) {
    await button(`Mark ${unreadScoped} matching as read`).click();
    await settle(page, 1500);
    const calls = readFileSync(callsLog, "utf8").slice(mark);
    if (!/inbox read [0-9a-f-]{36}/.test(calls) || /inbox read --all|inbox read-all|mark-all/.test(calls)) throw new Error(`${label}: a scoped Mark as read called: ${calls}`);
    const after = await navUnread();
    if (after !== before - unreadScoped) throw new Error(`${label}: unread went ${before} -> ${after}, expected -${unreadScoped}`);
    console.log(`${label}: marked ${unreadScoped} matching as read (${before} -> ${after} unread); the others stay unread`);
    await button("Inbox actions").click();
    await settle(page, 400);
  }
  await button(`Archive ${scoped.length} matching`).click();
  await settle(page, 400);
  await page.getByText(new RegExp(`^Archive ${scoped.length} matching notifications\\?`)).filter({ visible: true }).first().waitFor({ timeout: 5000 });
  await shoot(page, `${label}-inbox-filters-bulk-confirm`);
  await button("Confirm archive all").click();
  await settle(page, 1500);
  const empty = page.getByText("No notifications match these filters", { exact: true }).filter({ visible: true }).first();
  await empty.waitFor({ timeout: 10_000 });
  const allAfter = await countAll();
  if (allAfter !== allBefore - scoped.length) throw new Error(`${label}: archive matching took ${allBefore - allAfter} rows, expected ${scoped.length}`);
  console.log(`${label}: archived ${scoped.length} matching; ${allAfter} others left in the inbox`);
  await shoot(page, `${label}-inbox-filters-empty`);
  await button("Clear filters").click();
  await expectSwitcher("none", "Clear filters in the empty state");

  // A label on no ticket is offered, with 0, after those that match.
  await openMenu();
  await anyRole("Search filters").fill("secur");
  await settle(page, 300);
  const security = page.getByRole("checkbox", { name: /^Label: security/ }).filter({ visible: true }).first();
  await security.waitFor({ timeout: 5000 });
  if (!/\b0\b/.test(await security.innerText())) throw new Error(`${label}: the unused label doesn't show 0`);
  await anyRole("Search filters").fill("");
  await closeMenu();

  // Delete a preset, then Undo.
  await openMenu();
  await button("Manage saved filter My mentions").click();
  await button("Delete My mentions").click();
  await settle(page, 400);
  await button("Undo delete My mentions").waitFor({ timeout: 5000 });
  await shoot(page, `${label}-inbox-filters-deleted`);
  await button("Undo delete My mentions").click();
  await anyRole("Saved filter: My mentions").waitFor({ timeout: 5000 });
  await closeMenu();
  console.log(`${label}: deleted and restored a preset`);

  // Dark, and with the Multica theme off: the bar and the menu in each.
  await openMenu();
  await anyRole("Saved filter: My mentions").click();
  await settle(page, 300);
  if (compact) await closeMenu();
  await page.emulateMedia({ colorScheme: "dark" });
  await settle(page, 800);
  if (!(await menuOpen())) await openMenu();
  await shoot(page, `${label}-inbox-filters-dark`);
  await closeMenu();
  await page.emulateMedia({ colorScheme: SCHEME });
  await page.evaluate(() => localStorage.setItem("@paseo:plugin-device-settings:multica/appearance", JSON.stringify({ version: 1, values: { multicaTheme: false } })));
  await page.reload();
  await passOnboarding(page, compact);
  await openMultica(page, compact).catch(() => {});
  if (compact) await page.getByRole("button", { name: "New issue", exact: true }).waitFor({ timeout: 30_000 }).catch(() => {});
  if (!(await switcher().isVisible().catch(() => false))) await navTo(page, compact, /^Inbox, \d+ unread$/);
  await expectSwitcher("My mentions", "with the Multica theme off");
  await openMenu();
  await shoot(page, `${label}-inbox-filters-paseo-theme`);
  await closeMenu();
  return page;
}

// --only notices (issue #157; a fresh daemon per size): a notification on no ticket (Multica's "Quick
// create failed", `issue_id: null`) is an inbox row that opens a detail (the pane on wide layouts, a
// sheet on a phone), reads and archives by its own id, offers no Snooze; and a chat turn shows on the
// Agents page as "Chat: <title>" (never "No issue") and in Working's Chats section, both opening it.
async function shootNotices(context, label, compact) {
  const page = await context.newPage();
  const visible = (locator) => locator.filter({ visible: true }).first();
  const calls = () => readFileSync(join(home, "fake-multica", "calls.log"), "utf8");
  const until = async (what, test, ms = 5000) => {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      if (await test()) return;
      await page.waitForTimeout(150);
    }
    throw new Error(`${label}: ${what}`);
  };
  const row = (state) => visible(page.getByRole("button", { name: state ? `Quick create failed, ${state}` : /^Quick create failed, (un)?read$/ }));
  const noticeId = JSON.parse(readFileSync(join(home, "fake-multica", "state.json"), "utf8")).notifications.find((item) => item.type === "quick_create_failed").id;
  await openApp(page, compact);
  await openMultica(page, compact);
  await navTo(page, compact, /^Inbox, \d+ unread$/);
  await row("unread").waitFor({ timeout: 30_000 });
  await settle(page, 800);
  if (!compact) {
    // Archiving the ticket above it moves on to the notice, with the ticket's Undo row beside it.
    await visible(page.getByRole("button", { name: /^Push notifications arrive twice.*, (un)?read$/ })).click();
    await visible(page.getByRole("button", { name: "Archive this ticket", exact: true })).click();
    await visible(page.getByText(/Quick create didn't make a ticket/)).waitFor({ timeout: 10_000 });
    await visible(page.getByTestId("undo-row")).waitFor({ timeout: 5000 });
    await visible(page.getByRole("button", { name: "Undo", exact: true })).click();
    await visible(page.getByRole("button", { name: /^Push notifications arrive twice.*, (un)?read$/ })).waitFor({ timeout: 10_000 });
    await until("Undo didn't bring the ticket back", async () => calls().includes("inbox unarchive"));
    await settle(page, 600);
    // Its row menu has no Snooze: Multica refuses to snooze a notification on no ticket.
    await visible(page.getByRole("button", { name: /^Actions for Quick create failed/ })).click();
    await visible(page.getByRole("button", { name: "Archive", exact: true })).waitFor({ timeout: 5000 });
    if (await page.getByRole("button", { name: "Snooze", exact: true }).filter({ visible: true }).count()) throw new Error(`${label}: the notice's menu offers Snooze`);
    await page.keyboard.press("Escape");
    await settle(page, 300);
  }
  // (On wide layouts the step above already showed it, which read it.)
  await row(compact ? "unread" : null).click();
  await visible(page.getByText(/daily token budget/)).waitFor({ timeout: 10_000 });
  await visible(page.getByText(/Quick create didn't make a ticket/)).waitFor({ timeout: 5000 });
  if (!compact) await visible(page.getByText("Notification", { exact: true })).waitFor({ timeout: 5000 });
  await until("opening the notice didn't read it by its id", async () => calls().includes(`inbox read ${noticeId}`));
  if (calls().includes("inbox read --issue \n") || /inbox read --issue\s*$/m.test(calls())) throw new Error(`${label}: read with an empty --issue`);
  await settle(page, 600);
  await shoot(page, `${label}-inbox-notice`);
  await visible(page.getByRole("button", { name: "Mark this notification unread", exact: true })).click();
  await until("Mark unread didn't reach Multica", async () => calls().includes(`inbox unread ${noticeId}`));
  if (compact) await row("unread").waitFor({ timeout: 5000 });
  if (compact) {
    await row("unread").click();
    await visible(page.getByText(/daily token budget/)).waitFor({ timeout: 10_000 });
  }
  await visible(page.getByRole("button", { name: "Archive this notification", exact: true })).click();
  await until("Archive didn't reach Multica", async () => calls().includes(`inbox archive ${noticeId}`));
  await row().waitFor({ state: "hidden", timeout: 5000 });
  if (!compact) {
    // Z right after archiving it from its pane brings the notice back, once and by its id.
    const unarchives = () => calls().split("\n").filter((line) => line.includes(`inbox unarchive ${noticeId}`)).length;
    await settle(page, 400);
    await page.keyboard.press("z");
    await until("Z didn't unarchive the notice by its id", async () => unarchives() > 0);
    await row().waitFor({ timeout: 5000 });
    await settle(page, 800);
    if (unarchives() !== 1) throw new Error(`${label}: Z unarchived the notice ${unarchives()} times`);
    console.log(`${label}: Z after archiving the notice brought it back once`);
    await visible(page.getByRole("button", { name: "Archive this notification", exact: true })).click();
    await until("Archive didn't reach Multica again", async () => calls().split("\n").filter((line) => line.includes(`inbox archive ${noticeId}`)).length > 1);
    await row().waitFor({ state: "hidden", timeout: 5000 });
  }
  if (/inbox (read|archive) --all|mark-all/.test(calls())) throw new Error(`${label}: a notice action touched every row`);
  console.log(`${label}: the notice opened, read, unread and archived by its id`);

  await navTo(page, compact, /^Agents/);
  const chatRun = visible(page.getByRole("button", { name: /^Chat: Changelog wording for the next release, / }));
  await chatRun.waitFor({ timeout: 30_000 });
  await visible(page.getByRole("button", { name: /^Quick create, failed/ })).waitFor({ timeout: 5000 });
  if (await page.getByText(/^No issue/).filter({ visible: true }).count()) throw new Error(`${label}: the Agents page says "No issue"`);
  await settle(page, 600);
  await shoot(page, `${label}-agents-chat-run`);
  await chatRun.click();
  await visible(page.getByText("Changelog wording for the next release", { exact: true })).waitFor({ timeout: 10_000 });
  await until("the chat run didn't open its chat", async () => (await page.getByRole("textbox").filter({ visible: true }).count()) > 0);
  await page.keyboard.press("Escape");
  await settle(page, 600);
  if (compact) {
    const close = page.getByRole("button", { name: /^Close/ }).filter({ visible: true });
    if (await close.count()) await close.first().click();
    await settle(page, 400);
  }
  await navTo(page, compact, /^Working, /);
  const chatRow = visible(page.getByRole("button", { name: "Chat: Changelog wording for the next release, Docs Bot is replying", exact: true }));
  await chatRow.waitFor({ timeout: 30_000 });
  await settle(page, 600);
  await shoot(page, `${label}-working-chats`);
  console.log(`${label}: the chat turn shows on Agents and in Working`);
  await page.close();
}

async function checkInboxCreateTarget(page, compact) {
  const create = page.getByRole("button", { name: "Create ticket", exact: true }).filter({ visible: true }).first();
  const box = await create.boundingBox();
  const actions = await page.getByLabel("Inbox actions", { exact: true }).filter({ visible: true }).first().boundingBox();
  const { width, height } = page.viewportSize();
  if (!box || !actions || box.x < 0 || box.y < 0 || box.x + box.width > actions.x || actions.x + actions.width > width || box.y + box.height > height || (compact && (box.width < 44 || box.height < 44))) {
    throw new Error(`Inbox create target is clipped or too small at ${width}: ${JSON.stringify({ box, actions })}`);
  }
  return box;
}

// --only inbox-usability (issue #151; a fresh daemon per size): Undo after archiving returns to the
// archived ticket with its row in place (phone: in place of the next ticket; desktop: selected, in view,
// never counted "new"); the snooze choices work from the keyboard (desktop: H focuses the first, arrows
// move, Enter snoozes, Esc closes and gives focus back; the row menu's too) and each says when the
// ticket comes back, with Pick a time; the Unread switch is off and disabled on the Snoozed tab and
// doesn't filter the Inbox tab behind it.
async function shootInboxUsability(context, label, compact) {
  const page = await context.newPage();
  const visible = (locator) => locator.filter({ visible: true }).first();
  const button = (name) => visible(page.getByRole("button", { name, exact: true }));
  const rowName = (title) => new RegExp(`^${title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}, (un)?read$`);
  const rowNames = () => page.getByRole("button", { name: /, (un)?read$/ }).filter({ visible: true }).evaluateAll((els) => els.map((el) => el.getAttribute("aria-label").replace(/, (un)?read$/, "")));
  const fresh = () => page.getByRole("button", { name: /^Show \d+ new notifications?$/ }).filter({ visible: true }).count();
  const until = async (what, test, ms = 5000) => {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      if (await test()) return;
      await page.waitForTimeout(150);
    }
    throw new Error(`${label}: ${what}`);
  };
  const selectedRow = async () => {
    const row = page.getByTestId("inbox-row-selected").filter({ visible: true });
    return (await row.count()) ? (await row.first().getAttribute("aria-label")).replace(/, (un)?read$/, "") : null;
  };
  const focused = () => page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.tagName ?? null);
  const LUM2 = "Show the order summary above the fold on small screens";
  await openApp(page, compact);
  await openMultica(page, compact);
  await navTo(page, compact, /^Inbox, \d+ unread$/);
  await page.getByRole("button", { name: /, (un)?read$/ }).first().waitFor({ timeout: 30_000 });
  await settle(page, 1200);

  const notification = button(rowName(LUM2));
  const comment = visible(page.getByRole("textbox", { name: "Comment", exact: true }));
  await notification.click();
  await comment.waitFor();
  if (compact) {
    await page.goBack();
  } else {
    // Go to Inbox while its detail pane is still open.
    await page.keyboard.press("g");
    await page.keyboard.press("i");
  }
  await comment.waitFor({ state: "hidden", timeout: 5000 });
  await notification.waitFor();
  if (!compact) {
    await notification.click();
    await comment.waitFor();
  }
  await navTo(page, compact, /^Inbox, \d+ unread$/);
  await notification.waitFor();
  await comment.waitFor({ state: "hidden" });
  await shoot(page, `${label}-inbox-return`);
  console.log(`${label}: returning to Inbox shows the list with no ticket open`);

  // Create from the header. Closing keeps the Inbox and its unsent draft.
  const create = button("Create ticket");
  await checkInboxCreateTarget(page, compact);
  await shoot(page, `${label}-inbox-create`);
  await create.click();
  await page.getByRole("radio", { name: "Write it myself" }).click();
  const title = page.getByRole("textbox", { name: "Title", exact: true });
  const draft = "Check the checkout confirmation";
  await title.fill(draft);
  await button("Close").click();
  await title.waitFor({ state: "hidden" });
  await button(rowName(LUM2)).waitFor();
  await create.click();
  await title.waitFor();
  if ((await title.inputValue()) !== draft) throw new Error("Inbox lost the new ticket draft");
  await visible(page.getByRole("switch", { name: "Create another" })).click();
  await page.getByText("Create", { exact: true }).click();
  await button(/^Open LUM-\d+$/).waitFor();
  await button("Close").click();
  await title.waitFor({ state: "hidden" });

  // 1. Undo after archive.
  const before = await rowNames();
  console.log(`${label}: rows before: ${before.length}`);
  if (compact) {
    await visible(page.getByRole("button", { name: rowName(LUM2) })).click();
    await visible(page.getByText(LUM2, { exact: true })).waitFor({ timeout: 30_000 });
    await settle(page, 800);
    await button("Archive this ticket").click();
    await visible(page.getByText("Archived LUM-2.", { exact: true })).waitFor({ timeout: 5000 });
    await until("the next ticket didn't open after Archive", async () => !(await page.getByText(LUM2, { exact: true }).filter({ visible: true }).count()));
    await settle(page, 600);
    await shoot(page, `${label}-inbox-undo-archived`);
    await button("Undo").click();
    await until("Undo didn't reopen LUM-2 in place of the next ticket", async () => (await page.getByText(LUM2, { exact: true }).filter({ visible: true }).count()) > 0);
    await button("Archive this ticket").waitFor({ timeout: 5000 });
    await settle(page, 800);
    await shoot(page, `${label}-inbox-undo-reopened`);
    await page.goBack();
    await settle(page, 1000);
  } else {
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press("j");
    const first = before[0];
    await until(`J didn't select ${first}`, async () => (await selectedRow()) === first);
    await settle(page, 800);
    await page.keyboard.press("e");
    await until(`E didn't archive ${first}`, async () => !(await rowNames()).includes(first));
    await settle(page, 600);
    await page.keyboard.press("z");
    await until(`Z didn't bring ${first} back`, async () => (await rowNames()).includes(first));
    await until(`${first} isn't selected after Z`, async () => (await selectedRow()) === first);
    await settle(page, 800);
    await shoot(page, `${label}-inbox-undo-key`);
    // The same with the Undo button, from the second row.
    const second = (await rowNames())[1];
    await visible(page.getByRole("button", { name: rowName(second) })).click();
    await settle(page, 800);
    await button("Archive this ticket").click();
    await until(`Archive didn't take ${second}`, async () => !(await rowNames()).includes(second));
    await settle(page, 400);
    await button("Undo").click();
    await until(`Undo didn't bring ${second} back`, async () => (await rowNames()).includes(second));
    await until(`${second} isn't selected after Undo`, async () => (await selectedRow()) === second, 3000);
    if (!(await visible(page.getByText(second, { exact: true }).last()).isVisible())) throw new Error(`${label}: the pane doesn't show ${second} after Undo`);
    await settle(page, 800);
    await shoot(page, `${label}-inbox-undo-button`);
  }
  const after = await rowNames();
  if (after.join("\n") !== before.join("\n")) throw new Error(`${label}: after Undo the rows moved:\n${before.join("\n")}\n---\n${after.join("\n")}`);
  if (await fresh()) throw new Error(`${label}: the restored row is counted as new`);
  console.log(`${label}: Undo restored the row in place, not counted new`);

  // 2 and 3. The snooze choices: when each ends, the keyboard (desktop), Pick a time.
  const calls = join(home, "fake-multica", "calls.log");
  const snoozeCalls = () => readFileSync(calls, "utf8").split("\n").filter((line) => / inbox snooze /.test(line));
  const lastUntil = () => /--until (\S+)/.exec(snoozeCalls().at(-1) ?? "")?.[1] ?? null;
  const choiceNames = async () => page.getByRole("menuitem", { name: /^Snooze for / }).filter({ visible: true }).evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")));
  const target = (await rowNames())[2];
  await visible(page.getByRole("button", { name: rowName(target) })).click();
  await visible(page.getByText(target, { exact: true }).last()).waitFor({ timeout: 30_000 });
  await settle(page, 800);
  if (compact) await button("Snooze this ticket").click();
  else {
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press("h");
  }
  await visible(page.getByRole("menuitem", { name: /^Snooze for 1 hour, until / })).waitFor({ timeout: 5000 });
  await settle(page, 400);
  const names = await choiceNames();
  console.log(`${label}: snooze choices: ${names.join(" | ")}`);
  // The context runs in UTC: 1 day is tomorrow, at this time (or 9:00 at night).
  if (names.length !== 5 || !names.every((name) => /, until .*\d:\d\d [AP]M$/.test(name)) || !/^Snooze for 1 day, until Tomorrow, /.test(names[2])) throw new Error(`${label}: the snooze choices don't say when the ticket comes back`);
  await shoot(page, `${label}-inbox-snooze-times`);
  if (!compact) {
    // H focuses the first choice; arrows move; Esc closes and gives focus back to Snooze.
    await until("H didn't focus the first snooze choice", async () => /^Snooze for 1 hour/.test((await focused()) ?? ""), 2000);
    await page.keyboard.press("ArrowDown");
    await until("↓ didn't move to 3 hours", async () => /^Snooze for 3 hours/.test((await focused()) ?? ""), 2000);
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("ArrowUp");
    await until("↑ from the first didn't wrap to Pick a time", async () => (await focused()) === "Pick a time to snooze until", 2000);
    await page.keyboard.press("Escape");
    await until("Esc didn't close the snooze choices", async () => (await page.getByRole("menuitem", { name: /^Snooze for / }).filter({ visible: true }).count()) === 0, 2000);
    await until("focus didn't go back to Snooze", async () => (await focused()) === "Snooze this ticket", 2000);
    if (!(await visible(page.getByText(target, { exact: true }).last()).isVisible())) throw new Error(`${label}: Esc left the ticket`);
    // Enter on a choice snoozes: 3 hours, as a time.
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press("h");
    await until("H didn't open the choices again", async () => /^Snooze for 1 hour/.test((await focused()) ?? ""), 2000);
    await page.keyboard.press("ArrowRight");
    const before = snoozeCalls().length;
    const started = Date.now();
    await page.keyboard.press("Enter");
    await until("Enter didn't snooze", async () => snoozeCalls().length > before, 5000);
    const sent = Date.parse(lastUntil());
    if (!(Math.abs(sent - (started + 3 * 3_600_000)) < 90_000)) throw new Error(`${label}: 3 hours sent --until ${lastUntil()}`);
    await until(`${target} still listed after snoozing`, async () => !(await rowNames()).includes(target));
    console.log(`${label}: keyboard snooze sent --until ${lastUntil()}`);
    await page.keyboard.press("z");
    await until(`Z didn't bring ${target} back`, async () => (await rowNames()).includes(target));
    await settle(page, 800);
    // The row menu's choices: the same, with keys; Esc goes back to the actions.
    await button(`Actions for ${target}`).click();
    await visible(page.getByRole("button", { name: "Snooze", exact: true })).click();
    await until("the row menu's snooze choices didn't take focus", async () => /^Snooze for 1 hour/.test((await focused()) ?? ""), 3000);
    await settle(page, 300);
    await shoot(page, `${label}-inbox-snooze-row-menu`);
    // Esc closes the dialog (Paseo's dialogs take it) and focus goes back to the row's ... button.
    await page.keyboard.press("Escape");
    await until("Esc didn't close the row menu", async () => (await page.getByRole("button", { name: "Back to actions" }).filter({ visible: true }).count()) === 0, 3000);
    await until(`focus didn't go back to the row's actions (on ${await focused()})`, async () => (await focused()) === `Actions for ${target}`, 3000);
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press("h");
    await until("H didn't open the choices for Pick a time", async () => /^Snooze for 1 hour/.test((await focused()) ?? ""), 2000);
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
  } else {
    await visible(page.getByRole("menuitem", { name: "Pick a time to snooze until", exact: true })).click();
  }
  // Pick a time: tomorrow (the default) at 10:30.
  const time = visible(page.getByRole("textbox", { name: "Time of day" }));
  await time.waitFor({ timeout: 3000 });
  if (!compact) await until("Pick a time didn't focus the time", async () => (await focused()) === "Time of day", 2000);
  await time.fill("10:30");
  await button("Later day").click();
  await button("Earlier day").click();
  await settle(page, 300);
  const says = await visible(page.getByText(/^Comes back /)).innerText();
  if (says !== "Comes back Tomorrow, 10:30 AM") throw new Error(`${label}: the picker says "${says}"`);
  await shoot(page, `${label}-inbox-snooze-pick`);
  await time.fill("25:00");
  await visible(page.getByText(/^Enter a time/)).waitFor({ timeout: 2000 });
  await time.fill("10:30");
  const pickedBefore = snoozeCalls().length;
  if (compact) await button("Snooze until the picked time").click();
  else await time.press("Enter");
  await until("Pick a time didn't snooze", async () => snoozeCalls().length > pickedBefore, 5000);
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  if (lastUntil() !== `${tomorrow}T10:30:00Z`) throw new Error(`${label}: Pick a time sent --until ${lastUntil()}`);
  console.log(`${label}: Pick a time sent --until ${lastUntil()}`);
  if (compact) await page.goBack();
  await settle(page, 800);
  await visible(page.getByRole("tab", { name: "Show Snoozed", exact: true })).click();
  await visible(page.getByText(/(^|· )Snoozed until tomorrow, 10:30 AM$/)).waitFor({ timeout: 10_000 });
  await settle(page, 600);
  await shoot(page, `${label}-inbox-snoozed-tab`);

  // 4. Unread on the Snoozed tab: snoozed tickets have no read state, so the switch is off there and
  // can't be turned on (Shift+U neither), the tab shows no "n of m", and the Inbox tab stays whole.
  const unreadSwitch = () => visible(page.getByRole("switch", { name: "Unread only" }));
  const ofShown = () => page.getByLabel(/^\d+ of \d+ shown$/).filter({ visible: true }).count();
  if ((await unreadSwitch().getAttribute("aria-disabled")) !== "true") throw new Error(`${label}: the Unread switch is enabled on the Snoozed tab`);
  await unreadSwitch().click({ force: true });
  if (!compact) await page.keyboard.press("Shift+U");
  await settle(page, 500);
  if ((await unreadSwitch().getAttribute("aria-checked")) === "true") throw new Error(`${label}: Unread turned on on the Snoozed tab`);
  if (await ofShown()) throw new Error(`${label}: the Snoozed tab says "n of m shown" for a filter it doesn't use`);
  await shoot(page, `${label}-inbox-snoozed-unread`);
  await visible(page.getByRole("tab", { name: "Show Needs me", exact: true })).click();
  await settle(page, 800);
  if (await ofShown()) throw new Error(`${label}: the Inbox tab is filtered after touching Unread on Snoozed`);
  if ((await unreadSwitch().getAttribute("aria-disabled")) === "true") throw new Error(`${label}: the Unread switch is disabled on the Inbox tab`);
  // Turned on in the Inbox tab, it stays on (kept for Inbox) but doesn't count on Snoozed.
  await unreadSwitch().click();
  await until("Unread didn't filter the Inbox tab", async () => (await ofShown()) > 0);
  await visible(page.getByRole("tab", { name: "Show Snoozed", exact: true })).click();
  await settle(page, 800);
  if (await ofShown()) throw new Error(`${label}: Unread counts as a filter on the Snoozed tab`);
  await visible(page.getByRole("tab", { name: "Show Needs me", exact: true })).click();
  await settle(page, 500);
  await unreadSwitch().click();
  console.log(`${label}: Unread is disabled on Snoozed and leaves the Inbox tab as it was`);

  // Dark mode: the snooze choices and the picker.
  await page.emulateMedia({ colorScheme: "dark" });
  // After snoozing two tickets the first Needs me row can be a ticketless notice.
  const first = (await rowNames()).find((title) => title !== "Quick create failed");
  if (!first) throw new Error("No ticket left for the dark snooze check");
  await visible(page.getByRole("button", { name: rowName(first) })).click();
  await visible(page.getByText(first, { exact: true }).last()).waitFor({ timeout: 30_000 });
  await settle(page, 800);
  await button("Snooze this ticket").click();
  await visible(page.getByRole("menuitem", { name: /^Snooze for 1 hour, until / })).waitFor({ timeout: 5000 });
  await settle(page, 400);
  await shoot(page, `${label}-inbox-snooze-times-dark`);
  await visible(page.getByRole("menuitem", { name: "Pick a time to snooze until" })).click();
  await visible(page.getByRole("textbox", { name: "Time of day" })).waitFor({ timeout: 3000 });
  await settle(page, 400);
  await shoot(page, `${label}-inbox-snooze-pick-dark`);
  await page.emulateMedia({ colorScheme: SCHEME });
}


// --only rotate (issue #186): turning a phone (or splitting an iPad) can flip `layout.compact`, and
// Paseo then draws the other layout's tree, so every plugin component mounts afresh. Nothing typed or
// open may be lost: the New issue form, a half-typed comment, a thread reply, a chat message, a PR line
// comment, the inbox filter's name. Each step fills its input at the starting size, then moves the
// viewport through sizes that cross the compact boundary (Paseo draws the wide layout from 600 px) and
// back, checking after each that the same screen shows with the same text. Sizes: an iPhone in
// landscape (844x390), an iPhone Pro Max in landscape (932x430), an iPad's two thirds and one third
// Split View (678 and 438 wide).
const ROTATIONS = {
  phone: [
    ["landscape 844x390", 844, 390],
    ["portrait 390x844", 390, 844],
    ["Pro Max landscape 932x430", 932, 430],
    ["portrait 390x844", 390, 844],
    ["iPad two thirds 678x1024", 678, 1024],
    ["iPad one third 438x1024", 438, 1024],
    ["portrait 390x844", 390, 844],
  ],
  desktop: [
    ["narrow 390x844", 390, 844],
    ["desktop 1440x900", 1440, 900],
    ["landscape 844x390", 844, 390],
    ["desktop 1440x900", 1440, 900],
  ],
};

async function rotateThrough(page, label, what, check, { shots = null } = {}) {
  let n = 0;
  for (const [name, width, height] of ROTATIONS[label]) {
    await page.setViewportSize({ width, height });
    await settle(page, 1000);
    const deadline = Date.now() + 15_000;
    let failure = null;
    for (;;) {
      try {
        await check(name);
        failure = null;
        break;
      } catch (error) {
        failure = error;
        if (Date.now() > deadline) break;
        await page.waitForTimeout(400);
      }
    }
    if (failure) {
      await page.screenshot({ path: join(tmpdir(), `rotate-failed-${label}.png`) }).catch(() => {});
      throw new Error(`${label}: ${what}: after ${name}: ${failure.message}`);
    }
    if (shots && n < 2) await shoot(page, `${label}-rotate-${shots}-${n === 0 ? "a" : "b"}`);
    n++;
  }
  console.log(`${label}: ${what} intact through ${ROTATIONS[label].map(([name]) => name).join(", ")}`);
}

function visibleOf(page, locator) {
  return locator.filter({ visible: true }).first();
}

async function expectValue(box, text, where) {
  const value = await box.inputValue({ timeout: 2000 });
  if (value !== text) throw new Error(`${where} is ${JSON.stringify(value)}, not ${JSON.stringify(text)}`);
}

async function expectText(locator, text, where) {
  const value = ((await locator.textContent({ timeout: 2000 })) ?? "").trim();
  if (value !== text) throw new Error(`${where} shows ${JSON.stringify(value)}, not ${JSON.stringify(text)}`);
}

// New issue: every field, in both modes, from the phone home's button and from a board column's +.
async function rotateNewIssue(page, label, compact) {
  const v = (locator) => visibleOf(page, locator);
  const button = (name) => v(page.getByRole("button", { name, exact: true }));
  const box = (name) => v(page.getByRole("textbox", { name, exact: true }));
  const radio = (name) => v(page.getByRole("radio", { name, exact: true }));
  const open = async () => {
    if (compact) await navTo(page, compact, "New issue");
    else await page.getByRole("button", { name: "New issue", exact: true }).filter({ visible: true }).first().click();
    await radio("Write it myself").waitFor({ timeout: 15_000 });
  };
  // Agent writes it: the agent, the project and the prompt.
  await open();
  if (compact) {
    const dropdown = button("Choose agent");
    if (await button("Docs Bot").isVisible()) throw new Error("The ticket agent picker opened by default");
    await dropdown.click();
    await shoot(page, `${label}-ticket-agent-expanded`);
    await button("Docs Bot").click();
  } else {
    await radio("Docs Bot").click();
  }
  await box("What the ticket is about").fill("Half a request for the agent to write up");
  await button("Choose project").click();
  await button("Checkout revamp").click();
  await settle(page, 300);
  const agentFields = async () => {
    await box("What the ticket is about").waitFor({ timeout: 1000 });
    await expectValue(box("What the ticket is about"), "Half a request for the agent to write up", "the prompt");
    const dropdown = button("Choose agent");
    if (await dropdown.isVisible()) {
      await expectText(dropdown, "Docs Bot", "the agent");
      if (await button("Docs Bot").isVisible()) throw new Error("The ticket agent picker stayed open");
    } else if (await radio("Docs Bot").getAttribute("aria-checked") !== "true") {
      throw new Error("Docs Bot isn't the picked agent");
    }
    await expectText(button("Choose project"), "Checkout revamp", "the project");
    if (await box("Title").isVisible().catch(() => false)) throw new Error("the Title box shows in Agent writes it");
    const focused = await page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? "");
    if (focused !== "What the ticket is about") throw new Error(`the cursor isn't back in the prompt (it is in ${JSON.stringify(focused)})`);
  };
  await shoot(page, `${label}-rotate-new-agent-before`);
  await rotateThrough(page, label, "New issue (Agent writes it)", agentFields, { shots: "new-agent" });

  // Write it myself: every field.
  await radio("Write it myself").click();
  await box("Title").fill("Half a title that stays");
  await box("Description").fill("A description\nover two lines");
  await button("Choose assignee").click();
  await button("Builder").click();
  await button("Choose priority").click();
  await button("High").click();
  await v(page.getByRole("switch", { name: "Create another", exact: true })).click();
  await box("Title").focus();
  await settle(page, 300);
  const manualFields = async () => {
    await expectValue(box("Title"), "Half a title that stays", "the title");
    await expectValue(box("Description"), "A description\nover two lines", "the description");
    await expectText(button("Choose assignee"), "Builder", "the assignee");
    await expectText(button("Choose priority"), "High", "the priority");
    await expectText(button("Choose project"), "Checkout revamp", "the project");
    if (!(await v(page.getByRole("switch", { name: "Create another", exact: true })).isChecked())) throw new Error("Create another isn't on");
    if ((await radio("Write it myself").getAttribute("aria-checked")) !== "true") throw new Error("Write it myself isn't picked");
    const focused = await page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? "");
    if (focused !== "Title") throw new Error(`the cursor isn't back in the title (it is in ${JSON.stringify(focused)})`);
    // The pickers are closed.
    for (const name of ["Choose assignee", "Choose priority", "Choose project"]) {
      if ((await button(name).getAttribute("aria-expanded")) === "true") throw new Error(`${name} is open`);
    }
  };
  await shoot(page, `${label}-rotate-new-manual-before`);
  await rotateThrough(page, label, "New issue (Write it myself)", manualFields, { shots: "new-manual" });

  // Closing keeps the draft; New issue offers it back, with Discard.
  await button("Close").click().catch(async () => page.keyboard.press("Escape"));
  await box("Title").waitFor({ state: "hidden", timeout: 10_000 });
  await open();
  await manualFields();
  await v(page.getByLabel("Restored draft", { exact: true })).waitFor({ timeout: 5000 });
  await button("Discard draft").click();
  await box("Title").waitFor({ state: "hidden", timeout: 10_000 });
  await open();
  await radio("Write it myself").waitFor({ timeout: 10_000 });
  if (await page.getByLabel("Restored draft", { exact: true }).filter({ visible: true }).count()) throw new Error("Discard left the draft to be offered again");
  await expectValue(box("What the ticket is about"), "", "the prompt after Discard");
  await page.keyboard.press("Escape");
  await box("What the ticket is about").waitFor({ state: "hidden", timeout: 10_000 });
}


// Whether an element is within a screen of the viewport (scroll position kept to about a screen).
async function nearView(page, locator, where) {
  const box = await locator.boundingBox({ timeout: 2000 });
  // A screen of a phone held upright, however short the window has become.
  const height = Math.max(page.viewportSize().height, 844);
  if (!box) throw new Error(`${where} isn't drawn`);
  if (process.env.ROTATE_DEBUG) console.log(`${where}: y ${Math.round(box.y)} of ${height}`);
  if (box.y + box.height < -height || box.y > 2 * height) throw new Error(`${where} is ${Math.round(box.y)} px down, more than a screen from the view of ${height}`);
}

// A half-typed ticket comment and a thread reply, on the same ticket after every size.
async function rotateTicket(page, label, compact) {
  const v = (locator) => visibleOf(page, locator);
  await navTo(page, compact, /^Issues/);
  await boardReady(page);
  await openTicket(page, TICKET, "Understood, timeouts only");
  const comment = v(page.getByRole("textbox", { name: "Comment", exact: true }));
  await comment.fill("Half a comment that stays");
  await v(page.getByRole("button", { name: /^Reply to Sam/ })).click();
  const reply = v(page.getByRole("textbox", { name: /^Reply to Sam/ }));
  await reply.fill("Half a reply that stays");
  await reply.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await settle(page, 400);
  const same = async () => {
    await v(page.getByText("Understood, timeouts only", { exact: false })).waitFor({ timeout: 1500 });
    await expectValue(v(page.getByRole("textbox", { name: "Comment", exact: true })), "Half a comment that stays", "the comment");
    const box = v(page.getByRole("textbox", { name: /^Reply to Sam/ }));
    await expectValue(box, "Half a reply that stays", "the thread reply");
    await nearView(page, box, "the thread reply");
  };
  await rotateThrough(page, label, "a ticket's comment and thread reply", same, { shots: "ticket" });
  // The title and description being edited.
  await v(page.getByRole("button", { name: "Edit title and description", exact: true })).evaluate((el) => el.scrollIntoView({ block: "center" })).catch(() => {});
  await v(page.getByRole("button", { name: "Edit title and description", exact: true })).click();
  await v(page.getByRole("textbox", { name: "Ticket title", exact: true })).fill("Half a new title");
  await v(page.getByRole("textbox", { name: "Ticket description", exact: true })).fill("Half a new description");
  const editing = async () => {
    await expectValue(v(page.getByRole("textbox", { name: "Ticket title", exact: true })), "Half a new title", "the title being edited");
    await expectValue(v(page.getByRole("textbox", { name: "Ticket description", exact: true })), "Half a new description", "the description being edited");
  };
  await rotateThrough(page, label, "a ticket's title and description being edited", editing);
  await v(page.getByRole("button", { name: "Cancel editing", exact: true })).click();
  await closeTicket(page, compact);
  // A phone's Back from the ticket is the board: nothing was opened over the ticket, nor a second copy
  // of it under it, as the layout flipped.
  if (compact) {
    await boardReady(page);
    await page.waitForTimeout(800);
    if (await page.getByLabel("Ticket title", { exact: true }).filter({ visible: true }).count()) throw new Error(`${label}: Back from the ticket shows a ticket again after the rotations`);
    if (await page.getByRole("textbox", { name: "Comment", exact: true }).filter({ visible: true }).count()) throw new Error(`${label}: Back from the ticket shows a ticket again after the rotations`);
  }
}

// A half-typed chat message in an open chat, then in a chat not made yet (New chat).
async function rotateChat(page, label, compact) {
  const v = (locator) => visibleOf(page, locator);
  // Wide: from a section alone, so the chat has no page in view to be about.
  if (!compact) {
    // The steps before opened screens over one another as the window narrowed; the Inbox opened
    // afresh is the one screen.
    const serverId = readFileSync(join(home, "server-id"), "utf8").trim();
    await page.goto(`${url}h/${encodeURIComponent(serverId)}/plugin/multica/surface/board?${new URLSearchParams({ "param.section": "inbox" })}`);
    await settle(page, 1500);
  }
  await openChatSection(page, compact);
  await v(page.getByRole("button", { name: /^Chat What to check in a payments PR with Reviewer/ })).click();
  await v(page.getByText("Amounts", { exact: false })).waitFor({ timeout: 15_000 });
  const message = () => v(page.getByRole("textbox", { name: "Message", exact: true }));
  await message().fill("Half a chat message that stays");
  const same = async () => {
    await v(page.getByText("Amounts", { exact: false })).waitFor({ timeout: 1500 });
    await expectValue(message(), "Half a chat message that stays", "the chat message");
  };
  await rotateThrough(page, label, "a chat message", same, { shots: "chat" });
  await v(page.getByRole("button", { name: "All chats", exact: true })).click();
  // New chat: the agent picked, a message typed, nothing sent yet (the chat is made on the first send).
  await v(page.getByRole("button", { name: "New chat", exact: true })).click();
  await showChatAgent(page, /^Chat with Builder/);
  await v(page.getByRole("button", { name: /^Chat with Builder/ })).click();
  await message().fill("A first message not sent yet");
  const draft = async () => {
    await v(page.getByText("Ask Builder anything", { exact: false })).waitFor({ timeout: 1500 });
    await expectValue(message(), "A first message not sent yet", "the new chat's message");
  };
  await rotateThrough(page, label, "a new chat's message", draft, { shots: "chat-new" });
  await message().fill("");
}

// The chat's page as context (issue #156): opened over LUM-1, the chip stays on the message with a
// half-typed text through every size, and once taken off it stays off, offered back as Add LUM-1.
async function rotateChatPage(page, label, compact) {
  const v = (locator) => visibleOf(page, locator);
  if (!compact) {
    const serverId = readFileSync(join(home, "server-id"), "utf8").trim();
    await page.goto(`${url}h/${encodeURIComponent(serverId)}/plugin/multica/surface/board?${new URLSearchParams({ "param.section": "inbox" })}`);
    await settle(page, 1500);
  }
  await navTo(page, compact, /^Issues/);
  await boardReady(page);
  await openTicket(page, TICKET, "Understood, timeouts only");
  const message = () => v(page.getByRole("textbox", { name: "Message", exact: true }));
  // The wide panel may still be open from the step before, on a new chat: to the list, then the chat.
  const row = () => v(page.getByRole("button", { name: /^Chat What to check in a payments PR with Reviewer/ }));
  const allChats = () => v(page.getByRole("button", { name: "All chats", exact: true }));
  if (!(await message().isVisible().catch(() => false)) && !(await row().isVisible().catch(() => false))) await chatButtonOf(page, compact).click();
  await row().or(allChats()).first().waitFor({ timeout: 15_000 });
  if (await allChats().isVisible().catch(() => false)) await allChats().click();
  await row().click();
  await v(page.getByText("Amounts", { exact: false })).waitFor({ timeout: 15_000 });
  await message().fill("Half a message about the ticket");
  const chip = () => v(page.getByLabel(/^LUM-1 will go with your message/));
  const add = () => v(page.getByRole("button", { name: "Add LUM-1 to this message", exact: true }));
  await chip().waitFor({ timeout: 10_000 });
  const attached = async () => {
    await expectValue(message(), "Half a message about the ticket", "the chat message");
    await chip().waitFor({ timeout: 1500 });
    if (await add().isVisible().catch(() => false)) throw new Error("Add LUM-1 is offered beside the chip");
  };
  await rotateThrough(page, label, "the chat's page chip", attached, { shots: "chat-page" });
  await v(page.getByRole("button", { name: "Remove LUM-1 from this message", exact: true })).click();
  await add().waitFor({ timeout: 5_000 });
  const removed = async () => {
    await expectValue(message(), "Half a message about the ticket", "the chat message");
    await add().waitFor({ timeout: 1500 });
    if (await chip().isVisible().catch(() => false)) throw new Error("the page taken off is on the message again");
  };
  await rotateThrough(page, label, "the chat's page taken off", removed);
  await add().click();
  await chip().waitFor({ timeout: 5_000 });
  await message().fill("");
  // Closed (the phone by Esc, the wide panel by its X): no layout opens the chat again by itself.
  if (compact) await page.keyboard.press("Escape");
  else await v(page.getByRole("button", { name: "Close chat", exact: true })).click();
  await message().waitFor({ state: "hidden", timeout: 5_000 });
  const closed = async () => {
    await v(page.getByText("Understood, timeouts only", { exact: false })).waitFor({ timeout: 1500 });
    await page.waitForTimeout(1500);
    if (await message().isVisible().catch(() => false)) throw new Error("the chat closed before the rotation is open again");
  };
  await rotateThrough(page, label, "the ticket with the chat closed", closed);
}

// The rest typed but not sent: a ticket's command (not run), a pull request's Quick comment (not
// sent) and the connection form's name and profile (not added), each the same after every size.
async function rotateTyped(page, label, compact) {
  const v = (locator) => visibleOf(page, locator);
  if (!compact) {
    const serverId = readFileSync(join(home, "server-id"), "utf8").trim();
    await page.goto(`${url}h/${encodeURIComponent(serverId)}/plugin/multica/surface/board?${new URLSearchParams({ "param.section": "inbox" })}`);
    await settle(page, 1500);
  }
  await navTo(page, compact, /^Issues/);
  await boardReady(page);
  await openTicket(page, TICKET, "Understood, timeouts only");
  await openCommandBox(page);
  const command = () => v(page.getByRole("textbox", { name: "Command", exact: true }));
  await command().fill("ls -la half typed");
  await rotateThrough(page, label, "a ticket's command not run", async () => {
    await v(page.getByText("Understood, timeouts only", { exact: false })).waitFor({ timeout: 1500 });
    await expectValue(command(), "ls -la half typed", "the command");
  });
  await command().fill("");
  await v(page.getByRole("button", { name: "Hide Run a command" })).click();
  await page.getByRole("button", { name: "Open pull request lumen-demo/checkout-web number 101" }).filter({ visible: true }).first().click();
  // An earlier step may have left #101 on another tab.
  await v(page.getByText(/^Conversation( \d+)?$/)).click({ timeout: 30_000 });
  await v(page.getByLabel("Pull request overview")).waitFor({ timeout: 30_000 });
  if (compact) await v(page.getByRole("button", { name: "More pull request actions", exact: true })).click();
  await v(page.getByRole("button", { name: "Quick comment to the PR and the agent", exact: true })).click();
  const quick = () => v(page.getByRole("textbox", { name: "Quick comment", exact: true }));
  await quick().fill("Half a quick comment that stays");
  await rotateThrough(page, label, "a pull request's Quick comment", async () => {
    await v(page.getByText("checkout-web#101", { exact: false })).waitFor({ timeout: 1500 });
    await expectValue(quick(), "Half a quick comment that stays", "the Quick comment");
  });
  await quick().fill("");
  await openSettingsTab(page, "connections");
  await page.getByTestId("multica-connections").waitFor({ timeout: 30_000 });
  await fillSetting(page, "multica-connection-label", "Half a name");
  await fillSetting(page, "multica-connection-profile", "half-profile");
  const field = (id) => page.getByTestId(id).locator("input, textarea").first();
  await rotateThrough(page, label, "the connection form's name and profile", async () => {
    await expectValue(field("multica-connection-label"), "Half a name", "the connection's name");
    await expectValue(field("multica-connection-profile"), "half-profile", "the connection's profile");
  });
  if (await page.locator("[data-testid^=\"multica-connection-half-a-name\"]").count()) throw new Error(`${label}: the connection was added`);
  await fillSetting(page, "multica-connection-label", "");
  await fillSetting(page, "multica-connection-profile", "");
}

// A pull request's line comment, on the same pull request and file after every size.
async function rotatePr(page, label, compact) {
  const v = (locator) => visibleOf(page, locator);
  const button = (name) => v(page.getByRole("button", { name, exact: true }));
  await navTo(page, compact, /^Issues/);
  await boardReady(page);
  await openTicket(page, TICKET, "Understood, timeouts only");
  await page.getByRole("button", { name: "Open pull request lumen-demo/checkout-web number 101" }).click();
  await v(page.getByLabel("Pull request overview")).waitFor({ timeout: 30_000 });
  // The merge choices at the end of the conversation: a method and a way to merge other than the
  // defaults, the update by rebase and deleting the branch. react-native-web leaves aria-checked off
  // these radios, so they are read from the buttons they name and the checkbox's tick.
  const mergeBox = v(page.getByLabel("Merge status", { exact: true }));
  await mergeBox.scrollIntoViewIfNeeded();
  const radio = (name) => v(page.getByRole("radio", { name, exact: true }));
  await radio("Rebase and merge").click();
  await radio("Merge as admin, bypassing the branch rules").click();
  await radio("Update with a rebase").click();
  const deleteBox = () => v(page.getByRole("checkbox", { name: /^Delete .* after merging$/ }));
  const ticked = () => deleteBox().evaluate((el) => el.querySelector("svg") !== null);
  if (!(await ticked())) await deleteBox().click();
  await settle(page, 300);
  const merge = async () => {
    await v(page.getByText("Rebase and merge as admin", { exact: false })).waitFor({ timeout: 1500 });
    await v(page.getByText("Rebase branch", { exact: false })).waitFor({ timeout: 1500 });
    if (!(await ticked())) throw new Error("Delete the branch after merging isn't ticked");
  };
  await merge();
  await rotateThrough(page, label, "a pull request's merge choices", merge);
  await v(page.getByRole("tab", { name: /^Show Files/ })).click();
  if (compact) await button("Show the file list").click();
  await button("Jump to src/payments/retry.ts").click();
  await settle(page, 600);
  await button("Added 10 of src/payments/retry.ts").click();
  const box = () => v(page.getByRole("textbox", { name: "Line comment", exact: true }));
  await box().fill("Half a line comment that stays");
  const same = async () => {
    await v(page.getByText("Retry card payments once on a gateway timeout", { exact: false })).waitFor({ timeout: 1500 });
    await expectValue(box(), "Half a line comment that stays", "the line comment");
  };
  await rotateThrough(page, label, "a pull request's line comment", same, { shots: "pr" });
  await box().fill("");
  // The review sheet with a summary typed in it.
  await button("Review changes").click();
  const summary = () => v(page.getByRole("textbox", { name: "Review summary", exact: true }));
  await summary().fill("Half a review summary that stays");
  const sheet = async () => {
    await expectValue(summary(), "Half a review summary that stays", "the review summary");
  };
  await rotateThrough(page, label, "a review's summary", sheet, { shots: "pr-review" });
  await page.keyboard.press("Escape");
  await settle(page, 400);
  await page.goBack().catch(() => {});
}

// A long diff scrolled into a replaced block (checkout-web#102 with FAKE_GH_REPLACED_CARDS) comes back
// at the same line after every size, with an added and then a removed line at the top, through split
// rows on the wide sizes and unified ones on the phone.
async function rotatePrPlace(page, label, compact) {
  const v = (locator) => visibleOf(page, locator);
  const button = (name) => v(page.getByRole("button", { name, exact: true }));
  const path = "src/checkout/test-cards.ts";
  await navTo(page, compact, /^Pull requests, \d+ need your review$/);
  await v(page.getByRole("button", { name: /^Open pull request lumen-demo\/checkout-web number 102: / })).click();
  await v(page.getByLabel("Pull request overview")).waitFor({ timeout: 30_000 });
  await v(page.getByRole("tab", { name: /^Show Files/ })).click();
  // The wide layouts show the split diff (a setting kept in the browser), so each flip goes from
  // unified rows to split ones and back, where a removed and an added line share a row.
  await page.setViewportSize({ width: 844, height: 390 });
  await settle(page, 1000);
  if (await page.getByRole("button", { name: "Show split diff", exact: true }).filter({ visible: true }).count()) await button("Show split diff").click();
  await button("Show unified diff").waitFor({ timeout: 5000 });
  await page.setViewportSize(SIZES[label]);
  await settle(page, 1000);
  // The rotate set's fake replaces the file's first 60 cards (FAKE_GH_REPLACED_CARDS): 60 removed lines,
  // then 60 added ones with the same numbers. Rows count as shown only inside the diff's own scroll
  // area (the header and tabs above it clip it).
  const rowsInView = () => page.evaluate((file) => {
    const pattern = new RegExp(`^(Added|Removed|Line|New line|Old line) (\\d+) of ${file.replace(/[.]/g, "\\.")}$`);
    const clip = (el) => {
      let top = 0;
      let bottom = innerHeight;
      for (let up = el.parentElement; up; up = up.parentElement) {
        const overflow = getComputedStyle(up).overflowY;
        if (overflow !== "auto" && overflow !== "scroll") continue;
        const box = up.getBoundingClientRect();
        top = Math.max(top, box.top);
        bottom = Math.min(bottom, box.bottom);
      }
      return { top, bottom };
    };
    const out = [];
    for (const el of document.querySelectorAll("[aria-label]")) {
      const match = pattern.exec(el.getAttribute("aria-label") ?? "");
      if (!match) continue;
      const box = el.getBoundingClientRect();
      const area = clip(el);
      if (box.height === 0 || box.bottom <= area.top || box.top >= area.bottom) continue;
      const shown = Math.min(box.bottom, area.bottom) - Math.max(box.top, area.top);
      out.push({ kind: match[1], line: Number(match[2]), top: box.top, half: shown >= box.height / 2 - 0.5 });
    }
    return out.sort((a, b) => a.top - b.top);
  }, path);
  // The row at the top as the plugin counts it (pr-files.tsx's viewability): at least half shown.
  const topRow = async () => (await rowsInView()).find((row) => row.half) ?? null;
  const { width, height } = page.viewportSize();
  // Scroll the file until a line of `kind` (20 to 60, the replaced block) is the row at the top, then
  // check that line stays in view (as itself: removed stays removed) through every size.
  const scrollTo = async (kind) => {
    if (await page.getByRole("button", { name: "Show the file list", exact: true }).filter({ visible: true }).count()) await button("Show the file list").click();
    await button(`Jump to ${path}`).click();
    await settle(page, 800);
    let top = null;
    for (let i = 0; i < 200; i++) {
      top = await topRow();
      if (top?.kind === kind && top.line >= 20) break;
      await page.mouse.move(width / 2, height / 2);
      await page.mouse.wheel(0, 150);
      await page.waitForTimeout(40);
    }
    await settle(page, 800);
    top = await topRow();
    if (top?.kind !== kind || top.line < 20 || top.line > 60) throw new Error(`${label}: the diff's top row isn't a line of the replaced block ${kind.toLowerCase()} (${JSON.stringify(top)}); is FAKE_GH_REPLACED_CARDS on?`);
    return top.line;
  };
  const place = async (kind) => {
    const line = await scrollTo(kind);
    const names = kind === "Added" ? ["Added", "New line"] : ["Removed", "Old line"];
    await rotateThrough(page, label, `a long diff with ${kind.toLowerCase()} line ${line} at the top`, async () => {
      const rows = await rowsInView();
      if (!rows.some((row) => row.line === line && names.includes(row.kind))) throw new Error(`${kind.toLowerCase()} line ${line} of ${path} isn't in the diff's view (it shows ${rows.slice(0, 3).map((row) => `${row.kind} ${row.line}`).join(", ")}…)`);
    }, { shots: kind === "Added" ? "pr-place" : null });
  };
  await place("Added");
  await place("Removed");
  // What you do while the place is being restored wins over it: a jump to another file made right
  // after a flip stays on that file once the restore's retries would have finished.
  const other = "src/checkout/checkout-form.tsx";
  const otherInView = () => page.evaluate((file) => {
    const area = [...document.querySelectorAll("[aria-label]")].find((el) => el.getAttribute("aria-label") === `Collapse ${file}` || el.getAttribute("aria-label")?.endsWith(` of ${file}`));
    if (!area) return false;
    const box = area.getBoundingClientRect();
    return box.height > 0 && box.bottom > 0 && box.top < innerHeight;
  }, other);
  const jumpWhileRestoring = async (size) => {
    await page.setViewportSize(size);
    // As soon as the file list can be reached, while the restore is still scrolling.
    await page.getByRole("button", { name: /^(Show the file list|Jump to src\/checkout\/checkout-form\.tsx)$/ }).filter({ visible: true }).first().waitFor({ timeout: 5000 });
    await page.waitForTimeout(150);
    if (await page.getByRole("button", { name: "Show the file list", exact: true }).filter({ visible: true }).count()) await button("Show the file list").click();
    await button(`Jump to ${other}`).click();
    await page.waitForTimeout(5000);
    if (!(await otherInView())) {
      const rows = await rowsInView();
      throw new Error(`${label}: after a jump to ${other} right after a flip to ${size.width}x${size.height}, the diff went back to ${path} (${rows.slice(0, 3).map((row) => `${row.kind} ${row.line}`).join(", ")}…)`);
    }
  };
  // Both ways: from this size to the wide one, then back (scrolled into the block at this size, so
  // the wide one restores it and the flip back restores it again).
  await scrollTo("Removed");
  await jumpWhileRestoring({ width: 844, height: 390 });
  await page.setViewportSize(SIZES[label]);
  await settle(page, 1500);
  await scrollTo("Added");
  await page.setViewportSize({ width: 844, height: 390 });
  await settle(page, 3000);
  await jumpWhileRestoring(SIZES[label]);
  // Back to the unified default for the steps after this one.
  await page.setViewportSize({ width: 844, height: 390 });
  await settle(page, 1000);
  await button("Show unified diff").click().catch(() => {});
  await page.setViewportSize(SIZES[label]);
  await settle(page, 800);
  await page.goBack().catch(() => {});
  await settle(page, 400);
}

// A pull request's file list (the phone's Files sheet, the wide layout's side list), its conversation
// and its checks stay scrolled where they were, and the sheet stays open, after every size. On
// checkout-web#103 (FAKE_GH_WIDE_PR: 50 files, 30 comments, 24 checks).
async function rotatePrScroll(page, label, compact) {
  const v = (locator) => visibleOf(page, locator);
  const button = (name) => v(page.getByRole("button", { name, exact: true }));
  await navTo(page, compact, /^Pull requests, \d+ need your review$/);
  await v(page.getByRole("button", { name: /^Open pull request lumen-demo\/checkout-web number 103: / })).click();
  await v(page.getByLabel("Pull request overview")).waitFor({ timeout: 30_000 });
  // What `pattern` matches (an aria-label, or a text's start) and is shown inside every scroll area
  // around it, top first; each with its first number.
  const inView = (pattern) => page.evaluate((source) => {
    const re = new RegExp(source);
    const clip = (el) => {
      let top = 0;
      let bottom = innerHeight;
      for (let up = el.parentElement; up; up = up.parentElement) {
        const overflow = getComputedStyle(up).overflowY;
        if (overflow !== "auto" && overflow !== "scroll") continue;
        const box = up.getBoundingClientRect();
        top = Math.max(top, box.top);
        bottom = Math.min(bottom, box.bottom);
      }
      return { top, bottom };
    };
    const out = [];
    // An aria-label, or the innermost element whose text starts with it.
    const textOf = (el) => el.getAttribute("aria-label") ?? ([...el.children].some((child) => re.test(child.textContent ?? "")) ? null : el.textContent);
    for (const el of document.querySelectorAll("[aria-label], div, span, p")) {
      const text = textOf(el);
      const match = text ? re.exec(text) : null;
      if (!match) continue;
      const box = el.getBoundingClientRect();
      const area = clip(el);
      if (box.height === 0 || box.width === 0 || box.top < area.top - 1 || box.top >= area.bottom - 4) continue;
      out.push({ n: Number(match[1]), top: box.top });
    }
    return out.sort((a, b) => a.top - b.top);
  }, pattern.source);
  const { width, height } = page.viewportSize();
  // Scroll with the wheel over (x, y) until the first of `pattern` in view is at least `from`.
  const scrollUntil = async (pattern, from, at) => {
    let first = null;
    for (let i = 0; i < 150; i++) {
      first = (await inView(pattern))[0] ?? null;
      if (first && first.n >= from) break;
      // The scroll area around what matches (a sheet on a phone doesn't take the wheel), by 120 px.
      const moved = await page.evaluate((source) => {
        const re = new RegExp(source);
        const textOf = (node) => node.getAttribute("aria-label") ?? ([...node.children].some((child) => re.test(child.textContent ?? "")) ? null : node.textContent);
        const el = [...document.querySelectorAll("[aria-label], div, span, p")].find((node) => {
          const text = textOf(node);
          return text && re.test(text) && node.getBoundingClientRect().height > 0;
        });
        for (let up = el?.parentElement; up; up = up.parentElement) {
          const overflow = getComputedStyle(up).overflowY;
          if ((overflow === "auto" || overflow === "scroll") && up.scrollHeight > up.clientHeight + 1) {
            up.scrollBy(0, 120);
            return true;
          }
        }
        return false;
      }, pattern.source);
      if (!moved) {
        await page.mouse.move(at.x, at.y);
        await page.mouse.wheel(0, 120);
      }
      await page.waitForTimeout(60);
    }
    await settle(page, 800);
    first = (await inView(pattern))[0] ?? null;
    if (!first || first.n < from) throw new Error(`${label}: couldn't scroll to ${pattern} ${from} (${JSON.stringify(first)}); is FAKE_GH_WIDE_PR on?`);
    return first.n;
  };
  const kept = (what, pattern, n, { avoid } = {}) => async () => {
    const shown = await inView(pattern);
    if (!shown.some((row) => row.n === n)) throw new Error(`${what} ${n} isn't in view (it shows ${shown.slice(0, 3).map((row) => row.n).join(", ") || "none"})`);
    if (avoid && (await inView(avoid)).length) throw new Error(`${what}: back at the top (${avoid} is in view)`);
  };

  // The file list, in the Files sheet: scrolled to module 25 or later.
  await v(page.getByRole("tab", { name: /^Show Files/ })).click();
  await button("Show the file list").click();
  const jumpTo = /^Jump to src\/payments\/module-(\d+)\.ts$/;
  await v(page.getByRole("button", { name: jumpTo })).waitFor({ timeout: 10_000 });
  const box = await v(page.getByRole("button", { name: jumpTo })).boundingBox();
  const file = await scrollUntil(jumpTo, 25, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
  await rotateThrough(page, label, `the file list scrolled to module ${file}`, kept("the file list's module", jumpTo, file, { avoid: /^Jump to src\/payments\/module-(01)\.ts$/ }), { shots: "pr-files-list" });
  // Closed and opened again, the sheet starts at the top, and that is what a rotation keeps (not the
  // place it had before it closed).
  const top = (what, pattern, n) => async () => {
    const shown = await inView(pattern);
    if (shown[0]?.n !== n) throw new Error(`${what}: ${n} isn't at the top (it shows ${shown.slice(0, 3).map((row) => row.n).join(", ") || "none"})`);
  };
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: jumpTo }).filter({ visible: true }).first().waitFor({ state: "hidden", timeout: 5000 }).catch(() => {});
  await settle(page, 400);
  await button("Show the file list").click();
  await settle(page, 1500);
  await top("the reopened file list", jumpTo, 1)();
  await rotateThrough(page, label, "the file list opened again at the top", top("the file list", jumpTo, 1));
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: jumpTo }).filter({ visible: true }).first().waitFor({ state: "hidden", timeout: 5000 }).catch(() => {});
  await settle(page, 400);

  // The conversation: scrolled to note 15 or later.
  await v(page.getByRole("tab", { name: /^Show Conversation/ })).click();
  const note = /^Note (\d+) on the retry modules\./;
  await v(page.getByText(/^Note 1 on the retry modules\./)).waitFor({ timeout: 10_000 });
  const n = await scrollUntil(note, 15, { x: width / 2, y: height * 0.6 });
  await rotateThrough(page, label, `the conversation scrolled to note ${n}`, kept("the conversation's note", note, n, { avoid: /^Note (1|2) on the retry modules\./ }), { shots: "pr-conversation" });
  // Files and back: the conversation shows again at its top, and a rotation keeps that.
  await v(page.getByRole("tab", { name: /^Show Files/ })).click();
  await settle(page, 600);
  await v(page.getByRole("tab", { name: /^Show Conversation/ })).click();
  await settle(page, 1500);
  const atTop = async () => {
    // At its top a short layout may show no note yet; it must not show the later ones.
    const shown = await inView(note);
    if (shown.some((row) => row.n >= 5)) throw new Error(`the conversation shown again isn't at its top (it shows notes ${shown.slice(0, 3).map((row) => row.n).join(", ")})`);
  };
  await atTop();
  await rotateThrough(page, label, "the conversation shown again at its top", atTop);

  // The checks: scrolled to module 6 or later.
  await v(page.getByRole("tab", { name: /^Show Checks/ })).click();
  const checkRow = /^Show steps for payments module (\d+)$/;
  await v(page.getByRole("button", { name: checkRow })).waitFor({ timeout: 10_000 });
  const c = await scrollUntil(checkRow, 6, { x: width / 2, y: height * 0.6 });
  await rotateThrough(page, label, `the checks scrolled to module ${c}`, kept("the checks' module", checkRow, c, { avoid: /^Show steps for payments module (01)$/ }));
  await page.goBack().catch(() => {});
  await settle(page, 400);
}

// Back from a ticket that narrowing opened, then the window widened and narrowed again (desktop):
// a Back long after the flip leaves the board, so the next narrowing opens no ticket; a Back right
// after the flip counts too, so a ticket opened in place afterwards opens on the next narrowing.
async function rotateBackNarrow(page, label) {
  const wide = { width: 1440, height: 900 };
  const narrow = { width: 390, height: 844 };
  const serverId = readFileSync(join(home, "server-id"), "utf8").trim();
  const comment = () => page.getByRole("textbox", { name: "Comment", exact: true }).filter({ visible: true });
  const ticketShown = async (what) => {
    await comment().first().waitFor({ timeout: 10_000 }).catch(() => {});
    if (!(await comment().count())) throw new Error(`${label}: ${what}: LUM-1 isn't shown`);
  };
  const boardShown = async (what) => {
    await page.waitForTimeout(2500);
    if (await comment().count()) throw new Error(`${label}: ${what}: a ticket opened (LUM-1 again) instead of the board`);
    await boardReady(page);
  };
  await page.setViewportSize(wide);
  await page.goto(`${url}h/${encodeURIComponent(serverId)}/plugin/multica/surface/board?${new URLSearchParams({ "param.section": "board" })}`);
  await settle(page, 1500);
  await boardReady(page);
  await openTicket(page, TICKET, "Understood, timeouts only");
  await page.setViewportSize(narrow);
  await ticketShown("narrowed with LUM-1 open in place");
  // Back 2.3 s after the flip, widen, narrow again: the board, not LUM-1.
  await page.waitForTimeout(2300);
  await page.goBack();
  await page.waitForTimeout(2100);
  await page.setViewportSize(wide);
  await page.waitForTimeout(2000);
  await boardReady(page);
  await page.setViewportSize(narrow);
  await boardShown("Back, widened and narrowed again");
  // Wide again with LUM-1 in place; narrow; Back 650 ms after the flip; widen; LUM-1 in place again;
  // narrow: LUM-1.
  await page.setViewportSize(wide);
  await settle(page, 2000);
  await boardReady(page);
  await openTicket(page, TICKET, "Understood, timeouts only");
  await page.setViewportSize(narrow);
  await page.waitForTimeout(650);
  await page.goBack();
  await page.waitForTimeout(2100);
  await page.setViewportSize(wide);
  await settle(page, 2000);
  await boardReady(page);
  await openTicket(page, TICKET, "Understood, timeouts only");
  await page.waitForTimeout(2000);
  await page.setViewportSize(narrow);
  await ticketShown("Back 650 ms after a narrowing, LUM-1 opened in place again and narrowed");
  console.log(`${label}: Back from a ticket narrowing opened, long after the flip and 650 ms after it, then narrowing again`);
  await page.goBack().catch(() => {});
  await page.setViewportSize(wide);
  await settle(page, 1000);
}

// Narrowing from Issues (opened in place from the Inbox) with LUM-1 and its pull request #101 shown
// opens three screens: Back, the browser's or the header's, goes through the PR, LUM-1 and Issues in
// turn (desktop).
async function rotateBackOrder(page, label) {
  const wide = { width: 1440, height: 900 };
  const narrow = { width: 390, height: 844 };
  const serverId = readFileSync(join(home, "server-id"), "utf8").trim();
  const visible = (locator) => locator.filter({ visible: true });
  const expectPr = async (what) => {
    await visible(page.getByLabel("Pull request overview")).first().waitFor({ timeout: 10_000 }).catch(() => {});
    if (!(await visible(page.getByLabel("Pull request overview")).count())) throw new Error(`${label}: ${what}: checkout-web#101 isn't shown`);
  };
  const expectTicket = async (what) => {
    await visible(page.getByRole("textbox", { name: "Comment", exact: true })).first().waitFor({ timeout: 10_000 }).catch(() => {});
    if (!(await visible(page.getByRole("textbox", { name: "Comment", exact: true })).count()) || (await visible(page.getByLabel("Pull request overview")).count())) throw new Error(`${label}: ${what}: LUM-1 isn't shown`);
  };
  const expectIssues = async (what) => {
    await settle(page, 1200);
    if (await visible(page.getByRole("textbox", { name: "Comment", exact: true })).count()) throw new Error(`${label}: ${what}: still a ticket, not Issues`);
    if (await visible(page.getByRole("tab", { name: /^Snoozed/ })).count()) throw new Error(`${label}: ${what}: the Inbox, not Issues`);
    await boardReady(page);
  };
  // Paseo's header Back: the button at the top left.
  const headerBack = async () => {
    const at = await page.evaluate(() => {
      const button = [...document.querySelectorAll("button, [role=button]")].find((el) => {
        const box = el.getBoundingClientRect();
        return box.width > 0 && box.left < 70 && box.top < 70 && getComputedStyle(el).visibility !== "hidden";
      });
      if (!button) return null;
      const box = button.getBoundingClientRect();
      return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    });
    if (!at) throw new Error(`${label}: no Back button in Paseo's header`);
    await page.mouse.click(at.x, at.y);
  };
  for (const [name, back] of [["the browser's Back", () => page.goBack()], ["the header's Back", headerBack]]) {
    await page.setViewportSize(wide);
    await page.goto(`${url}h/${encodeURIComponent(serverId)}/plugin/multica/surface/board?${new URLSearchParams({ "param.section": "inbox" })}`);
    await settle(page, 1500);
    await navTo(page, false, /^Issues/);
    await boardReady(page);
    await openTicket(page, TICKET, "Understood, timeouts only");
    await page.getByRole("button", { name: "Open pull request lumen-demo/checkout-web number 101" }).filter({ visible: true }).first().click();
    await expectPr("wide, in place");
    await page.setViewportSize(narrow);
    await page.waitForTimeout(2400);
    await expectPr("narrowed");
    await back();
    await expectTicket(`${name} from the PR`);
    await back();
    await expectIssues(`${name} from LUM-1`);
    console.log(`${label}: ${name} after narrowing goes PR, LUM-1, Issues`);
  }
  await page.setViewportSize(wide);
  await settle(page, 1000);
}

// The section shown (the inbox) and the ticket open in its pane stay after every size.
async function rotateSection(page, label, compact) {
  const v = (locator) => visibleOf(page, locator);
  await navTo(page, compact, /^Inbox, \d+ unread$/);
  await v(page.getByRole("button", { name: /^Push notifications arrive twice.*, (un)?read$/ })).click();
  await v(page.getByRole("button", { name: /^Archive this ticket|Mark this ticket/ })).waitFor({ timeout: 15_000 }).catch(() => {});
  await settle(page, 800);
  // The ticket itself, not only its row in the list: its own Archive or Mark button.
  const same = async () => {
    await v(page.getByText("Push notifications arrive twice", { exact: false })).waitFor({ timeout: 1500 });
    await v(page.getByRole("button", { name: /^Archive this ticket|Mark this ticket/ })).waitFor({ timeout: 1500 });
  };
  await rotateThrough(page, label, "the inbox ticket shown", same, { shots: "inbox" });
  // Wide: narrowing opened the ticket as the phone's screen, still on top; back to the Inbox under it.
  if (!compact) {
    await page.goBack().catch(() => {});
    await settle(page, 800);
  }
}

// The inbox filter's "Save current filter" name.
async function rotateFilterName(page, label, compact) {
  const v = (locator) => visibleOf(page, locator);
  await navTo(page, compact, /^Inbox, \d+ unread$/);
  await v(page.getByRole("switch", { name: "Unread only" })).click();
  await v(page.getByRole("button", { name: /^Inbox filter: / })).click();
  await v(page.getByLabel("Save current filter", { exact: true })).click();
  const name = () => v(page.getByLabel("Name for this filter", { exact: true }));
  await name().fill("Half a name that stays");
  const same = async () => {
    await expectValue(name(), "Half a name that stays", "the filter's name");
  };
  await rotateThrough(page, label, "the inbox filter's name", same, { shots: "filter" });
  await page.getByRole("button", { name: "Close", exact: true }).filter({ visible: true }).last().click();
  await name().waitFor({ state: "hidden" });
}

// A ticket's field pickers with a search typed (issue #187): the labels filter, then a blocker search
// with its results, still open with the same text (and the properties shown) after every size.
async function rotatePickers(page, label, compact) {
  const v = (locator) => visibleOf(page, locator);
  const button = (name) => v(page.getByRole("button", { name, exact: true }));
  const box = (name) => v(page.getByRole("textbox", { name, exact: true }));
  await navTo(page, compact, /^Issues/);
  await boardReady(page);
  await openTicket(page, TICKET, "Understood, timeouts only");
  const showProperties = async () => {
    const show = page.getByRole("button", { name: "Show properties", exact: true }).filter({ visible: true });
    if (await show.count()) await show.first().click();
  };
  await showProperties();
  await button("Change labels").click();
  await box("Filter labels").fill("secu");
  await button("security").waitFor({ timeout: 5000 });
  const labels = async () => {
    await expectValue(box("Filter labels"), "secu", "the labels filter");
    if (!(await button("security").isVisible())) throw new Error("the labels filter's match isn't shown");
    if (await button("feature").isVisible()) throw new Error("the labels filter shows labels it doesn't match");
  };
  await rotateThrough(page, label, "the labels picker's search", labels, { shots: "labels" });
  await button("Close labels editor").click();
  await box("Filter labels").waitFor({ state: "hidden", timeout: 5000 });
  await button("Change blocked by").click();
  await box("Add a blocker: search tickets").fill("glossary");
  const result = () => v(page.getByRole("button", { name: /^LUM-18 / }));
  await result().waitFor({ timeout: 10_000 });
  const blockers = async () => {
    await expectValue(box("Add a blocker: search tickets"), "glossary", "the blocker search");
    await result().waitFor({ timeout: 1000 });
  };
  await rotateThrough(page, label, "the blocker picker's search and results", blockers);
  await button("Close blocked by editor").click();
  await box("Add a blocker: search tickets").waitFor({ state: "hidden", timeout: 5000 });
  // Hidden by hand on the wide layout (the panel's Hide properties), a picker and its search are
  // gone: not back after the flip to the phone, nor on the next visit.
  await button("Change labels").click();
  await box("Filter labels").fill("secu");
  await page.setViewportSize({ width: 844, height: 390 });
  await settle(page, 1000);
  await expectValue(box("Filter labels"), "secu", "the labels filter in landscape");
  await button("Hide properties").click();
  await box("Filter labels").waitFor({ state: "hidden", timeout: 5000 });
  await page.setViewportSize(SIZES[label]);
  await settle(page, 1000);
  const noFilter = async (where) => {
    await showProperties();
    await settle(page, 300);
    if (await page.getByRole("textbox", { name: "Filter labels", exact: true }).filter({ visible: true }).count()) throw new Error(`${label}: the labels picker hidden in landscape came back ${where}`);
  };
  await noFilter("after the flip");
  await closeTicket(page, compact);
  await openTicket(page, TICKET, "Understood, timeouts only");
  await noFilter("on the next visit");
  // Closed, it stays closed: a later visit starts without the search.
  await page.setViewportSize(label === "phone" ? { width: 844, height: 390 } : { width: 390, height: 844 });
  await settle(page, 1000);
  if (await page.getByRole("textbox", { name: "Filter labels", exact: true }).filter({ visible: true }).count()) throw new Error(`${label}: a closed labels picker came back after a flip`);
  await page.setViewportSize(SIZES[label]);
  await settle(page, 1000);
  await closeTicket(page, compact);
}

// Snooze's Pick a time with a later day and a time typed, from an inbox ticket's Snooze and from a
// row's actions menu, still there after every size; nothing is snoozed.
async function rotateSnooze(page, label, compact) {
  const v = (locator) => visibleOf(page, locator);
  const button = (name) => v(page.getByRole("button", { name, exact: true }));
  const time = () => v(page.getByRole("textbox", { name: "Time of day", exact: true }));
  const dayOf = async () => (await v(page.getByLabel(/^Day: /)).getAttribute("aria-label", { timeout: 2000 })) ?? "";
  const fillPicker = async () => {
    await v(page.getByRole("menuitem", { name: "Pick a time to snooze until", exact: true })).click();
    await time().waitFor({ timeout: 5000 });
    await button("Later day").click();
    await time().fill("4:15 PM");
    await settle(page, 300);
    return dayOf();
  };
  const sameFor = (day) => async () => {
    await expectValue(time(), "4:15 PM", "the time typed");
    const now = await dayOf();
    if (now !== day) throw new Error(`the day is ${JSON.stringify(now)}, not ${JSON.stringify(day)}`);
  };
  await navTo(page, compact, /^Inbox, \d+ unread$/);
  const target = "Push notifications arrive twice";
  await v(page.getByRole("button", { name: new RegExp(`^${target}.*, (un)?read$`) })).click();
  await v(page.getByText(target, { exact: false })).waitFor({ timeout: 15_000 });
  await settle(page, 600);
  await button("Snooze this ticket").click();
  const day = await fillPicker();
  await rotateThrough(page, label, "an inbox ticket's Pick a time", async () => {
    await v(page.getByText(target, { exact: false })).waitFor({ timeout: 1500 });
    await sameFor(day)();
  }, { shots: "snooze" });
  await button("Back to snooze times").click();
  await page.keyboard.press("Escape").catch(() => {});
  await button("Snooze this ticket").click().catch(() => {});
  await settle(page, 400);
  if (await page.getByRole("textbox", { name: "Time of day", exact: true }).filter({ visible: true }).count()) throw new Error(`${label}: Pick a time reopened by itself`);
  if (compact) await page.goBack();
  await rotateSnoozeRow(page, label, compact, target);
}

// A row's actions menu: Snooze ▸, then Pick a time, from the inbox list itself (no ticket opened), so
// the desktop pass checks it too.
async function rotateSnoozeRow(page, label, compact, skip = null) {
  const v = (locator) => visibleOf(page, locator);
  const button = (name) => v(page.getByRole("button", { name, exact: true }));
  const time = () => v(page.getByRole("textbox", { name: "Time of day", exact: true }));
  const dayOf = async () => (await v(page.getByLabel(/^Day: /)).getAttribute("aria-label", { timeout: 2000 })) ?? "";
  if (!(await page.getByRole("tab", { name: "Show Archived", exact: true }).filter({ visible: true }).count())) await navTo(page, compact, /^Inbox, \d+ unread$/);
  await v(page.getByRole("tab", { name: "Show Archived", exact: true })).waitFor({ timeout: 10_000 });
  // Wide rows have an actions button; a phone's row opens the same menu on a long press.
  const rows = page.getByRole("button", { name: /, (un)?read$/ });
  const opener = compact
    ? v(skip ? rows.filter({ hasNotText: skip }) : rows)
    : v(page.getByRole("button", { name: /^Actions for / }));
  await opener.waitFor({ timeout: 10_000 });
  await opener.click(compact ? { delay: 900 } : {});
  await button("Snooze").click();
  await v(page.getByRole("menuitem", { name: "Pick a time to snooze until", exact: true })).click();
  await time().waitFor({ timeout: 5000 });
  await button("Later day").click();
  await time().fill("4:15 PM");
  await settle(page, 300);
  const day = await dayOf();
  await rotateThrough(page, label, "a row menu's Pick a time", async () => {
    await expectValue(time(), "4:15 PM", "the time typed");
    const now = await dayOf();
    if (now !== day) throw new Error(`the day is ${JSON.stringify(now)}, not ${JSON.stringify(day)}`);
    // One sheet, not one per mounted copy of the list.
    const sheets = await page.getByRole("textbox", { name: "Time of day", exact: true }).count();
    if (sheets !== 1) throw new Error(`${sheets} Pick a time boxes are drawn`);
  }, { shots: compact ? null : "snooze-row" });
  await button("Back to snooze times").click();
  await button("Back to actions").click();
  await page.keyboard.press("Escape").catch(() => {});
  await settle(page, 400);
  if (snoozeCallCount() > 0) throw new Error(`${label}: the rotation snoozed something`);
}

function snoozeCallCount() {
  try {
    return (readFileSync(join(home, "fake-multica", "calls.log"), "utf8").match(/inbox snooze/g) ?? []).length;
  } catch {
    return 0;
  }
}

async function shootRotate(context, page, label, compact) {
  try {
    await shootRotateSteps(context, page, label, compact);
  } catch (error) {
    await page.screenshot({ path: join(tmpdir(), `rotate-failed-${label}.png`) }).catch(() => {});
    throw error;
  }
}

async function shootRotateSteps(context, page, label, compact) {
  await rotateNewIssue(page, label, compact);
  if (!compact) await rotateSnoozeRow(page, label, compact);
  // The desktop pass starts each of these on the wide layout, with the ticket, inbox ticket or pull
  // request shown in place, so narrowing opens them as the phone's screens (screen-top.ts).
  if (!compact) {
    await rotateTicket(page, label, compact);
    await rotateSection(page, label, compact);
    await rotatePr(page, label, compact);
    await rotateChat(page, label, compact);
    await rotateBackNarrow(page, label);
    await rotateBackOrder(page, label);
    await rotateChatPage(page, label, compact);
    await rotateTyped(page, label, compact);
    return;
  }
  await rotatePickers(page, label, compact);
  await rotateSnooze(page, label, compact);
  await rotateTicket(page, label, compact);
  await rotateSection(page, label, compact);
  await rotatePr(page, label, compact);
  await rotatePrPlace(page, label, compact);
  await rotatePrScroll(page, label, compact);
  await rotateFilterName(page, label, compact);
  await rotateChat(page, label, compact);
  await rotateChatPage(page, label, compact);
  await rotateTyped(page, label, compact);
}

// The Updates read action: "Mark 2 updates as read on Laptop", or disabled with nothing to mark.
const MARK_READ = /^(Mark \d+ updates? as read|No unread updates to mark as read)/;

// A compact toolbar fits (SWE-1677): every named control in the viewport, at least 44x44, on one line,
// clear of the others, and a tap at its centre lands on it; `extra` (a tab, Mark read) in the
// viewport and clear of the toolbar's controls.
async function checkToolbarFits(page, names, extra, what, within = null) {
  const { width, height } = page.viewportSize();
  const edge = within ? await within.boundingBox() : { x: 0, y: 0, width, height };
  const boxes = [];
  for (const name of names) {
    const control = (within ?? page).getByRole("button", { name, exact: true }).filter({ visible: true }).first();
    const box = await control.boundingBox();
    if (!box) throw new Error(`${what}: ${name} isn't shown`);
    boxes.push({ name, ...box });
  }
  for (const locator of extra) {
    const box = await locator.boundingBox();
    if (!box) throw new Error(`${what}: ${locator} isn't shown`);
    boxes.push({ name: (await locator.getAttribute("aria-label")) ?? String(locator), extra: true, ...box });
  }
  const inside = (box) => box.x >= edge.x - 0.5 && box.y >= edge.y - 0.5 && box.x + box.width <= edge.x + edge.width + 0.5 && box.y + box.height <= edge.y + edge.height + 0.5;
  const overlap = (a, b) => a.x + 0.5 < b.x + b.width && b.x + 0.5 < a.x + a.width && a.y + 0.5 < b.y + b.height && b.y + 0.5 < a.y + a.height;
  const toolbar = boxes.filter((box) => !box.extra);
  const row = toolbar[0].y + toolbar[0].height / 2;
  for (const box of boxes) {
    if (!inside(box)) throw new Error(`${what}: ${box.name} is clipped: ${JSON.stringify(box)} in ${JSON.stringify(edge)}`);
    if (!box.extra && (box.width < 44 || box.height < 44)) throw new Error(`${what}: ${box.name} is under 44x44: ${JSON.stringify(box)}`);
    if (!box.extra && Math.abs(box.y + box.height / 2 - row) > 4) throw new Error(`${what}: the toolbar wrapped, ${box.name} is on another line: ${JSON.stringify(toolbar)}`);
  }
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      if ((!boxes[i].extra || !boxes[j].extra) && overlap(boxes[i], boxes[j])) throw new Error(`${what}: ${boxes[i].name} and ${boxes[j].name} overlap: ${JSON.stringify([boxes[i], boxes[j]])}`);
    }
  }
  for (const box of toolbar) {
    const hit = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest("[aria-label]")?.getAttribute("aria-label") ?? null, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
    if (hit !== box.name) throw new Error(`${what}: a tap on ${box.name} lands on ${hit}`);
  }
}

// Every Inbox tab on a wide layout is whole and clickable (SWE-3027: Archived was cut through beside
// Create, in a sideways strip a mouse can't scroll), and so are the row's buttons. A box alone doesn't
// show clipping or overlap, so points across each one must land on it, and no two may overlap.
async function checkWideTabs(page, names, what) {
  const targets = [
    ...names.map((name) => [`Show ${name}`, page.getByRole("tab", { name: `Show ${name}`, exact: true })]),
    ...["Create ticket", "Inbox actions"].map((name) => [name, page.getByRole("button", { name, exact: true })]),
  ];
  const boxes = [];
  for (const [name, locator] of targets) {
    const box = await locator.filter({ visible: true }).first().boundingBox();
    if (!box) throw new Error(`${what}: ${name} isn't shown`);
    const hits = await page.evaluate((points) => points.map(([x, y]) => document.elementFromPoint(x, y)?.closest("[aria-label]")?.getAttribute("aria-label") ?? null),
      [3, box.width / 2, box.width - 3].map((x) => [box.x + x, box.y + box.height / 2]));
    if (hits.some((hit) => hit !== name)) throw new Error(`${what}: ${name} is cut off or covered: ${JSON.stringify({ box, hits })}`);
    for (const other of boxes) {
      if (box.x + 0.5 < other.x + other.width && other.x + 0.5 < box.x + box.width && box.y + 0.5 < other.y + other.height && other.y + 0.5 < box.y + box.height) throw new Error(`${what}: ${name} and ${other.name} overlap: ${JSON.stringify([box, other])}`);
    }
    boxes.push({ name, ...box });
  }
}

// One fresh pair per size. Check the device counts against the rows, then check
// both hosts' actual writes and the entire still-unread side.
async function shootNeedsMe(context, label, compact) {
  const page = await context.newPage();
  const tab = (name) => page.getByRole("tab", { name: `Show ${name}`, exact: true }).filter({ visible: true }).first();
  const rows = (unread = false) => page.getByRole("button", { name: unread ? /, unread$/ : /, (un)?read$/ }).filter({ visible: true });
  const count = async (name) => Number((await tab(name).innerText()).match(/\d+/)?.[0] ?? 0);
  const mark = page.getByRole("button", { name: MARK_READ }).filter({ visible: true }).first();
  const homes = secondHome ? [home, secondHome] : [home];
  const calls = (dir) => readFileSync(join(dir, "fake-multica", "calls.log"), "utf8");
  const lists = () => homes.map((dir) => calls(dir).match(/inbox list/g)?.length).join();
  await openApp(page, compact);
  if (secondHome) await addSecondHost(page, compact);
  await openMultica(page, compact);
  const nav = await boardInbox(page, compact);
  await settle(page, 1500);
  const badge = Number((await nav.getAttribute("aria-label")).match(/\d+/)[0]);
  if (compact) await page.goBack();
  else await nav.click();
  await rows().first().waitFor({ timeout: 30_000 });
  await settle(page, 1000);
  if (await mark.count()) throw new Error("Needs me must open first");
  for (const reason of ["Asked you", "Blocked", "Failed", "Mentioned you", "Assigned to you", "Replied"]) {
    await page.getByLabel(`Reason: ${reason}`, { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 5000 });
  }
  if (secondHome) await page.getByLabel("On Build box", { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 5000 });
  const names = () => rows(true).evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")).sort().join("|"));
  const before = await names();
  const needs = await count("Needs me");
  const updates = await count("Updates");
  if (needs !== badge || needs !== await rows(true).count() || updates !== homes.length * 3) throw new Error(`Unread: nav ${badge}, needs ${needs}, rows ${await rows(true).count()}, updates ${updates}`);
  await checkInboxCreateTarget(page, compact);
  await shoot(page, `${label}-needs-me`);
  const reads = lists();
  await tab("Updates").click();
  await settle(page, 600);
  if (updates !== await rows(true).count() || await page.getByLabel(/^Reason: /).filter({ visible: true }).count()) throw new Error("Unexpected Updates rows");
  if (lists() !== reads) throw new Error("Switching sides fetched another inbox list");
  await shoot(page, `${label}-updates`);
  if (compact) {
    // Both axes, the viewport and what a tap at each centre actually hits (SWE-1677: at 360 the
    // toolbar wrapped and Create sat on a line above the tabs, which comparing x alone missed).
    for (const width of [320, 360, 390]) {
      await page.setViewportSize({ width, height: 844 });
      for (const name of ["Needs me", "Updates"]) {
        await tab(name).click();
        await settle(page, 300);
        await checkInboxCreateTarget(page, compact);
        const extra = [tab(name), ...(name === "Updates" ? [mark] : [])];
        await checkToolbarFits(page, ["More", "Search", "Active", "Refresh Inbox", "Create ticket", "Inbox actions"], extra, `${name} at ${width}`);
      }
    }
    await page.setViewportSize(SIZES.phone);
    await settle(page, 300);
  }
  if (!compact) {
    // 600 is the narrowest wide layout; with Paseo's own sidebar open too, the list pane is narrower still.
    const paseoMenu = page.getByTestId("menu-button").filter({ visible: true }).first();
    const unreadOnly = page.getByLabel("Unread only", { exact: true }).filter({ visible: true }).first();
    for (const sidebar of ["open", "closed"]) {
      if (sidebar === "closed") await paseoMenu.click();
      for (const width of [1440, 1280, 1024, 768, 600]) {
        await page.setViewportSize({ width, height: 900 });
        await settle(page, 400);
        for (const name of ["Needs me", "Updates"]) {
          await tab(name).click();
          await settle(page, 200);
          await checkWideTabs(page, ["Needs me", "Updates", "Snoozed", "Archived"], `Inbox tabs on ${name} at ${width}, sidebar ${sidebar}`);
          // The Unread filter adds "n of m" to the tab.
          await unreadOnly.click();
          await settle(page, 200);
          await checkWideTabs(page, ["Needs me", "Updates", "Snoozed", "Archived"], `Inbox tabs on ${name}, Unread only, at ${width}, sidebar ${sidebar}`);
          await unreadOnly.click();
          await settle(page, 200);
        }
        if (width === 600) await shoot(page, `${label}-needs-me-narrow${sidebar === "open" ? "-sidebar" : ""}`);
      }
    }
    await page.setViewportSize(SIZES.desktop);
    await paseoMenu.click();
    await settle(page, 300);
    for (const name of ["Archived", "Updates"]) {
      await tab(name).click();
      await settle(page, 300);
      if (await tab(name).getAttribute("aria-selected") !== "true") throw new Error(`A click on ${name} didn't select it`);
    }
  }
  const markSays = `Mark ${updates} updates as read on ${secondHome ? "Laptop and Build box" : "Laptop"}`;
  if (await mark.getAttribute("aria-label") !== markSays) throw new Error(`Mark read doesn't count or name its sources: ${await mark.getAttribute("aria-label")}`);
  await mark.click();
  for (const dir of homes) {
    await waitUntil(() => /inbox read [a-f0-9-]+/.test(calls(dir)), "read specific updates");
    if (/inbox read .*--all/.test(calls(dir))) throw new Error("Read the entire inbox");
  }
  await settle(page, 1200);
  if (await count("Updates") || await rows(true).count() || !(await mark.isDisabled())) throw new Error("Mark all read didn't clear Updates");
  const said = await page.getByTestId("inbox-bulk-result").filter({ visible: true }).first().innerText().catch(() => "");
  if (!/^Marked \d+ read on /.test(said)) throw new Error(`Mark read didn't say what it did: ${said}`);
  await tab("Needs me").click();
  await settle(page, 600);
  if (await names() !== before || await count("Needs me") !== needs) throw new Error("Mark all read touched Needs me");
  await shootPushSettings(page, `${label}-needs-me`);
  const push = page.getByTestId("multica-push-needs-me").first();
  await push.waitFor();
  const checked = (control) => control.evaluate((el) => (el.closest("[aria-checked]") ?? el.querySelector("[aria-checked]"))?.getAttribute("aria-checked"));
  if (await checked(push) !== "true") throw new Error("Only what needs me isn't on by default");
  await push.getByRole("switch").first().click();
  await settle(page, 500);
  if (await checked(push) !== "false") throw new Error("Couldn't change push preference");
  await page.getByTestId("plugin-settings-tab-navigation").click();
  const split = page.getByTestId("multica-split-inbox").first();
  await split.getByRole("switch").first().click();
  await settle(page, 600);
  await shoot(page, `${label}-needs-me-setting`);
  await page.goto(url);
  await passOnboarding(page, compact);
  await openMultica(page, compact);
  await navTo(page, compact, /^Inbox, \d+ unread$/);
  await tab("Inbox").waitFor({ timeout: 10_000 });
  if (await tab("Updates").count() || await page.getByLabel(/^Reason: /).filter({ visible: true }).count()) throw new Error("Split still visible when switched off");
  await shoot(page, `${label}-needs-me-off`);
}

async function openInboxSidebar(page, compact) {
  await openApp(page, compact);
  await page.goto(`${url}settings`);
  await page.getByText("Sidebar", { exact: true }).first().click();
  await page.getByText("Default view", { exact: true }).first().click();
  await page.getByRole("menuitem", { name: "Multica", exact: true }).click();
  await page.goto(url);
  const drawer = page.getByTestId("multica-sidebar-inbox").filter({ visible: true }).first();
  if (compact) {
    const openMenu = page.getByRole("button", { name: "Open menu", exact: true }).filter({ visible: true }).first();
    await openMenu.or(drawer).first().waitFor({ timeout: 30_000 });
    if (await openMenu.isVisible()) await openMenu.click();
  }
  await drawer.waitFor();
  return drawer;
}

async function shootSidebarBuild(context, label, compact) {
  const page = await context.newPage();
  const drawer = await openInboxSidebar(page, compact);
  const build = drawer.getByTestId("multica-sidebar-build").filter({ hasText: /^Build (?:[0-9a-f]{7} · )?[0-9a-f]{16}$/ });
  await build.waitFor({ timeout: 30_000 });
  await drawer.getByRole("button", { name: /, (un)?read$/ }).filter({ visible: true }).first().waitFor();
  console.log(`${label}: ${await build.textContent()}`);
  await shoot(page, `${label}-sidebar-build`);
}

// --only sidebar-chat (SWE-2696; a fresh plain daemon per size): Multica as Paseo's sidebar view.
// Phone: Chat sits among the Inbox actions (44x44, one line, clear of the tabs at 320/360/390, and in
// the toolbar while Running is shown), opens the chat as a sheet over the sidebar, New chat picks
// Builder ("with Builder" in the header), the message box and Send sit inside the viewport, a message
// is sent once, a failed one keeps its text with Retry and goes once, and Close (then reopening on the
// same chat, All chats for the picker) finds the sidebar on the same tab and scroll offset (±2 px;
// from "the place to come back to" on, the phone is 390x640 so the list scrolls).
// Desktop: the wide sidebar has no Chat of its own (the workspace's top row keeps it).
async function shootSidebarChat(context, label, compact) {
  const page = await context.newPage();
  const drawer = await openInboxSidebar(page, compact);
  const tab = (name) => drawer.getByRole("tab", { name: `Show ${name}`, exact: true }).filter({ visible: true }).first();
  await tab("Updates").waitFor({ timeout: 30_000 });
  const rows = drawer.getByRole("button", { name: /, (un)?read$/ }).filter({ visible: true });
  await rows.first().waitFor({ timeout: 30_000 });
  await settle(page, 1200);
  const chat = drawer.getByRole("button", { name: "Chat", exact: true }).filter({ visible: true }).first();
  if (!compact) {
    if (await chat.count()) throw new Error(`${label}: the wide sidebar shows a Chat button of its own`);
    console.log(`${label}: the wide sidebar has no Chat of its own`);
    await shoot(page, "desktop-sidebar-chat");
    return;
  }
  await chat.waitFor({ timeout: 15_000 });

  // Chat stays in the toolbar or beside the tabs as space allows.
  const otherTabs = drawer.getByRole("button", { name: /^Other Inbox tabs/ });
  const tabs = ["Needs me", "Updates"].map(tab).concat(otherTabs);
  for (const width of [320, 360, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await settle(page, 500);
    if (width === 320) {
      await checkToolbarFits(page, ["Issues", "Search Multica tickets", "Running", "Refresh Inbox", "Chat"], [], `${label} sidebar toolbar at ${width}`, drawer);
    }
    await checkToolbarFits(page, ["Create ticket", "Inbox actions", ...(width === 320 ? [] : ["Chat"])], tabs, `${label} sidebar tab line at ${width}`, drawer);
    if (width === 320) await shoot(page, "phone-sidebar-chat-320");
  }
  await page.setViewportSize(SIZES.phone);
  await settle(page, 500);
  // Running hides the tab line's actions; Chat moves to the toolbar there.
  await drawer.getByRole("button", { name: "Running", exact: true }).filter({ visible: true }).first().click();
  await settle(page, 500);
  await checkToolbarFits(page, ["Issues", "Search Multica tickets", "Running", "Chat"], [], `${label} sidebar toolbar with Running shown`, drawer);
  await drawer.getByRole("button", { name: "Running", exact: true }).filter({ visible: true }).first().click();
  await settle(page, 500);

  await shoot(page, "phone-sidebar-chat-button");

  // The place to come back to: Updates, scrolled (a shorter phone, so the list overflows).
  await page.setViewportSize({ width: 390, height: 640 });
  await tab("Updates").click();
  await rows.first().waitFor({ timeout: 15_000 });
  await settle(page, 600);
  const scroller = async (top) => rows.first().evaluate((el, to) => {
    let node = el.parentElement;
    while (node && !(node.scrollHeight > node.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(node).overflowY))) node = node.parentElement;
    if (!node) return null;
    if (to !== null) node.scrollTop = to;
    return node.scrollTop;
  }, top);
  const scrolled = await scroller(120);
  await settle(page, 400);
  const before = await scroller(null);
  if (scrolled === null || !before) throw new Error(`${label}: the Updates list didn't scroll at 390x640`);
  console.log(`${label}: Updates scrolled to ${before}`);

  // Open, pick a recipient, check the composer's place, send once.
  const sheet = page.getByTestId("chat-sheet").filter({ visible: true }).first();
  const box = sheet.getByRole("textbox", { name: "Message", exact: true }).filter({ visible: true }).first();
  const send = sheet.getByRole("button", { name: "Send message", exact: true }).filter({ visible: true }).first();
  const retry = sheet.getByRole("button", { name: "Retry sending" }).filter({ visible: true }).first();
  await chat.click();
  await sheet.waitFor({ timeout: 10_000 });
  await sheet.getByRole("button", { name: "New chat", exact: true }).filter({ visible: true }).first().click();
  await showChatAgent(page, /^Chat with Builder/);
  await page.getByRole("button", { name: /^Chat with Builder/ }).first().click();
  await box.waitFor({ timeout: 15_000 });
  await sheet.getByText("with Builder", { exact: false }).filter({ visible: true }).first().waitFor({ timeout: 5_000 });
  const viewport = page.viewportSize();
  for (const [name, control] of [["Message", box], ["Send message", send]]) {
    const b = await control.boundingBox();
    if (!b || b.y < 0 || b.y + b.height > viewport.height || b.x < 0 || b.x + b.width > viewport.width) throw new Error(`${label}: ${name} is outside the viewport: ${JSON.stringify(b)}`);
  }
  chatControl({ replyMs: 1500 });
  const first = `Sidebar chat check: is the nightly build green? (${label})`;
  await box.fill(first);
  await send.click();
  await send.click({ timeout: 1000 }).catch(() => {}); // a second tap sends nothing more
  await waitForChat(first, sentOnce([first]), "a sidebar chat message sent once");
  await sheet.getByText(`On "${first}`, { exact: false }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
  await settle(page, 400);
  await shoot(page, "phone-sidebar-chat-sheet");
  console.log(`${label}: a message from the sidebar's sheet reached Builder once and the reply showed`);

  // A failed send keeps its text with Retry and goes once.
  chatControl({ fail: "before", times: 1, replyMs: 1500 });
  const failing = `Sidebar chat check: fails once (${label})`;
  await box.fill(failing);
  await send.click();
  await retry.waitFor({ timeout: 15_000 });
  await sheet.getByText(failing, { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 5_000 });
  if (fakeChatWith(first).some((line) => line.includes(failing))) throw new Error(`${label}: a failed message was posted`);
  await retry.click();
  await waitForChat(first, sentOnce([first, failing]), "Retry from the sidebar's sheet");
  chatControl(null);
  console.log(`${label}: a failed message kept its text and Retry sent it once`);

  // Close: the same tab and scroll offset under it.
  const placeIsKept = async (what) => {
    await sheet.waitFor({ state: "hidden", timeout: 10_000 });
    await settle(page, 500);
    if ((await tab("Updates").getAttribute("aria-selected")) !== "true") throw new Error(`${label}: ${what} left Updates`);
    const after = await scroller(null);
    if (before !== null && Math.abs((after ?? 0) - before) > 2) throw new Error(`${label}: ${what} moved the list from ${before} to ${after}`);
  };
  await sheet.getByRole("button", { name: "Close chat", exact: true }).click();
  await placeIsKept("closing the chat");
  // Reopening shows the same conversation; All chats offers the others.
  await chat.click();
  await sheet.waitFor({ timeout: 10_000 });
  await sheet.getByText(failing, { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 10_000 });
  await sheet.getByRole("button", { name: "All chats", exact: true }).filter({ visible: true }).first().click();
  await sheet.getByRole("button", { name: /^Chat What to check in a payments PR with Reviewer/ }).first().waitFor({ timeout: 15_000 });
  await sheet.getByRole("button", { name: "Close chat", exact: true }).click();
  await placeIsKept("reopening and closing the chat");
  console.log(`${label}: closing the sheet kept Updates at ${before} px; reopening showed the same chat and All chats the rest`);
}

// --only inbox-density (SWE-1677; a fresh pair per size, Build box an Operations fake): Multica as
// Paseo's sidebar view with two hosts, no Priority pins, Updates open. It measures where the first row
// starts (desktop y <= 325, phone y <= 438 at 390x844 with six whole rows), checks the toolbar and the
// tab line fit at 320/360/390 on a phone, then filters Unread + From one agent on Laptop, marks the
// matches read (only Laptop's calls.log gets them, Needs me keeps its count) and uses a row's Actions
// target for Add to Priority, then Archive with Undo.
async function shootInboxDensity(context, label, compact) {
  const page = await context.newPage();
  const calls = (dir) => readFileSync(join(dir, "fake-multica", "calls.log"), "utf8");
  const reads = (dir) => calls(dir).split("\n").filter((line) => / multica inbox read /.test(line));
  await openApp(page, compact);
  await addSecondHost(page, compact);
  await page.goto(`${url}settings`);
  await page.getByText("Sidebar", { exact: true }).first().click();
  await page.getByText("Default view", { exact: true }).first().click();
  await page.getByRole("menuitem", { name: "Multica", exact: true }).click();
  await page.goto(url);
  const drawer = page.getByTestId("multica-sidebar-inbox").filter({ visible: true }).first();
  const zone = drawer.getByTestId("priority-drop-zone");
  if (compact) {
    const openMenu = page.getByRole("button", { name: "Open menu", exact: true }).filter({ visible: true }).first();
    await openMenu.or(zone).first().waitFor({ timeout: 30_000 });
    if (await openMenu.isVisible()) await openMenu.click();
  }
  await zone.waitFor({ timeout: 30_000 });
  await zone.getByRole("heading", { name: "Priority · 0", exact: true }).waitFor();
  const tab = (name) => drawer.getByRole("tab", { name: `Show ${name}`, exact: true }).filter({ visible: true }).first();
  const count = async (name) => Number((await tab(name).innerText()).match(/\d+/)?.[0] ?? 0);
  const rows = drawer.getByRole("button", { name: /, (un)?read$/ }).filter({ visible: true });
  await drawer.getByLabel("On Build box", { exact: true }).first().waitFor({ timeout: 30_000 });
  await tab("Updates").click();
  await rows.first().waitFor({ timeout: 30_000 });
  await settle(page, 1200);
  const mark = drawer.getByRole("button", { name: MARK_READ }).filter({ visible: true }).first();

  // Each row is described on the web (aria-describedby; React Native's hint is dropped there): key,
  // reason, actor and host after its "<title>, unread" name.
  const described = await rows.evaluateAll((els) => els.map((el) => document.getElementById(el.getAttribute("aria-describedby") ?? "")?.textContent ?? ""));
  const bad = described.filter((text) => !/^[A-Z]+-\d+, .*from .+, on (Laptop|Build box)/.test(text));
  if (bad.length) throw new Error(`${label}: rows without a web description: ${JSON.stringify(bad.slice(0, 3))}`);
  console.log(`${label}: rows are described, e.g. "${described[0]}"`);

  // Where the list starts, and how many whole rows the sidebar shows.
  async function measure(what) {
    const edge = await drawer.boundingBox();
    const bottom = Math.min(edge.y + edge.height, page.viewportSize().height);
    const boxes = await rows.evaluateAll((els) => els.map((el) => { const r = el.getBoundingClientRect(); return { y: r.y, bottom: r.bottom }; }));
    const whole = boxes.filter((box) => box.y >= 0 && box.bottom <= bottom + 0.5).length;
    console.log(`${label} ${what}: first row at y ${Math.round(boxes[0].y)} (${Math.round(boxes[0].y - edge.y)} below the sidebar's top), ${whole} whole rows above y ${Math.round(bottom)}`);
    return { first: boxes[0].y, whole };
  }
  const otherTabs = drawer.getByRole("button", { name: /^Other Inbox tabs/ });
  const tabs = ["Needs me", "Updates"].map(tab).concat(otherTabs);
  const filter = drawer.getByRole("button", { name: /^Inbox filter: / }).first();
  // The toolbar and the tab strip each fit on one line with both hosts enabled.
  async function fits(what) {
    await checkToolbarFits(page, [...(compact ? ["Issues"] : []), "Search Multica tickets", "Running", "Refresh Inbox"], [], `${label} sidebar toolbar ${what}`, drawer);
    await checkToolbarFits(page, ["Create ticket", "Inbox actions", ...(compact && page.viewportSize().width > 340 ? ["Chat"] : [])], [...tabs, mark, filter], `${label} sidebar tab line ${what}`, drawer);
    const tops = new Set(await Promise.all(tabs.map(async (locator) => Math.round((await locator.boundingBox()).y))));
    if (tops.size !== 1) throw new Error(`${label} ${what}: tabs take ${tops.size} lines`);
    console.log(`${label} ${what}: one tab line`);
    for (const name of ["Snoozed", "Archived"]) {
      await otherTabs.click();
      await page.getByRole("button", { name: `Show ${name}`, exact: true }).filter({ visible: true }).click();
      await untilAsync(async () => (await otherTabs.innerText()).trim() === name, `${name} selected in the Inbox tab picker`, 5000);
    }
    await tab("Updates").click();
    await rows.first().waitFor();

  }
  const at = await measure(compact ? "390x844" : "1440x900");
  await fits(compact ? "at 390" : "in the 320 px desktop sidebar");
  if (at.first > (compact ? 438 : 325)) throw new Error(`${label}: the first Updates row starts at y ${Math.round(at.first)}, over ${compact ? 438 : 325}`);
  if (compact && at.whole < 6) throw new Error(`${label}: only ${at.whole} whole Updates rows at 390x844`);
  await shoot(page, `${label}-inbox-density`);
  if (compact) {
    for (const width of [360, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await settle(page, 500);
      await fits(`at ${width}`);
    }
    await page.setViewportSize(SIZES.phone);
    await settle(page, 500);
  }

  // Unread + From one agent on Laptop: the action counts the matches and names Laptop alone.
  const needs = await count("Needs me");
  const updates = await count("Updates");
  await drawer.getByRole("switch", { name: "Unread only", exact: true }).click();
  await settle(page, 400);
  await drawer.getByRole("button", { name: /^Inbox filter: / }).first().click();
  const search = page.getByLabel("Search filters", { exact: true }).filter({ visible: true }).first();
  await search.waitFor({ timeout: 10_000 });
  await search.fill("Docs Bot");
  await settle(page, 400);
  const options = await page.getByRole("checkbox", { name: /Docs Bot/ }).filter({ visible: true }).evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")));
  const pick = options.find((name) => /^From: .*Docs Bot.*Laptop/.test(name ?? "")) ?? options.find((name) => /^From: /.test(name ?? ""));
  if (!pick) throw new Error(`${label}: no From option for Docs Bot: ${JSON.stringify(options)}`);
  await page.getByRole("checkbox", { name: pick, exact: true }).filter({ visible: true }).first().click();
  if (!/Laptop/.test(pick)) {
    // A From option for both hosts: narrow to Laptop with the Host filter.
    await search.fill("Laptop");
    await settle(page, 300);
    await page.getByRole("checkbox", { name: /^Host: Laptop/ }).filter({ visible: true }).first().click();
  }
  // The sidebar is compact on every size: the filter menu is a sheet with Done.
  await page.getByRole("button", { name: "Done filtering", exact: true }).filter({ visible: true }).first().click();
  await search.waitFor({ state: "hidden", timeout: 5000 });
  await settle(page, 800);
  const markSays = await mark.getAttribute("aria-label");
  const marked = Number(markSays.match(/^Mark (\d+) updates? as read on Laptop$/)?.[1] ?? NaN);
  if (!(marked > 0) || marked !== await rows.count()) throw new Error(`${label}: Mark read says "${markSays}" over ${await rows.count()} matching rows`);
  const before = { a: reads(home).length, b: reads(secondHome).length };
  await mark.click();
  await waitUntil(() => reads(home).length > before.a, "Laptop's inbox read");
  await settle(page, 1200);
  const sent = reads(home).slice(before.a).join(" ").match(/[0-9a-f]{8}-[0-9a-f-]{27}/g) ?? [];
  if (sent.length !== marked) throw new Error(`${label}: Laptop got ${sent.length} ids for ${marked} rows`);
  if (reads(secondHome).length !== before.b) throw new Error(`${label}: Build box got an inbox read`);
  const said = await drawer.getByTestId("inbox-bulk-result").first().innerText();
  if (said !== `Marked ${marked} read on Laptop. Read rows stay listed until you leave this view.`) throw new Error(`${label}: the result said "${said}"`);
  if (await count("Updates") !== updates - marked || await count("Needs me") !== needs) throw new Error(`${label}: counts after marking: Updates ${await count("Updates")} (was ${updates}), Needs me ${await count("Needs me")} (was ${needs})`);
  console.log(`${label}: ${markSays}; Laptop got ${sent.length} ids, Build box none; Updates ${updates} -> ${updates - marked}, Needs me ${needs}`);
  await shoot(page, `${label}-inbox-density-marked`);
  // Clear takes Unread off too.
  await drawer.getByRole("button", { name: "Clear filters", exact: true }).first().click();
  await settle(page, 800);

  // A row's one Actions target: Add to Priority, then Archive and Undo from the same menu.
  const first = async () => (await rows.first().getAttribute("aria-label")).replace(/, (un)?read$/, "");
  const title = await first();
  const escaped = title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const actions = drawer.getByRole("button", { name: `Actions for ${title}`, exact: true }).first();
  await actions.click();
  await page.getByRole("button", { name: "Add to Priority", exact: true }).filter({ visible: true }).first().click();
  await zone.getByRole("heading", { name: "Priority · 1", exact: true }).waitFor({ timeout: 5000 });
  // A ticket in Priority leaves the Inbox list.
  await drawer.getByRole("button", { name: `Actions for ${title}`, exact: true }).waitFor({ state: "hidden", timeout: 5000 });
  await settle(page, 400);
  const next = await first();
  const following = await rows.nth(1).getAttribute("aria-label");
  const focusedLabel = () => page.evaluate(() => document.activeElement?.getAttribute("aria-label"));
  const expectFocus = (name) => untilAsync(async () => await focusedLabel() === name, `focus on ${name}`, 5000);
  await drawer.getByRole("button", { name: `Actions for ${next}`, exact: true }).first().click();
  await page.getByRole("button", { name: "Archive", exact: true }).filter({ visible: true }).first().click();
  await drawer.getByRole("button", { name: new RegExp(`^${next.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}, (un)?read$`) }).first().waitFor({ state: "hidden", timeout: 5000 });
  await expectFocus(following);
  const undo = page.getByRole("button", { name: "Undo", exact: true }).filter({ visible: true }).first();
  await undo.waitFor({ timeout: 5000 });
  const announcement = drawer.locator('[aria-live="polite"]').filter({ hasText: /^Archived .+\.$/ });
  await announcement.waitFor({ timeout: 5000 });
  await undo.click();
  await drawer.getByRole("button", { name: new RegExp(`^${next.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}, (un)?read$`) }).first().waitFor({ timeout: 10_000 });
  console.log(`${label}: Actions added "${escaped}" to Priority, archived "${next}" and Undo brought it back`);

  if (!compact) {
    const row = rows.first();
    const original = await row.getAttribute("aria-label");
    const second = await rows.nth(1).getAttribute("aria-label");
    const toggled = original.endsWith(", unread") ? original.replace(/unread$/, "read") : original.replace(/read$/, "unread");
    await row.focus();
    await page.keyboard.press("j");
    await expectFocus(second);
    await page.keyboard.press("k");
    await expectFocus(original);
    await page.keyboard.press("u");
    await expectFocus(toggled);
    await undo.waitFor();
    await page.keyboard.press("z");
    await expectFocus(original);
    await undo.waitFor({ state: "hidden" });
    await page.keyboard.press("e");
    await expectFocus(second);
    await undo.waitFor();
    const archived = drawer.getByRole("button", { name: original, exact: true });
    await archived.waitFor({ state: "hidden" });
    await page.keyboard.press("z");
    await archived.waitFor();
    await undo.waitFor({ state: "hidden" });

    await drawer.getByRole("button", { name: "Search Multica tickets", exact: true }).click();
    const input = drawer.getByRole("textbox", { name: "Search Multica", exact: true }).filter({ visible: true }).first();
    await input.waitFor();
    await input.focus();
    const writes = () => [home, secondHome].map((dir) => calls(dir).split("\n").filter((line) => / multica inbox (read|unread|archive|unarchive) /.test(line)).length).join(",");
    const beforeTyping = writes();
    await input.pressSequentially("jkeuz");
    if (await input.inputValue() !== "jkeuz" || beforeTyping !== writes()) throw new Error("Sidebar triage ran in Search");
    await page.getByRole("button", { name: "Close search", exact: true }).filter({ visible: true }).first().click();
    console.log("desktop: J/K moved focus, U toggled read, E advanced focus and Z restored the original row; typing left Inbox unchanged");
  }

  // A source that fails: Build box's fake can't write. Laptop's rows are marked, the line names Build
  // box with its reason, and Retry sends only Build box's rows once it can write again.
  const dir = join(secondHome, "fake-multica");
  await settle(page, 1000);
  const owed = await mark.getAttribute("aria-label");
  if (!/on Laptop and Build box$/.test(owed)) throw new Error(`${label}: expected unread updates on both hosts, Mark read says "${owed}"`);
  const pre = { a: reads(home).length, b: reads(secondHome).length };
  chmodSync(dir, 0o555);
  let failed;
  try {
    await mark.click();
    const line = drawer.getByTestId("inbox-bulk-result").first();
    await untilAsync(async () => /Couldn't update \d+ on Build box \(.+\); (it stays|they stay) unread\./.test(await line.innerText().catch(() => "")), "the failed source named on the result line", 60_000);
    failed = await line.innerText();
  } finally {
    chmodSync(dir, 0o755);
  }
  if (reads(home).length === pre.a) throw new Error(`${label}: Laptop's rows weren't marked while Build box failed`);
  await settle(page, 1500);
  const retry = drawer.getByRole("button", { name: "Retry Build box", exact: true }).first();
  await retry.click();
  await waitUntil(() => reads(secondHome).length > pre.b, "Build box's retried read");
  const laptopAfter = reads(home).length;
  await untilAsync(async () => /^Marked \d+ read on Build box\.$/.test(await drawer.getByTestId("inbox-bulk-result").first().innerText().catch(() => "")), "the retry's result");
  if (reads(home).length !== laptopAfter) throw new Error(`${label}: Retry sent to Laptop too`);
  await drawer.getByRole("button", { name: "Dismiss result", exact: true }).first().click();
  await drawer.getByTestId("inbox-bulk-result").first().waitFor({ state: "hidden", timeout: 5000 });
  console.log(`${label}: with Build box failing the line said "${failed.split(". ").slice(0, 2).join(". ")}"; Retry sent Build box's rows only`);
}

const browser = await chromium.launch();
{
  // Every page of every context reports its uncaught errors (the guard in assertNoCrash).
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (...args) => {
    const context = await newContext(...args);
    context.on("page", (page) => page.on("pageerror", (error) => crashes.push(`${error.message} (${(error.stack ?? "").split("\n")[1]?.trim() ?? "no stack"})`)));
    return context;
  };
}
try {
  if (only === "notices") {
    for (const label of sizes) {
      const compact = label === "phone";
      const context = await browser.newContext({ viewport: SIZES[label], deviceScaleFactor: compact ? 2 : 1, locale: "en-US", timezoneId: "UTC", colorScheme: SCHEME, ...(compact ? { hasTouch: true } : {}) });
      await shootNotices(context, label, compact).catch(async (error) => {
        for (const page of context.pages()) await page.screenshot({ path: join(tmpdir(), `notices-failed-${label}.png`) }).catch(() => {});
        throw error;
      });
      await context.close();
    }
  }
  if (only === "inbox-usability" || only === "needs-me" || only === "inbox-density") {
    for (const label of sizes) {
      const compact = label === "phone";
      const context = await browser.newContext({ viewport: SIZES[label], deviceScaleFactor: compact ? 2 : 1, locale: "en-US", timezoneId: "UTC", colorScheme: SCHEME, ...(compact ? { hasTouch: true } : {}) });
      await (only === "needs-me" ? shootNeedsMe : only === "inbox-density" ? shootInboxDensity : shootInboxUsability)(context, label, compact).catch(async (error) => {
        for (const page of context.pages()) await page.screenshot({ path: join(out, `${only}-failed-${label}.png`) }).catch(() => {});
        throw error;
      });
      await context.close();
    }
  }
  if (only === "local-help" || only === "local-help-local") {
    for (const label of sizes) {
      const compact = label === "phone";
      const context = await browser.newContext({ viewport: SIZES[label], deviceScaleFactor: compact ? 2 : 1, locale: "en-US", timezoneId: "UTC", colorScheme: SCHEME, ...(compact ? { hasTouch: true } : {}) });
      await shootLocalHelp(context, label, compact).catch(async (error) => {
        for (const page of context.pages()) await page.screenshot({ path: join(tmpdir(), `${only}-failed-${label}.png`) }).catch(() => {});
        throw error;
      });
      await context.close();
    }
  }
  if (only === "connections") {
    for (const label of sizes) {
      const compact = label === "phone";
      const context = await browser.newContext({ viewport: SIZES[label], deviceScaleFactor: compact ? 2 : 1, locale: "en-US", timezoneId: "UTC", colorScheme: SCHEME });
      await shootConnections(context, label, compact).catch(async (error) => {
        for (const page of context.pages()) await page.screenshot({ path: join(tmpdir(), `connections-failed-${label}.png`) }).catch(() => {});
        throw error;
      });
      await context.close();
    }
  }
  if (only === "update") {
    for (const label of sizes) {
      const compact = label === "phone";
      const context = await browser.newContext({ viewport: SIZES[label], deviceScaleFactor: compact ? 2 : 1, locale: "en-US", timezoneId: "UTC", colorScheme: SCHEME, ...(compact ? { hasTouch: true } : {}) });
      await shootUpdate(context, label, compact).catch(async (error) => {
        for (const page of context.pages()) await page.screenshot({ path: join(tmpdir(), `update-failed-${label}.png`) }).catch(() => {});
        throw error;
      });
      await context.close();
    }
  }
  if (only === "inbox-filters-old") {
    if (!secondHome) throw new Error("--only inbox-filters-old needs --second-home (a host on the plugin from before #141)");
    for (const label of sizes) {
      const compact = label === "phone";
      const context = await browser.newContext({ viewport: SIZES[label], deviceScaleFactor: compact ? 2 : 1, locale: "en-US", timezoneId: "UTC", colorScheme: SCHEME });
      await shootInboxFiltersOld(context, label, compact).catch(async (error) => {
        for (const page of context.pages()) await page.screenshot({ path: join(tmpdir(), `inbox-filters-old-failed-${label}.png`) }).catch(() => {});
        throw error;
      });
      await context.close();
    }
  }
  if (only === "inbox-filters") {
    for (const label of sizes) {
      const compact = label === "phone";
      const context = await browser.newContext({ viewport: SIZES[label], deviceScaleFactor: compact ? 2 : 1, locale: "en-US", timezoneId: "UTC", colorScheme: SCHEME });
      await (secondHome ? shootInboxFiltersHosts : shootInboxFilters)(context, label, compact).catch(async (error) => {
        for (const page of context.pages()) await page.screenshot({ path: join(tmpdir(), `inbox-filters-failed-${label}.png`) }).catch(() => {});
        throw error;
      });
      await context.close();
    }
  }
  if (only === "local") {
    for (const label of sizes) {
      const compact = label === "phone";
      const context = await browser.newContext({ viewport: SIZES[label], deviceScaleFactor: compact ? 2 : 1, locale: "en-US", timezoneId: "UTC", colorScheme: SCHEME });
      await shootLocal(context, label, compact).catch(async (error) => {
        for (const page of context.pages()) await page.screenshot({ path: join(tmpdir(), `local-failed-${label}.png`) }).catch(() => {});
        throw error;
      });
      await context.close();
    }
  }
  if (only === "local-uploads") {
    for (const label of sizes) {
      const compact = label === "phone";
      const context = await browser.newContext({ viewport: SIZES[label], deviceScaleFactor: compact ? 2 : 1, locale: "en-US", timezoneId: "UTC", colorScheme: SCHEME });
      await shootLocalUploads(context, label, compact);
      await context.close();
    }
  }
  if (only === "local-write") {
    for (const label of sizes) {
      const compact = label === "phone";
      const context = await browser.newContext({ viewport: SIZES[label], deviceScaleFactor: compact ? 2 : 1, locale: "en-US", timezoneId: "UTC", colorScheme: SCHEME });
      await shootLocalWrite(context, label, compact).catch(async (error) => {
        for (const page of context.pages()) await page.screenshot({ path: join(tmpdir(), `local-write-failed-${label}.png`) }).catch(() => {});
        throw error;
      });
      await context.close();
    }
  }
  if (only === "local-inbox") {
    for (const label of sizes) {
      const compact = label === "phone";
      const context = await browser.newContext({ viewport: SIZES[label], deviceScaleFactor: compact ? 2 : 1, locale: "en-US", timezoneId: "UTC", colorScheme: SCHEME });
      await shootLocalInbox(context, label, compact).catch(async (error) => {
        for (const page of context.pages()) await page.screenshot({ path: join(tmpdir(), `local-inbox-failed-${label}.png`) }).catch(() => {});
        throw error;
      });
      await context.close();
    }
  }
  for (const [set, run] of [["board", shootBoard], ["local-empty", shootLocalEmpty], ["local-check", shootLocalCheck], ["local-waiting", shootLocalWaiting], ["local-chat", shootLocalChat]]) {
    if (only !== set) continue;
    for (const label of sizes) {
      const compact = label === "phone";
      const context = await browser.newContext({ viewport: SIZES[label], deviceScaleFactor: compact ? 2 : 1, locale: "en-US", timezoneId: "UTC", colorScheme: SCHEME });
      await run(context, label, compact).catch(async (error) => {
        for (const page of context.pages()) await page.screenshot({ path: join(tmpdir(), `${set}-failed-${label}.png`) }).catch(() => {});
        throw error;
      });
      await context.close();
    }
  }
  if (only === "search") {
    if (!secondHome) throw new Error("--only search needs --second-home");
    for (const label of sizes) {
      const compact = label === "phone";
      const context = await browser.newContext({ viewport: SIZES[label], deviceScaleFactor: compact ? 2 : 1, locale: "en-US", timezoneId: "UTC", colorScheme: SCHEME });
      await shootSearch(context, label, compact).catch(async (error) => {
        for (const page of context.pages()) await page.screenshot({ path: join(tmpdir(), `search-failed-${label}.png`) }).catch(() => {});
        throw error;
      });
      await context.close();
    }
  }
  if (only === "sidebar-chat" || only === "sidebar-build") {
    for (const label of sizes) {
      const compact = label === "phone";
      const context = await browser.newContext({ viewport: SIZES[label], deviceScaleFactor: compact ? 2 : 1, locale: "en-US", timezoneId: "UTC", colorScheme: SCHEME, hasTouch: compact });
      const run = only === "sidebar-build" ? shootSidebarBuild : shootSidebarChat;
      await run(context, label, compact).catch(async (error) => {
        for (const page of context.pages()) await page.screenshot({ path: join(tmpdir(), `${only}-failed-${label}.png`) }).catch(() => {});
        throw error;
      });
      await context.close();
    }
  }
  if (only === "sidebar-search") {
    if (!secondHome) throw new Error("--only sidebar-search needs --second-home");
    for (const label of sizes) {
      const compact = label === "phone";
      const context = await browser.newContext({ viewport: SIZES[label], deviceScaleFactor: compact ? 2 : 1, locale: "en-US", timezoneId: "UTC", colorScheme: SCHEME, hasTouch: compact });
      await shootSidebarSearch(context, label, compact).catch(async (error) => {
        for (const page of context.pages()) await page.screenshot({ path: join(tmpdir(), `sidebar-search-failed-${label}.png`) }).catch(() => {});
        throw error;
      });
      await context.close();
    }
  }
  if (only === "command") {
    if (!secondHome) throw new Error("--only command needs --second-home");
    for (const label of sizes) {
      const compact = label === "phone";
      const context = await browser.newContext({ viewport: SIZES[label], deviceScaleFactor: compact ? 2 : 1, locale: "en-US", timezoneId: "UTC", colorScheme: SCHEME });
      await shootCommand(context, label, compact).catch(async (error) => {
        for (const page of context.pages()) await page.screenshot({ path: join(tmpdir(), `command-failed-${label}.png`) }).catch(() => {});
        throw error;
      });
      await context.close();
    }
  }
  if (only === "paseo") {
    if (!secondHome) throw new Error("--only paseo needs --second-home");
    for (const label of sizes) {
      const compact = label === "phone";
      // Scale 1 on phones too: headless Chromium draws Paseo's terminal blank at scale 2.
      const context = await browser.newContext({ viewport: SIZES[label], deviceScaleFactor: 1, locale: "en-US", timezoneId: "UTC", colorScheme: SCHEME });
      await shootPaseo(context, label, compact);
      await context.close();
    }
  }
  if (only === "hop") {
    if (!secondHome) throw new Error("--only hop needs --second-home");
    for (const label of sizes) {
      const compact = label === "phone";
      const context = await browser.newContext({ viewport: SIZES[label], deviceScaleFactor: compact ? 2 : 1, locale: "en-US", timezoneId: "UTC", colorScheme: SCHEME });
      await checkHop(context, label, compact);
      await context.close();
    }
  }
  if (only === "down") {
    if (!secondHome) throw new Error("--only down needs --second-home");
    for (const label of sizes) {
      const compact = label === "phone";
      const context = await browser.newContext({ viewport: SIZES[label], deviceScaleFactor: compact ? 2 : 1, locale: "en-US", timezoneId: "UTC", colorScheme: SCHEME });
      await shootDown(context, label, compact).catch(async (error) => {
        for (const page of context.pages()) await page.screenshot({ path: join(tmpdir(), `down-failed-${label}.png`) }).catch(() => {});
        throw error;
      });
      await context.close();
    }
  }
  if (only === "slow-host") {
    if (!secondHome) throw new Error("--only slow-host needs --second-home");
    for (const label of sizes) {
      const compact = label === "phone";
      const context = await browser.newContext({ viewport: SIZES[label], deviceScaleFactor: compact ? 2 : 1, locale: "en-US", timezoneId: "UTC", colorScheme: SCHEME });
      await checkSlowHost(context, label, compact).catch(async (error) => {
        for (const page of context.pages()) await page.screenshot({ path: join(tmpdir(), `slow-host-failed-${label}.png`) }).catch(() => {});
        throw error;
      });
      await context.close();
    }
  }
  if (only === "hosts") {
    if (!secondHome) throw new Error("--only hosts needs --second-home");
    for (const label of sizes) {
      const compact = label === "phone";
      const context = await browser.newContext({ viewport: SIZES[label], deviceScaleFactor: compact ? 2 : 1, locale: "en-US", timezoneId: "UTC", colorScheme: SCHEME });
      await shootHosts(context, label, compact);
      await context.close();
    }
  }
  if (only === "latest") seedLatestTargets();
  for (const label of only === "board" || only === "hosts" || only === "slow-host" || only === "down" || only === "hop" || only === "connections" || only === "local-help" || only === "local-help-local" || only === "local" || only === "local-write" || only === "local-uploads" || only === "local-inbox" || only === "local-empty" || only === "local-check" || only === "local-waiting" || only === "local-chat" || only === "search" || only === "sidebar-search" || only === "sidebar-chat" || only === "sidebar-build" || only === "paseo" || only === "command" || only === "inbox-filters" || only === "inbox-filters-old" || only === "inbox-usability" || only === "needs-me" || only === "inbox-density" || only === "notices" || only === "update" ? [] : sizes) {
    if (only === "theme") {
      await shootTheme(label);
      continue;
    }
    const viewport = SIZES[label];
    const compact = label === "phone";
    if (only === "sidebar-view" && compact) continue;
    const hasTouch = compact && ["reply-row", "scroll", "phone-inbox-poc", "priority-inbox", "issues-host"].includes(only);
    const context = await browser.newContext({ viewport, deviceScaleFactor: compact ? 2 : 1, locale: "en-US", timezoneId: "UTC", colorScheme: SCHEME, hasTouch });
    const page = await context.newPage();
    await openApp(page, compact);
    if (only === "issues-host") {
      await checkIssuesHost(page, label, compact).catch(async (error) => {
        await shoot(page, `${label}-issues-host-failure`);
        throw error;
      });
      await context.close();
      continue;
    }
    if (only === "sidebar-view") {
      await openMultica(page, compact);
      await shootSidebarView(page, label);
      await context.close();
      continue;
    }
    if (only === "priority-inbox" && compact) {
      await shootPriorityInbox(context, page).catch(async (error) => {
        await shoot(page, "phone-priority-inbox-failure");
        throw error;
      });
      await context.close();
      continue;
    }
    if (only === "phone-inbox-poc" && compact) {
      await shootPhoneInboxPoc(context, page).catch(async (error) => {
        await shoot(page, "phone-inbox-poc-failure");
        throw error;
      });
      await context.close();
      continue;
    }
    if (only === "inbox-home" || only === "phone-inbox-poc") {
      await shootInboxHome(page, label, compact).catch(async (error) => {
        await shoot(page, `${label}-inbox-home-failure`);
        throw error;
      });
      await context.close();
      continue;
    }
    await openBoard(page, compact);
    if (only === "rotate") {
      await shootRotate(context, page, label, compact);
      await context.close();
      continue;
    }
    if (only === "motion") {
      await shootMotion(context, page, label, compact);
      await context.close();
      await checkReducedMotion(browser, label, compact);
      continue;
    }
    if (only === "uploads") {
      await shootUploads(context, page, label, compact);
      await context.close();
      continue;
    }
    if (only === "attachments") {
      await shootAttachments(page, label, compact);
      await context.close();
      continue;
    }
    if (only === "links") {
      await shootLinks(context, page, label, compact);
      await context.close();
      continue;
    }
    if (only === "comment-paging") {
      await shootCommentPaging(page, label);
      await context.close();
      continue;
    }
    if (only === "run-log") {
      await shootRunLog(page, label, compact);
      await context.close();
      continue;
    }
    if (only === "latest") {
      await shootLatest(page, label, compact);
      await context.close();
      continue;
    }
    if (only === "loading") {
      await shootLoading(page, label, compact);
      await context.close();
      continue;
    }
    if (only === "back") {
      await checkBack(page, label, compact);
      await context.close();
      continue;
    }
    if (only === "measure") {
      await measureChrome(page, compact);
      await context.close();
      continue;
    }
    if (only === "ticket") {
      await shootTicket(page, label, compact);
      await shootMention(page, label, compact);
      await context.close();
      continue;
    }
    if (only === "reply-row") {
      await checkReplyRow(page, label, compact);
      await context.close();
      continue;
    }
    if (only === "push") {
      await shootPushSettings(page, label);
      await checkPushInboxCreate(page, compact);
      await context.close();
      continue;
    }
    if (only === "keys") {
      await shootKeys(page, label, compact);
      await context.close();
      continue;
    }
    if (only === "scroll") {
      await shootScroll(page, context, label, compact);
      await context.close();
      continue;
    }
    if (only === "send") {
      await shootSend(page, label, compact);
      await context.close();
      continue;
    }
    if (only === "enter") {
      await shootEnter(page, label, compact);
      await context.close();
      continue;
    }
    if (only === "outbox") {
      await shootOutbox(page, label, compact);
      await context.close();
      continue;
    }
    if (only === "steer") {
      await shootSteer(page, label, compact);
      await context.close();
      continue;
    }
    if (only === "chat-everywhere") {
      await shootChatEverywhere(page, label, compact);
      await context.close();
      continue;
    }
    if (only === "chat") {
      await shootChat(page, label, compact);
      await context.close();
      continue;
    }
    if (only === "rapid") {
      await shootRapid(page, label, compact);
      await shootRapidSettings(page, label);
      await context.close();
      continue;
    }
    if (only === "pr" || only === "pr-actions" || only === "pr-list") {
      await { pr: shootPr, "pr-actions": shootPrActions, "pr-list": shootPrList }[only](page, label, compact);
      if (only === "pr") await shootPrNastyText(page, label, compact);
      await context.close();
      continue;
    }
    await shoot(page, `${label}-board`);
    await shootActivity(page, label);

    // The view menu, the Working view (via the "N working" chip), and the assignee filter sheet.
    await page.getByRole("button", { name: /^View: / }).click();
    await settle(page, 300);
    await shoot(page, `${label}-board-views`);
    await page.getByRole("menuitem", { name: "Show All issues" }).click();
    await page.getByRole("button", { name: /working, show them$/ }).click();
    await settle(page, 500);
    await shoot(page, `${label}-board-working`);
    await page.getByRole("button", { name: /working, show all issues$/ }).click();
    await page.getByRole("button", { name: /^Filter by assignee/ }).click();
    await page.getByRole("button", { name: "Everyone" }).waitFor({ timeout: 5000 });
    await settle(page, 500);
    await shoot(page, `${label}-board-filter`);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Everyone" }).waitFor({ state: "hidden", timeout: 5000 });
    // Wide layouts have a + on every column; a phone has one on the column it shows (In Progress).
    await page.getByRole("button", { name: compact ? "New ticket in In Progress" : "New ticket in In Review" }).click();
    await page.getByLabel("Title", { exact: true }).waitFor({ timeout: 5000 });
    await settle(page, 500);
    await shoot(page, `${label}-new-in-column`);
    // Write it myself: assignee and priority pills, and Create another keeping the dialog open.
    await page.getByRole("button", { name: "Choose assignee" }).click();
    await settle(page, 300);
    await shoot(page, `${label}-create-assignee`);
    await page.getByRole("button", { name: "Builder", exact: true }).click();
    await page.getByRole("button", { name: "Choose priority" }).click();
    await page.getByRole("button", { name: "High", exact: true }).click();
    await page.getByLabel("Create another").check();
    // Each size its own title: Multica refuses a second open ticket with the same title, and a full
    // run shares one daemon between the sizes (issue #157).
    await page.getByLabel("Title", { exact: true }).fill(compact ? "Retry the webhook on a 503" : "Retry the webhook on a 502");
    await settle(page, 300);
    await shoot(page, `${label}-create-another`);
    await page.getByRole("button", { name: /^Create(?! another)/ }).click();
    await page.getByRole("button", { name: /^Open LUM-\d+$/ }).waitFor({ timeout: 10_000 });
    await settle(page, 400);
    await shoot(page, `${label}-create-another-done`);
    await page.keyboard.press("Escape");
    await settle(page, 300);

    await page.getByRole("button", { name: "Choose project or folder" }).click();
    await settle(page, 500);
    await shoot(page, `${label}-picker`);
    await page.getByRole("button", { name: "Choose project or folder" }).click();
    await page.getByPlaceholder("Search folders and projects").waitFor({ state: "hidden", timeout: 5000 });
    await settle(page, 300);

    await shootTicket(page, label, compact);

    // The inbox: one row per ticket. Wide layouts show the selected ticket beside the list.
    await navTo(page, compact, /^Inbox, \d+ unread$/);
    await page.getByRole("button", { name: /, (un)?read$/ }).first().waitFor({ timeout: 30_000 });
    await settle(page, 1500);
    if (compact) await shoot(page, `${label}-inbox-list`);
    else {
      await shoot(page, `${label}-inbox-empty-detail`);
      await page.getByRole("button", { name: /^Retry failed card payments.*unread$/ }).click();
      await page.getByText("Understood, timeouts only", { exact: false }).first().waitFor({ timeout: 30_000 });
      await settle(page, 1200);
      await shoot(page, `${label}-inbox-list`);
    }
    // Archiving or snoozing the open ticket moves on to the next row.
    const ticketOf = (title) => page.getByRole("button", { name: new RegExp(`^${title}.*, (un)?read$`) });
    const openFromInbox = async (title, text) => {
      await ticketOf(title).first().click();
      await page.getByText(text, { exact: false }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
      await settle(page, 800);
    };
    // Each size works through its own run of rows, because the desktop pass archives and snoozes for real.
    // The next two are read from the list (issue #157: a row added to the fixtures since, #141's
    // "Migrate saved cards", made the phone wait for a row that was no longer next). A notification on
    // no ticket opens in a sheet on a phone, so the ticket's own navigation passes over it there.
    const first = compact ? "Add a latency chart to the status page" : "Rank exact title matches";
    const listed = (await page.getByRole("button", { name: /, (un)?read$/ }).filter({ visible: true }).evaluateAll((els) => els.map((el) => el.getAttribute("aria-label").replace(/, (un)?read$/, "")))).filter((name) => !(compact && name === "Quick create failed"));
    const at = listed.findIndex((name) => name.startsWith(first));
    if (at < 0 || at + 2 >= listed.length) throw new Error(`${label}: "${first}" and the two rows after it aren't in the inbox: ${JSON.stringify(listed)}`);
    const [second, third] = [listed[at + 1], listed[at + 2]];
    await openFromInbox(first, first);
    if (compact) await shoot(page, `${label}-inbox-ticket`);
    await page.getByRole("button", { name: "Archive this ticket" }).click();
    await page.getByText(second, { exact: false }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
    await page.getByRole("button", { name: "Snooze this ticket" }).click();
    await settle(page, 400);
    if (compact) await shoot(page, `${label}-inbox-ticket-snooze`);
    await page.getByRole("menuitem", { name: /^Snooze for 1 hour, until / }).filter({ visible: true }).first().click();
    await page.getByText(third, { exact: false }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
    console.log(`${label}: Archive and Snooze on an open ticket each moved to the next row`);
    if (compact) {
      await page.goBack();
      await page.getByRole("tab", { name: "Show Archived" }).waitFor({ timeout: 30_000 });
    }
    await settle(page, 800);
    if (compact) {
      // The phone's rows have no "…" button: a long press opens the menu.
      const row = page.getByRole("button", { name: /, (read|unread)$/ }).nth(1);
      const box = await row.boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.waitForTimeout(800);
      await page.mouse.up();
    } else {
      await page.getByRole("button", { name: /^Actions for / }).nth(1).click();
    }
    await settle(page, 500);
    await shoot(page, `${label}-inbox-menu`);
    await page.getByRole("button", { name: "Snooze", exact: true }).click();
    await settle(page, 500);
    await shoot(page, `${label}-inbox-snooze`);
    await page.keyboard.press("Escape");
    await settle(page, 400);
    await page.getByRole("button", { name: "Inbox actions", exact: true }).click();
    await settle(page, 500);
    await shoot(page, `${label}-inbox-bulk`);
    await page.keyboard.press("Escape");
    await settle(page, 400);
    if (compact) {
      const row = page.getByRole("button", { name: /^Retry failed card payments.*, (un)?read$/ }).first();
      await swipeLeft(page, row);
      await shoot(page, `${label}-inbox-swiped`);
      // Swiping only reveals Archive: nothing is archived until the button is tapped.
      const rows = page.getByRole("button", { name: /, (un)?read$/ });
      const before = await rows.count();
      await page.waitForTimeout(500);
      if ((await rows.count()) !== before) throw new Error("a swipe archived a row by itself");
      await page.getByRole("button", { name: /^Archive Retry failed card payments/ }).click();
      await settle(page, 800);
      if ((await rows.count()) !== before - 1) throw new Error("tapping Archive did not remove the row");
      console.log(`${label}: swipe revealed Archive, tapping it removed the row (${before} -> ${before - 1} rows)`);
    }
    await page.getByRole("tab", { name: "Show Archived" }).click();
    await settle(page, 1500);
    await shoot(page, `${label}-inbox-archived`);
    await page.getByRole("tab", { name: "Show Inbox" }).click();
    await settle(page, 800);
    // Archive all empties the inbox for the rest of the run, so it only happens on the last size; the
    // wide pass still needs rows for the sidebar view, so it archives after that.
    const lastSize = label === sizes.at(-1);
    if (compact && lastSize) await archiveAll(page, label);
    await navTo(page, compact, /^Agents$/);
    await settle(page, 1500);
    await shoot(page, `${label}-agents`);
    if (!compact) await shootSidebarView(page, label);
    await shootPushSettings(page, label);
    if (!compact && lastSize) {
      // Push settings leave the page in Paseo's settings.
      await page.goto(url);
      await openMultica(page, compact);
      await navTo(page, compact, /^Inbox, /);
      await archiveAll(page, label);
    }
    await context.close();
  }
} finally {
  await browser.close();
}
if (crashes.length) throw new Error(`uncaught page errors during the run:\n${crashes.join("\n")}`);
