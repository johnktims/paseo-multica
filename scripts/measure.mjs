// Measures the plugin's density in the dev daemon's web UI: the sizes, line heights, paddings and
// counts that issue #102 compares with Multica's own app (and #103/#104 reuse for colours and motion).
//
//   scripts/dev-daemon.sh start
//   node scripts/measure.mjs [--size desktop|phone] [--json out.json] [--shots dir]
//
// It reads the fake's invented fixtures only, prints one line per metric and, with --json, writes them
// all. It also checks the layout issue #111 asks for and exits non-zero when one fails: on a wide
// layout the Chat button sits in each screen's top row at the same place (no column of its own), the
// board takes the full width, its first card starts by y 125 with 6 cards and 3 columns plus part of a
// fourth in view; on a phone the last board card and the last inbox row scroll clear of the floating
// Chat button. Every value comes from getComputedStyle and getBoundingClientRect in the page, so the numbers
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

// Every visible "Chat" button inside the Multica screen (right of the rail on a wide layout), with
// the row that holds it: the nearest ancestor at least 300 wide. `column`: an ancestor narrower than
// 100 and taller than 300, the shape of the dedicated strip issue #111 removed.
async function chatPlacement(page, compact) {
  return page.evaluate((compact) => {
    const buttons = [...document.querySelectorAll('[role=button][aria-label="Chat"]')].filter((b) => window.__visible(b) && (compact || b.getBoundingClientRect().x > innerWidth / 2));
    return buttons.map((b) => {
      const r = b.getBoundingClientRect();
      let column = null;
      for (let e = b.parentElement; e && e !== document.body; e = e.parentElement) {
        const q = e.getBoundingClientRect();
        if (q.width < 100 && q.height > 300) {
          column = { w: Math.round(q.width), h: Math.round(q.height) };
          break;
        }
      }
      let row = b.parentElement;
      while (row && row.getBoundingClientRect().width < 300) row = row.parentElement;
      const rr = row ? row.getBoundingClientRect() : null;
      return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), right: Math.round(innerWidth - r.right), column, row: rr ? { y: Math.round(rr.y), h: Math.round(rr.height), w: Math.round(rr.width) } : null };
    });
  }, compact);
}

// A phone: scrolls the list holding the last element matching `pick` to its end and returns that
// element's bottom and the floating button's top (the button must not cover it).
async function fabClearance(page, pick) {
  return page.evaluate((pick) => {
    const matches = [...document.querySelectorAll("[role=button][aria-label]")].filter((e) => new RegExp(pick).test(e.getAttribute("aria-label")) && e.getBoundingClientRect().width > 0);
    const last = matches[matches.length - 1];
    if (!last) return null;
    let scroller = last.parentElement;
    while (scroller && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
    if (scroller) scroller.scrollTop = scroller.scrollHeight;
    // The room the list leaves under its last row: at the end of a list long enough to scroll, the
    // last row's bottom is this far above the list's.
    const padding = scroller?.firstElementChild ? Math.round(parseFloat(getComputedStyle(scroller.firstElementChild).paddingBottom)) : null;
    return new Promise((resolve) =>
      setTimeout(() => {
        const fab = [...document.querySelectorAll('[role=button][aria-label="Chat"]')].find((b) => window.__visible(b));
        const box = window.__boxed(last).getBoundingClientRect();
        resolve({ scrolls: Boolean(scroller && scroller.scrollHeight > scroller.clientHeight), padding, lastBottom: Math.round(box.bottom), fabTop: fab ? Math.round(fab.getBoundingClientRect().top) : null, viewBottom: scroller ? Math.round(scroller.getBoundingClientRect().bottom) : null });
      }, 600),
    );
  }, pick);
}

// Clear now, and the list's end padding would keep it clear however long the list grew.
const clearOfFab = (c) => Boolean(c && c.fabTop !== null && c.lastBottom <= c.fabTop && c.padding !== null && c.viewBottom - c.padding <= c.fabTop);

const failures = [];
function check(size, what, ok, detail) {
  console.log(`${ok ? "ok  " : "FAIL"} ${size.padEnd(8)} ${what}: ${JSON.stringify(detail)}`);
  if (!ok) failures.push(`${size} ${what}`);
}

// Wide: one Chat button, in the screen's top row (36 is Paseo's own header), its right edge 16 from
// the window's, never in a strip of its own; and the same box as on the board.
function checkPlacement(size, where, placed, reference) {
  const [button] = placed;
  const ok = placed.length === 1 && !button.column && button.y >= 36 && button.y + button.h <= 36 + 48 && button.right === 16 && button.h === 28 && (!reference || (Math.abs(button.x - reference.x) <= 1 && Math.abs(button.y - reference.y) <= 2));
  check(size, `Chat button in the ${where}'s top row`, ok, placed);
  return button;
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
    let shown = 0;
    for (const list of columns.values()) {
      list.sort((a, b) => a.y - b.y);
      if (list.length > 1 && gap === null) gap = list[1].y - (list[0].y + list[0].h);
      visible = Math.max(visible, list.filter((b) => b.y + b.h <= innerHeight && b.y >= 0).length);
      shown = Math.max(shown, list.filter((b) => b.y < innerHeight && b.y + b.h > 0).length);
    }
    // Columns: whole ones inside the window, and one cut by its right edge. A column's left edge is
    // where its cards start; its right edge where they end (each column clips its cards).
    let scroller = cards[0]?.parentElement;
    while (scroller && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowX)) scroller = scroller.parentElement;
    const right = scroller ? scroller.getBoundingClientRect().right : innerWidth;
    const xs = [...columns.keys()].sort((a, b) => a - b);
    const width = boxes[0]?.w ?? 0;
    const fullColumns = xs.filter((x) => x + width <= right + 1).length;
    const partColumns = xs.filter((x) => x < right - 1 && x + width > right + 1).length;
    const rich = cards.map((c) => [c, window.__texts(c)]).sort((a, b) => b[1].length - a[1].length)[0];
    const header = [...document.querySelectorAll("[aria-label]")].find((e) => /^(Backlog|Todo|In Progress), \d+$/.test(e.getAttribute("aria-label")) && window.__visible(e));
    const headerTexts = header ? window.__texts(header) : [];
    return {
      cardHeights: boxes.map((b) => b.h),
      card: boxes[0],
      cardGap: gap,
      cardsVisible: visible,
      cardsShown: shown,
      firstCardY: boxes.length ? Math.min(...boxes.map((b) => b.y)) : null,
      fullColumns,
      partColumns,
      boardLeft: scroller ? Math.round(scroller.getBoundingClientRect().left) : null,
      boardRight: Math.round(right),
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
    await page.getByRole("button", { name: /^LUM-\d+: / }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
    await settle(page, 1000);
    r.board = await measureBoard(page);
    await shot(page, size, "board");
    let reference = null;
    if (!compact) {
      const b = r.board;
      const width = await page.evaluate(() => innerWidth);
      check(size, "board first card top <= 125", b.firstCardY <= 125, b.firstCardY);
      check(size, "board cards in view in a full column >= 6", b.cardsShown >= 6, { shown: b.cardsShown, whole: b.cardsVisible });
      check(size, "board columns: 3 whole and part of a fourth", b.fullColumns >= 3 && b.partColumns >= 1, { whole: b.fullColumns, cut: b.partColumns });
      // The Paseo sidebar (320) and the plugin's rail (240) both show; the board's scroller spans the
      // rest less its 16 px padding.
      check(size, "board spans the screen less the rail", b.boardLeft === 320 + 240 + 16 && b.boardRight === width - 16, { left: b.boardLeft, right: b.boardRight, width });
      reference = checkPlacement(size, "board", await chatPlacement(page, compact), null);
    } else {
      // The longest column (Backlog), so the list really scrolls.
      await page.getByRole("tab", { name: /^Backlog, / }).first().click();
      await settle(page, 500);
      await shot(page, size, "board-backlog");
      const clear = await fabClearance(page, "^LUM-\\d+: ");
      check(size, "last board card scrolls clear of the floating Chat button", clearOfFab(clear), clear);
      await page.getByRole("tab", { name: /^In Progress, / }).first().click();
      await settle(page, 500);
    }
    await page.getByRole("button", { name: /^LUM-1: / }).first().click();
    await page.getByRole("textbox", { name: "Comment", exact: true }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
    await settle(page, 1500);
    r.ticket = await measureTicket(page);
    await shot(page, size, "ticket");
    if (!compact) checkPlacement(size, "ticket", await chatPlacement(page, compact), reference);
    if (compact) await page.goBack();
    else await page.getByRole("button", { name: "Back to board" }).click();
    await settle(page, 500);
    await navTo(page, compact, /^Inbox, \d+ unread$/);
    await page.getByRole("button", { name: /, (un)?read$/ }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
    await settle(page, 1000);
    r.inbox = await measureInbox(page);
    await shot(page, size, "inbox");
    if (compact) {
      const clear = await fabClearance(page, ", (un)?read$");
      check(size, "last inbox row scrolls clear of the floating Chat button", clearOfFab(clear), clear);
    } else {
      checkPlacement(size, "inbox", await chatPlacement(page, compact), reference);
      await page.getByRole("button", { name: /, (un)?read$/ }).filter({ visible: true }).first().click();
      await page.getByRole("button", { name: "Archive this ticket", exact: true }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
      await settle(page, 800);
      checkPlacement(size, "inbox ticket", await chatPlacement(page, compact), reference);
      await shot(page, size, "inbox-ticket");
      for (const [where, name, ready] of [
        ["Working list", /^Working, /, () => page.getByText("LUM-1", { exact: false }).filter({ visible: true }).first()],
        ["Agents list", "Agents", () => page.getByText("Builder", { exact: true }).filter({ visible: true }).first()],
        ["Search", "Open Search", () => page.getByRole("textbox", { name: "Search Multica", exact: true }).filter({ visible: true }).first()],
        ["pull request list", /^Pull requests/, () => page.getByText("Needs my review", { exact: true }).filter({ visible: true }).first()],
      ]) {
        await navTo(page, compact, name);
        await ready().waitFor({ timeout: 30_000 });
        await settle(page, 600);
        checkPlacement(size, where, await chatPlacement(page, compact), reference);
        await shot(page, size, where.replace(/ /g, "-").toLowerCase());
      }
      await page.getByRole("button", { name: /^Open pull request lumen-demo\/checkout-web number 101: / }).first().click();
      await page.getByText("Retry card payments once on a gateway timeout").filter({ visible: true }).first().waitFor({ timeout: 30_000 });
      await settle(page, 1000);
      checkPlacement(size, "pull request", await chatPlacement(page, compact), reference);
      await shot(page, size, "pr");
      await page.goBack();
      await settle(page, 1000);
      await navTo(page, compact, /^Inbox, \d+ unread$/);
    }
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
  add("board first card top", r.board.firstCardY);
  add("board cards visible (column)", r.board.cardsVisible);
  add("board cards shown, in part too", r.board.cardsShown);
  add("board columns whole + cut", `${r.board.fullColumns} + ${r.board.partColumns}`);
  add("board scroller left..right", `${r.board.boardLeft}..${r.board.boardRight}`);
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
if (failures.length) {
  console.error(`${failures.length} layout check(s) failed:\n${failures.join("\n")}`);
  process.exitCode = 1;
}
if (values.json) writeFileSync(values.json, JSON.stringify(results, null, 1));
