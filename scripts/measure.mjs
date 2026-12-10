// Measures the plugin's density in the dev daemon's web UI: the sizes, line heights, paddings and
// counts that issue #102 compares with Multica's own app (and #103/#104 reuse for colours and motion).
//
//   scripts/dev-daemon.sh start
//   node scripts/measure.mjs [--size desktop|phone] [--json out.json] [--shots dir]
//
// It reads the fake's invented fixtures only, prints one line per metric and, with --json, writes them
// all. Every value comes from getComputedStyle and getBoundingClientRect in the page, so the numbers
// are what a browser draws, not what the code asks for. Text is never recorded, only its length.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { chromium } from "playwright";

const { values } = parseArgs({ options: { url: { type: "string" }, size: { type: "string" }, json: { type: "string" }, shots: { type: "string" } } });
const home = process.env.PASEO_DEV_HOME || join(process.env.TMPDIR || tmpdir(), "paseo-multica-dev");
const url = values.url ?? `http://127.0.0.1:${readFileSync(join(home, "port"), "utf8").trim()}/`;
const SIZES = { desktop: { width: 1440, height: 900 }, phone: { width: 390, height: 844 } };
const sizes = values.size ? [values.size] : ["desktop", "phone"];

// In-page helpers: a box with its type and spacing, and the text-bearing descendants of an element.
function helpers() {
  const px = (v) => Math.round(parseFloat(v) * 10) / 10;
  window.__box = (el) => {
    if (!el) return null;
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return {
      x: Math.round(r.x), y: Math.round(r.y), w: px(r.width), h: px(r.height),
      fontSize: px(cs.fontSize), lineHeight: cs.lineHeight === "normal" ? "normal" : px(cs.lineHeight), fontWeight: cs.fontWeight,
      letterSpacing: cs.letterSpacing, fontFamily: cs.fontFamily.split(",")[0].replace(/"/g, ""),
      padding: [cs.paddingTop, cs.paddingRight, cs.paddingBottom, cs.paddingLeft].map(px).join(" "),
      radius: px(cs.borderTopLeftRadius), border: px(cs.borderTopWidth), gap: cs.rowGap === "normal" ? 0 : px(cs.rowGap),
      color: cs.color, background: cs.backgroundColor,
    };
  };
  // Leaf text elements inside el, top to bottom, with their length instead of their text.
  window.__texts = (el) => {
    const out = [];
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const seen = new Set();
    while (walk.nextNode()) {
      const node = walk.currentNode;
      const text = node.textContent.trim();
      if (!text || seen.has(node.parentElement)) continue;
      seen.add(node.parentElement);
      out.push({ ...window.__box(node.parentElement), len: text.length });
    }
    return out;
  };
  window.__icons = (el) => [...el.querySelectorAll("svg")].map((s) => s.getBoundingClientRect()).filter((r) => r.width > 0).map((r) => Math.round(r.width));
  window.__visible = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth; };
  // The nearest ancestor (or el) that draws a box: a border or a background.
  window.__boxed = (el) => {
    for (let e = el; e; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (parseFloat(cs.borderTopWidth) > 0 || cs.backgroundColor !== "rgba(0, 0, 0, 0)") return e;
    }
    return el;
  };
}

async function settle(page, ms = 800) {
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.waitForTimeout(ms);
}

async function passOnboarding(page, compact) {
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

async function openApp(page, compact) {
  await page.goto(url);
  await passOnboarding(page, compact);
  // Tickets open at the top, as Multica's do.
  await page.evaluate(() => {
    const key = "@paseo:plugin-device-settings:multica/navigation";
    const saved = JSON.parse(localStorage.getItem(key) || '{"version":1,"values":{}}');
    localStorage.setItem(key, JSON.stringify({ version: saved.version, values: { ...saved.values, openAtLatest: false } }));
  });
  await page.reload();
  await passOnboarding(page, compact);
  if (compact) {
    const menu = page.getByTestId("menu-button").filter({ visible: true }).first();
    if (await menu.isVisible({ timeout: 5000 }).catch(() => false)) await menu.click();
  }
  await page.getByTestId("plugin-sidebar-multica-board").click();
  await settle(page, 1500);
}

async function navTo(page, compact, name) {
  if (compact) {
    const homeButton = page.getByRole("button", { name: "New issue", exact: true });
    for (let i = 0; i < 4 && !(await homeButton.isVisible().catch(() => false)); i++) {
      await page.goBack();
      await settle(page, 500);
    }
  }
  await page.getByRole("button", { name }).first().click();
  await settle(page, 1000);
}

// --shots: a PNG of each screen as it was measured (outside docs/screenshots; for comparing by eye).
async function shot(page, size, name) {
  if (!values.shots) return;
  mkdirSync(values.shots, { recursive: true });
  await page.screenshot({ path: join(values.shots, `${size}-${name}.png`) });
}

const median = (xs) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] : null);

async function measureBoard(page) {
  return page.evaluate(() => {
    const cards = [...document.querySelectorAll('[role=button][aria-label^="LUM-"]')].filter((e) => /^LUM-\d+: /.test(e.getAttribute("aria-label")) && e.getBoundingClientRect().width > 150);
    const boxes = cards.map((c) => window.__box(window.__boxed(c)));
    const columns = new Map();
    for (const b of boxes) columns.set(b.x, [...(columns.get(b.x) ?? []), b]);
    let gap = null;
    let visible = 0;
    for (const list of columns.values()) {
      list.sort((a, b) => a.y - b.y);
      if (list.length > 1 && gap === null) gap = list[1].y - (list[0].y + list[0].h);
      visible = Math.max(visible, list.filter((b) => b.y + b.h <= innerHeight && b.y >= 0).length);
    }
    const rich = cards.map((c) => [c, window.__texts(c)]).sort((a, b) => b[1].length - a[1].length)[0];
    const header = [...document.querySelectorAll("[aria-label]")].find((e) => /^(Backlog|Todo|In Progress), \d+$/.test(e.getAttribute("aria-label")) && window.__visible(e));
    const headerTexts = header ? window.__texts(header) : [];
    return {
      cardHeights: boxes.map((b) => b.h),
      card: boxes[0],
      cardGap: gap,
      cardsVisible: visible,
      cardTexts: rich ? rich[1] : [],
      cardIcons: rich ? window.__icons(rich[0]) : [],
      columnHeader: header ? window.__box(header) : null,
      columnHeaderText: headerTexts[0] ?? null,
    };
  });
}

async function measureInbox(page) {
  return page.evaluate(() => {
    const rows = [...document.querySelectorAll("[role=button][aria-label]")].filter((e) => /, (un)?read$/.test(e.getAttribute("aria-label")) && window.__visible(e));
    const boxes = rows.map((r) => window.__box(r));
    return {
      rowHeights: boxes.map((b) => b.h),
      row: boxes[0],
      rowsVisible: boxes.filter((b) => b.y + b.h <= innerHeight).length,
      rowTexts: rows[0] ? window.__texts(rows[0]) : [],
      rowIcons: rows[0] ? window.__icons(rows[0]) : [],
    };
  });
}

async function measureTicket(page) {
  return page.evaluate(() => {
    const texts = window.__texts(document.body).filter((t) => t.x > (innerWidth > 600 ? 560 : 0) && t.y >= 0 && t.y < innerHeight);
    const title = texts.slice().sort((a, b) => b.fontSize - a.fontSize)[0];
    const label = [...document.querySelectorAll("div")].find((e) => e.childElementCount === 0 && e.textContent === "Status" && window.__visible(e));
    let row = label;
    while (row && row.getBoundingClientRect().width < 200) row = row.parentElement;
    const composer = document.querySelector('[aria-label="Comment"]');
    const composerBox = composer ? window.__boxed(composer.parentElement) : null;
    const comment = [...document.querySelectorAll("[role=button][aria-label^='Reply to ']")][0];
    let card = comment;
    while (card && !(parseFloat(getComputedStyle(card).borderTopWidth) > 0)) card = card.parentElement;
    const cardTexts = card ? window.__texts(card) : [];
    const body = cardTexts.filter((t) => t.len > 30)[0] ?? null;
    return {
      title,
      description: texts.find((t) => t.y > (title?.y ?? 0) + (title?.h ?? 0) && t.len > 30) ?? null,
      propertyLabel: label ? window.__box(label) : null,
      propertyRow: row ? window.__box(row) : null,
      commentCard: card ? window.__box(card) : null,
      commentAuthor: cardTexts[0] ?? null,
      commentBody: body,
      composer: composerBox ? window.__box(composerBox) : null,
      composerInput: composer ? window.__box(composer) : null,
    };
  });
}

async function measureChat(page) {
  return page.evaluate(() => {
    const rows = [...document.querySelectorAll("[role=button][aria-label^='Chat ']")].filter((e) => / with /.test(e.getAttribute("aria-label")) && window.__visible(e));
    const input = document.querySelector('[aria-label="Message"]');
    const bubbles = [...document.querySelectorAll("div")].filter((e) => {
      const cs = getComputedStyle(e);
      const r = e.getBoundingClientRect();
      return r.x > innerWidth / 2 && parseFloat(cs.borderTopLeftRadius) >= 8 && cs.backgroundColor !== "rgba(0, 0, 0, 0)" && r.height > 24 && r.width > 40 && r.width < 700 && window.__visible(e);
    });
    return {
      listRow: rows[0] ? window.__box(rows[0]) : null,
      listRowTexts: rows[0] ? window.__texts(rows[0]) : [],
      bubble: bubbles[0] ? window.__box(bubbles[0]) : null,
      bubbleText: bubbles[0] ? window.__texts(bubbles[0])[0] ?? null : null,
      composer: input ? window.__box(window.__boxed(input.parentElement)) : null,
      composerInput: input ? window.__box(input) : null,
    };
  });
}

async function measureNav(page) {
  return page.evaluate(() => {
    const item = [...document.querySelectorAll("[role=button][aria-label]")].find((e) => /^Inbox, \d+ unread$/.test(e.getAttribute("aria-label")) && window.__visible(e));
    const section = [...document.querySelectorAll("div")].find((e) => e.childElementCount === 0 && /^(WORKSPACE|Workspace)$/.test(e.textContent) && window.__visible(e));
    return { row: item ? window.__box(item) : null, rowText: item ? window.__texts(item)[0] ?? null : null, rowIcons: item ? window.__icons(item) : [], section: section ? window.__box(section) : null };
  });
}

const results = {};
const browser = await chromium.launch();
try {
  for (const size of sizes) {
    const compact = size === "phone";
    const context = await browser.newContext({ viewport: SIZES[size], deviceScaleFactor: 1, isMobile: compact, hasTouch: compact });
    const page = await context.newPage();
    await page.addInitScript(helpers);
    await openApp(page, compact);
    const r = (results[size] = {});
    if (!compact) r.nav = await measureNav(page);
    if (compact) await navTo(page, compact, /^Issues/);
    await page.getByText("Updated ", { exact: false }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
    await settle(page, 1000);
    r.board = await measureBoard(page);
    await shot(page, size, "board");
    await page.getByRole("button", { name: /^LUM-1: / }).first().click();
    await page.getByRole("textbox", { name: "Comment", exact: true }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
    await settle(page, 1500);
    r.ticket = await measureTicket(page);
    await shot(page, size, "ticket");
    if (compact) await page.goBack();
    else await page.getByRole("button", { name: "Back to board" }).click();
    await settle(page, 500);
    await navTo(page, compact, /^Inbox, \d+ unread$/);
    await page.getByRole("button", { name: /, (un)?read$/ }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
    await settle(page, 1000);
    r.inbox = await measureInbox(page);
    await shot(page, size, "inbox");
    if (!compact) {
      await page.getByRole("button", { name: /^Chat/ }).first().click();
      await page.getByRole("button", { name: "New chat", exact: true }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
      await settle(page, 800);
      const first = page.getByRole("button", { name: /^Chat .* with / }).filter({ visible: true }).first();
      const listRow = await measureChat(page);
      await shot(page, size, "chat-list");
      await first.click();
      await page.getByRole("textbox", { name: "Message", exact: true }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
      await settle(page, 1200);
      r.chat = { ...(await measureChat(page)), listRow: listRow.listRow, listRowTexts: listRow.listRowTexts };
      await shot(page, size, "chat");
    }
    await context.close();
  }
} finally {
  await browser.close();
}

const font = (t) => (t ? `${t.fontSize}/${t.lineHeight} w${t.fontWeight}` : "-");
const lines = [];
for (const [size, r] of Object.entries(results)) {
  const add = (name, value) => lines.push(`${size.padEnd(8)} ${name.padEnd(30)} ${value ?? "-"}`);
  if (r.nav) {
    add("nav row height", r.nav.row?.h);
    add("nav row text", font(r.nav.rowText));
    add("nav section header", font(r.nav.section));
  }
  add("board card height (median)", median(r.board.cardHeights));
  add("board card padding", r.board.card?.padding);
  add("board card radius", r.board.card?.radius);
  add("board card gap", r.board.cardGap);
  add("board cards visible (column)", r.board.cardsVisible);
  add("board card texts", r.board.cardTexts.map(font).join(" | "));
  add("board card icons", r.board.cardIcons.join(","));
  add("board column header height", r.board.columnHeader?.h);
  add("board column header text", font(r.board.columnHeaderText));
  add("ticket title", font(r.ticket.title));
  add("ticket description", font(r.ticket.description));
  add("ticket property row height", r.ticket.propertyRow?.h);
  add("ticket property label", font(r.ticket.propertyLabel));
  add("ticket comment card padding", r.ticket.commentCard?.padding);
  add("ticket comment card radius", r.ticket.commentCard?.radius);
  add("ticket comment author", font(r.ticket.commentAuthor));
  add("ticket comment body", font(r.ticket.commentBody));
  add("ticket composer height", r.ticket.composer?.h);
  add("inbox row height (median)", median(r.inbox.rowHeights));
  add("inbox rows visible", r.inbox.rowsVisible);
  add("inbox row texts", r.inbox.rowTexts.map(font).join(" | "));
  add("inbox row icons", r.inbox.rowIcons.join(","));
  if (r.chat) {
    add("chat list row height", r.chat.listRow?.h);
    add("chat list row texts", r.chat.listRowTexts.map(font).join(" | "));
    add("chat bubble padding", r.chat.bubble?.padding);
    add("chat bubble radius", r.chat.bubble?.radius);
    add("chat bubble text", font(r.chat.bubbleText));
    add("chat composer height", r.chat.composer?.h);
  }
}
console.log(lines.join("\n"));
if (values.json) writeFileSync(values.json, JSON.stringify(results, null, 1));
