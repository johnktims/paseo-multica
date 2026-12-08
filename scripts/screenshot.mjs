// Screenshots of the plugin in the dev daemon's web UI, at desktop and phone sizes.
//
//   scripts/dev-daemon.sh start
//   node scripts/screenshot.mjs [--url http://127.0.0.1:6800/] [--out docs/screenshots]
//
// Without --url it reads the port of the dev daemon from $PASEO_DEV_HOME (the same default as
// dev-daemon.sh). Uses the Playwright Chromium build that matches the pinned playwright package.
// The inbox shots archive and snooze tickets and finally archive everything, so restart the dev daemon before each
// run (and between sizes, with --size) to reseed the fixtures.
import { mkdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { chromium } from "playwright";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const { values } = parseArgs({ options: { url: { type: "string" }, out: { type: "string" }, only: { type: "string" }, size: { type: "string" } } });
// --only ticket|pr|pr-actions|pr-list: just the ticket page or pull request shots (faster while working on them).
const only = values.only ?? null;
// --size desktop|phone: one size only. The inbox shots archive and snooze for real, so for a clean set run each size
// against a freshly started dev daemon.
const sizes = values.size ? [values.size] : ["desktop", "phone"];
const home = process.env.PASEO_DEV_HOME || join(process.env.TMPDIR || tmpdir(), "paseo-multica-dev");
const url = values.url ?? `http://127.0.0.1:${readFileSync(join(home, "port"), "utf8").trim()}/`;
const out = resolve(values.out ?? join(repo, "docs/screenshots"));
mkdirSync(out, { recursive: true });

const SIZES = {
  desktop: { width: 1440, height: 900 },
  phone: { width: 390, height: 844 },
};
const TICKET = /^LUM-1: /;

async function settle(page, ms = 800) {
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.waitForTimeout(ms);
}

// First run in a fresh browser: skip onboarding and allow the plugin, in whatever order they show.
async function openApp(page, compact) {
  await page.goto(url);
  const sidebarItem = page.getByTestId("plugin-sidebar-multica-board");
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    const skip = page.getByText("Skip setup", { exact: true });
    const allow = page.getByTestId("plugin-execution-approval-allow");
    if (await skip.isVisible().catch(() => false)) await skip.click({ timeout: 2000 }).catch(() => {});
    else if (await allow.isVisible().catch(() => false)) await allow.click({ timeout: 2000 }).catch(() => {});
    else if (compact || (await sidebarItem.isVisible().catch(() => false))) {
      await page.waitForTimeout(500);
      if (!(await skip.isVisible().catch(() => false)) && !(await allow.isVisible().catch(() => false))) return;
    }
    await page.waitForTimeout(250);
  }
  throw new Error("Paseo web UI did not get past onboarding and plugin approval");
}

async function openBoard(page, compact) {
  if (compact) {
    const menu = page.getByTestId("menu-button");
    if (await menu.isVisible().catch(() => false)) await menu.click();
  }
  await page.getByTestId("plugin-sidebar-multica-board").click();
  // The sidebar reopens the last ticket viewed on this device; go back to the board.
  const comment = page.getByRole("textbox", { name: "Comment", exact: true });
  if (await comment.isVisible({ timeout: 3000 }).catch(() => false)) await closeTicket(page, compact);
  await page.getByText("Updated ", { exact: false }).first().waitFor({ timeout: 30_000 });
  await settle(page);
}

async function closeTicket(page, compact) {
  if (compact) await page.goBack();
  else await page.getByRole("button", { name: "Back to board" }).click();
  await settle(page, 500);
}

async function openTicket(page, name, waitForText) {
  await page.getByRole("button", { name }).first().click();
  await page.getByText(waitForText, { exact: false }).first().waitFor({ timeout: 30_000 });
  await settle(page);
}

// The ticket page: LUM-1 has a running agent, LUM-3 older activities and a review thread.
async function shootTicket(page, label, compact) {
  await openTicket(page, TICKET, "Understood, timeouts only");
  await shoot(page, `${label}-ticket`);
  const runRow = page.getByLabel("Builder is working", { exact: true }).last();
  await runRow.scrollIntoViewIfNeeded();
  await settle(page, 1200);
  await shoot(page, `${label}-ticket-run`);
  await page.getByRole("button", { name: "Show transcript", exact: true }).click();
  await page.getByText('rg -n "isRetryable"', { exact: false }).first().waitFor({ timeout: 15_000 });
  await page.getByRole("button", { name: "Hide transcript", exact: true }).evaluate((el) => el.scrollIntoView({ block: "start" }));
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
    await page.getByRole("button", { name: "Hide properties" }).evaluate((el) => el.scrollIntoView({ block: "start" }));
  } else {
    await page.getByRole("button", { name: "Change status" }).click();
    await page.getByRole("button", { name: "Set status Done" }).waitFor({ timeout: 10_000 });
  }
  await settle(page, 600);
  await shoot(page, `${label}-ticket-properties`);
  await closeTicket(page, compact);
}

// The PR review screen against the fake gh: lumen-demo/checkout-web#101, linked to LUM-1.
// Every step clicks the real control, so this doubles as a walk through the review flow.
async function shootPr(page, label, compact) {
  const button = (name) => page.getByRole("button", { name, exact: true });
  await openTicket(page, TICKET, "Understood, timeouts only");
  await page.getByRole("button", { name: "Open pull request lumen-demo/checkout-web number 101" }).click();
  await page.getByText("Retry card payments once on a gateway timeout").filter({ visible: true }).first().waitFor({ timeout: 30_000 });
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
  await page.getByRole("checkbox", { name: "Viewed docs/payments.md" }).first().click();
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
async function shootPrList(page, label, compact) {
  const chip = page.getByLabel(/^Pull request lumen-demo\/checkout-web number 101: /).filter({ visible: true }).first();
  await chip.waitFor({ timeout: 30_000 });
  await settle(page, 600);
  await shoot(page, `${label}-board-pr-chips`);
  await page.getByRole("button", { name: /^Open inbox, / }).first().click();
  await page.getByLabel(/^Pull request lumen-demo\/.* number \d+: /).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
  await settle(page, 600);
  await shoot(page, `${label}-inbox-pr-chips`);
  await page.getByRole("button", { name: "Show board", exact: true }).first().click();
  await settle(page, 600);
  await page.getByRole("button", { name: /^Open pull requests, \d+ need your review$/ }).first().click();
  await page.getByText("Needs my review", { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
  await settle(page, 600);
  await shoot(page, `${label}-pr-list`);
  await page.getByRole("button", { name: /^Open pull request lumen-demo\/checkout-web number 101: / }).first().click();
  await page.getByText("Retry card payments once on a gateway timeout").filter({ visible: true }).first().waitFor({ timeout: 30_000 });
  console.log(`${label}: opened a PR from the list`);
}

async function shoot(page, name) {
  const path = join(out, `${name}.png`);
  await page.screenshot({ path });
  console.log(path);
}

// Running cards carry an avatar + "Working" badge whose dot pulses; titles are never faded.
// Takes two board frames half a dot cycle apart and checks the dot's opacity moved while
// every title stayed at full opacity (the product of its own and its ancestors' opacity).
async function shootActivity(page, label) {
  const card = (name) => page.getByRole("button", { name }).first();
  const running = card(/^LUM-1: /);
  await running.getByText("Working", { exact: true }).waitFor({ timeout: 10_000 });
  const badges = await page.getByText("Working", { exact: true }).count();
  if (badges < 1) throw new Error(`${label}: no Working badge on the board`);
  const dot = running.getByTestId("activity-dot");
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
  await dot.evaluate(
    (el) =>
      new Promise((done) => {
        const check = () => (Number(getComputedStyle(el).opacity) >= 0.97 ? done() : requestAnimationFrame(check));
        check();
      }),
  );
  const first = await opacity(dot);
  const firstTitles = await titleOpacities();
  await shoot(page, `${label}-board-running-1`);
  await page.waitForTimeout(1000);
  const second = await opacity(dot);
  const secondTitles = await titleOpacities();
  await shoot(page, `${label}-board-running-2`);
  console.log(`${label}: ${badges} Working badges; LUM-1 dot opacity ${first.toFixed(2)} -> ${second.toFixed(2)}; ${firstTitles.length} titles, min opacity ${Math.min(...firstTitles, ...secondTitles)}`);
  if (!(first >= 0.97 && second < 0.6)) throw new Error(`${label}: the Working dot does not pulse`);
  if ([...firstTitles, ...secondTitles].some((value) => value !== 1)) throw new Error(`${label}: a card title is faded`);
}

// Swipes a row left with the mouse, the way a finger would drag it.
async function swipeLeft(page, locator, distance = 110) {
  // After a sheet has been opened and closed, the web build's responder needs one click on an empty spot
  // before it takes a mouse drag again (finger input is not affected).
  await page.mouse.click(5, page.viewportSize().height - 20);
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

// Settings → Plugins → multica: the phone push switches.
async function shootPushSettings(page, label) {
  await page.goto(`${url}settings`);
  await page.getByText("Plugins", { exact: true }).first().click();
  await page.getByText("multica", { exact: true }).first().click();
  await page.getByTestId("multica-push-enabled").waitFor({ timeout: 30_000 });
  await settle(page, 1000);
  await shoot(page, `${label}-push-settings`);
}

const browser = await chromium.launch();
try {
  for (const label of sizes) {
    const viewport = SIZES[label];
    const compact = label === "phone";
    const context = await browser.newContext({ viewport, deviceScaleFactor: compact ? 2 : 1, locale: "en-US", timezoneId: "UTC", colorScheme: "light" });
    const page = await context.newPage();
    await openApp(page, compact);
    await openBoard(page, compact);
    if (only === "ticket") {
      await shootTicket(page, label, compact);
      await context.close();
      continue;
    }
    if (only === "pr" || only === "pr-actions" || only === "pr-list") {
      await { pr: shootPr, "pr-actions": shootPrActions, "pr-list": shootPrList }[only](page, label, compact);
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
    await page.getByRole("button", { name: /^Open inbox/ }).click();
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
    const [first, second, third] = compact
      ? ["Add a latency chart to the status page", "Dark mode for the settings screen", "Index comment text for search"]
      : ["Rank exact title matches", "Split the checkout form into three steps", "Push notifications arrive twice"];
    await openFromInbox(first, first);
    if (compact) await shoot(page, `${label}-inbox-ticket`);
    await page.getByRole("button", { name: "Archive this ticket" }).click();
    await page.getByText(second, { exact: false }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
    await page.getByRole("button", { name: "Snooze this ticket" }).click();
    await settle(page, 400);
    if (compact) await shoot(page, `${label}-inbox-ticket-snooze`);
    await page.getByRole("button", { name: "Snooze for 1 hour" }).click();
    await page.getByText(third, { exact: false }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
    console.log(`${label}: Archive and Snooze on an open ticket each moved to the next row`);
    if (compact) {
      await page.goBack();
      await page.getByRole("tab", { name: "Show Archived" }).waitFor({ timeout: 30_000 });
    }
    await settle(page, 800);
    await page.getByRole("button", { name: /^Actions for / }).nth(1).click();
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
    // Archive all empties the inbox for the rest of the run, so it only happens on the last size.
    if (compact) {
      await page.getByRole("button", { name: "Inbox actions", exact: true }).click();
      await page.getByRole("button", { name: "Archive all", exact: true }).click();
      await shoot(page, `${label}-inbox-confirm-archive-all`);
      await page.getByRole("button", { name: "Confirm archive all" }).click();
      await page.getByText("You're all caught up").first().waitFor({ timeout: 30_000 });
      await settle(page, 800);
      await shoot(page, `${label}-inbox-empty`);
    }
    await page.getByRole("button", { name: "Show board" }).click();
    await settle(page, 500);

    if (compact) await page.getByRole("button", { name: "Show agents" }).click();
    else await page.getByText("Agents", { exact: true }).first().click();
    await settle(page, 1500);
    await shoot(page, `${label}-agents`);
    await shootPushSettings(page, label);
    await context.close();
  }
} finally {
  await browser.close();
}
