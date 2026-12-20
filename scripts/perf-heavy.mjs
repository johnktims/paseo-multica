// Performance round 3: the steps scripts/perf.mjs runs against the heavy fixtures
// (FAKE_MULTICA_HEAVY=1, scripts/fake-multica/heavy.mjs; with FAKE_MULTICA_SCALE for the ticket count):
// a long thread, a long chat and 200 chats, Search keystrokes, 60 agents working, a wide and a long
// pull request, the New issue form and the pickers, event bursts, the board kept while hidden, memory
// across screen visits, and the plugin server's own footprint. Each step returns arrays (one value
// per run) that perf.mjs reports as medians with p25/p75. Nothing here runs by default; name the
// steps with --steps.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { phoneNavigation } from "./board-inbox.mjs";

export const HEAVY_STEPS = ["thread", "chat", "search-keys", "working", "pr", "create", "burst", "hidden", "memory", "server", "hosts"];

// Budgets (performance round 3), per size: interaction feedback 100 ms desktop / 250 ms phone, typing
// 50 ms a key, scrolling 55 fps, no long task over 50 / 150 ms after first content, one live event
// re-rendering only what changed, hidden screens doing no work, nothing growing per visit.
export const HEAVY_BUDGETS = {
  desktop: {
    "thread.firstPaintMs": { max: 150, margin: 1.25 },
    "thread.loadedMs": { max: 500, margin: 1.25 },
    "thread.latestMs": { max: 500, margin: 1.25 },
    "thread.fillShiftPx": { max: 2, margin: 1 },
    "chat.fillShiftPx": { max: 2, margin: 1 },
    "thread.latestFillShiftPx": { max: 2, margin: 1 },
    "thread.keyMs": { max: 50, margin: 1.25 },
    "thread.keyLongestMs": { max: 50, margin: 1.5 },
    "thread.scrollFps": { min: 55, margin: 0.95 },
    "thread.liveCommentMs": { max: 1000, margin: 1.5 },
    "thread.liveCommentRenders": { max: 3, margin: 1 },
    "chat.panelMs": { max: 100, margin: 1.25 },
    "chat.openLongMs": { max: 250, margin: 1.25 },
    "chat.keyMs": { max: 50, margin: 1.25 },
    "chat.scrollFps": { min: 55, margin: 0.95 },
    "chat.listScrollFps": { min: 55, margin: 0.95 },
    "chat.replyRenders": { max: 3, margin: 1 },
    "search-keys.keyMs": { max: 100, margin: 1.25 },
    "search-keys.keyLongestMs": { max: 50, margin: 1.5 },
    "working.openMs": { max: 100, margin: 1.25 },
    "working.idleScriptMsPerS": { max: 5, margin: 2 },
    "working.eventLongestMs": { max: 50, margin: 1.5 },
    "working.agentsOpenMs": { max: 100, margin: 1.25 },
    "pr.filesMs": { max: 250, margin: 1.25 },
    "pr.scrollFps": { min: 55, margin: 0.95 },
    "pr.longScrollFps": { min: 55, margin: 0.95 },
    "pr.toggleMs": { max: 100, margin: 1.25 },
    "pr.keyMs": { max: 50, margin: 1.25 },
    "create.formMs": { max: 100, margin: 1.25 },
    "create.assigneeMs": { max: 100, margin: 1.25 },
    "create.projectMs": { max: 100, margin: 1.25 },
    "create.labelsMs": { max: 100, margin: 1.25 },
    "create.ticketAssigneeMs": { max: 100, margin: 1.25 },
    "create.filterMenuMs": { max: 100, margin: 1.25 },
    "burst.burstLongestMs": { max: 50, margin: 1.5 },
    "burst.droppedFrames": { max: 3, margin: 1 },
    "burst.lastMs": { max: 1000, margin: 1.5 },
    "hidden.cardRenders": { max: 0, margin: 1 },
    "memory.heapGrowthMBPerCycle": { max: 0.5, margin: 2 },
    "memory.listenerGrowthPerCycle": { max: 5, margin: 2 },
    "memory.timerGrowthPerCycle": { max: 1, margin: 2 },
    "hosts.slowInboxLaptopMs": { max: 1500, margin: 1 },
    "hosts.slowWorkingLaptopMs": { max: 1500, margin: 1 },
  },
  phone: {
    "thread.firstPaintMs": { max: 300, margin: 1.25 },
    "thread.loadedMs": { max: 1000, margin: 1.25 },
    "thread.latestMs": { max: 1000, margin: 1.25 },
    "thread.fillShiftPx": { max: 2, margin: 1 },
    "chat.fillShiftPx": { max: 2, margin: 1 },
    "thread.latestFillShiftPx": { max: 2, margin: 1 },
    "thread.keyMs": { max: 50, margin: 1.25 },
    "thread.keyLongestMs": { max: 150, margin: 1.5 },
    "thread.scrollFps": { min: 55, margin: 0.95 },
    "thread.liveCommentMs": { max: 1000, margin: 1.5 },
    "thread.liveCommentRenders": { max: 3, margin: 1 },
    "chat.panelMs": { max: 250, margin: 1.25 },
    "chat.openLongMs": { max: 500, margin: 1.25 },
    "chat.keyMs": { max: 50, margin: 1.25 },
    "chat.scrollFps": { min: 55, margin: 0.95 },
    "chat.listScrollFps": { min: 55, margin: 0.95 },
    "chat.replyRenders": { max: 3, margin: 1 },
    "search-keys.keyMs": { max: 250, margin: 1.25 },
    "search-keys.keyLongestMs": { max: 150, margin: 1.5 },
    "working.openMs": { max: 250, margin: 1.25 },
    "working.idleScriptMsPerS": { max: 5, margin: 2 },
    "working.eventLongestMs": { max: 150, margin: 1.5 },
    "working.agentsOpenMs": { max: 250, margin: 1.25 },
    "pr.filesMs": { max: 500, margin: 1.25 },
    "pr.scrollFps": { min: 55, margin: 0.95 },
    "pr.longScrollFps": { min: 55, margin: 0.95 },
    "pr.toggleMs": { max: 250, margin: 1.25 },
    "pr.keyMs": { max: 50, margin: 1.25 },
    "create.formMs": { max: 250, margin: 1.25 },
    "create.assigneeMs": { max: 250, margin: 1.25 },
    "create.projectMs": { max: 250, margin: 1.25 },
    "create.labelsMs": { max: 250, margin: 1.25 },
    "create.ticketAssigneeMs": { max: 250, margin: 1.25 },
    "create.filterMenuMs": { max: 250, margin: 1.25 },
    "burst.burstLongestMs": { max: 150, margin: 1.5 },
    "burst.droppedFrames": { max: 10, margin: 1 },
    "burst.lastMs": { max: 1000, margin: 1.5 },
    "hidden.cardRenders": { max: 0, margin: 1 },
    "memory.heapGrowthMBPerCycle": { max: 0.5, margin: 2 },
    "memory.listenerGrowthPerCycle": { max: 5, margin: 2 },
    "memory.timerGrowthPerCycle": { max: 1, margin: 2 },
    "hosts.slowInboxLaptopMs": { max: 2500, margin: 1 },
    "hosts.slowWorkingLaptopMs": { max: 2500, margin: 1 },
  },
};

// Added to every page beside perf.mjs's own: keystroke-to-paint timing and live timers.
export function heavyInPage() {
  const afterPaint = (callback) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => callback(performance.now());
    channel.port2.postMessage(null);
  };
  // Keystroke to paint: from each keydown's timestamp to the frame after its input event was handled.
  let keys = null;
  let down = null;
  addEventListener("keydown", (event) => keys && (down = event.timeStamp), true);
  addEventListener(
    "input",
    () => {
      if (!keys || down === null) return;
      const from = down;
      down = null;
      requestAnimationFrame(() => afterPaint((at) => keys.push(at - from)));
    },
    true,
  );
  globalThis.__perfKeys = (on) => {
    if (on) {
      keys = [];
      return null;
    }
    const out = keys ?? [];
    keys = null;
    return out;
  };
  // Live intervals and pending timeouts (a screen that leaves one behind per visit leaks).
  const intervals = new Set();
  const timeouts = new Set();
  const { setInterval: si, clearInterval: ci, setTimeout: st, clearTimeout: ct } = globalThis;
  globalThis.setInterval = function (...args) {
    const id = si.apply(this, args);
    intervals.add(id);
    return id;
  };
  globalThis.clearInterval = function (id) {
    intervals.delete(id);
    return ci.call(this, id);
  };
  globalThis.setTimeout = function (fn, ...rest) {
    let id;
    const wrapped = typeof fn === "function" ? function (...a) { timeouts.delete(id); return fn.apply(this, a); } : fn;
    id = st.call(this, wrapped, ...rest);
    timeouts.add(id);
    return id;
  };
  globalThis.clearTimeout = function (id) {
    timeouts.delete(id);
    return ct.call(this, id);
  };
  // Whether any text node holds `text` (Markdown draws plain DOM text, not React Native's Text).
  globalThis.__perfHasText = (text) => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) if (node.textContent.includes(text)) return true;
    return false;
  };
  globalThis.__perfTimers = () => ({ intervals: intervals.size, timeouts: timeouts.size });
}

const median = (list) => {
  const sorted = list.filter((v) => typeof v === "number").sort((a, b) => a - b);
  return sorted.length ? sorted[Math.floor((sorted.length - 1) / 2)] : null;
};
const pct = (list, q) => {
  const sorted = list.filter((v) => typeof v === "number").sort((a, b) => a - b);
  return sorted.length ? Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))]) : null;
};
const round = (n) => (typeof n === "number" ? Math.round(n * 10) / 10 : n);

export function heavySteps(ctx) {
  const { page, cdp, wire, measure, compact, RUNS, home, real, cli, cliJson, navTo, untilQuiet, counters, arm, watched, longSince, scrollFps, metrics, waitCard, target, CARD, INBOX_ROW } = ctx;
  const stateFile = join(home, "fake-multica", "state.json");
  const heavy = () => (real ? null : JSON.parse(readFileSync(stateFile, "utf8")).heavy);
  const by = (name) => page.getByLabel(name, { exact: true }).filter({ visible: true }).first();
  const button = (name) => page.getByRole("button", { name }).filter({ visible: true }).first();
  // Rewrites the fake's state in one go (the stream announces each change). A changed ticket must
  // count up its revision, as Multica does: the plugin drops a repeat of a revision it has seen.
  const writeState = (change) => {
    const data = JSON.parse(readFileSync(stateFile, "utf8"));
    change(data);
    writeFileSync(`${stateFile}.perf.tmp`, JSON.stringify(data));
    renameSync(`${stateFile}.perf.tmp`, stateFile);
  };
  const renders = async () => (await counters(page)).renders;
  const diff = (after, before, name) => (after[name] ?? 0) - (before[name] ?? 0);
  // Idle starts once the screen has finished drawing: `name` hasn't rendered for `quietMs` (a long
  // list fills in while idle after it opens; that is the open's work, not idle work).
  const untilDrawn = async (name, quietMs = 1000, timeoutMs = 15_000) => {
    const started = Date.now();
    let last = (await renders())[name] ?? 0;
    let since = Date.now();
    while (Date.now() - started < timeoutMs) {
      await page.waitForTimeout(200);
      const now = (await renders())[name] ?? 0;
      if (now !== last) [last, since] = [now, Date.now()];
      else if (Date.now() - since >= quietMs) return;
    }
  };
  // The biggest scroller on screen holding `pattern` text or labels, tagged for scrollFps.
  const tagBiggest = () =>
    page.evaluate(() => {
      document.querySelectorAll("[data-perf-scroller]").forEach((el) => el.removeAttribute("data-perf-scroller"));
      let best = null;
      for (const el of document.querySelectorAll("div")) {
        const style = getComputedStyle(el);
        if (!(style.overflowY === "auto" || style.overflowY === "scroll")) continue;
        if (el.scrollHeight <= el.clientHeight + 200 || el.clientHeight < 200) continue;
        const r = el.getBoundingClientRect();
        if (r.width < 200 || r.bottom <= 0 || r.top >= innerHeight) continue;
        if (!best || el.scrollHeight > best.scrollHeight) best = el;
      }
      if (!best) return null;
      best.setAttribute("data-perf-scroller", "1");
      return { scrollHeight: best.scrollHeight, clientHeight: best.clientHeight };
    });
  const scrollTop = (top) => page.evaluate((y) => { const el = document.querySelector("[data-perf-scroller]"); if (el) el.scrollTop = y; }, top);
  const fpsRuns = async (out, key, steps = 50) => {
    for (let run = 0; run < RUNS; run++) {
      const info = await tagBiggest();
      if (!info) {
        out[key].push(null);
        continue;
      }
      await scrollTop(run % 2 ? 0 : Math.max(0, info.scrollHeight - info.clientHeight - steps * 120));
      await page.waitForTimeout(400);
      const once = await scrollFps(page, steps);
      out[key].push(once.fps);
      out[`${key}Dropped`]?.push(once.dropped ?? null);
      out[`${key}WorstFrameMs`]?.push(once.worstFrameMs ?? null);
    }
  };
  // Scrolls the biggest scroller by `dy` straight after a screen opened (while a long list may still
  // be drawing), then reports how far what is in the middle of it moved by itself over 4 s: content
  // drawn above or below must never move what you read (the rule of --only scroll, 2 px).
  const shiftUnderReader = async (dy) => {
    const info = await tagBiggest();
    if (!info) return null;
    const box = await page.locator("[data-perf-scroller]").boundingBox();
    if (!box) return null;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, dy);
    await page.waitForTimeout(250);
    const mark = () =>
      page.evaluate(() => {
        const el = document.querySelector("[data-perf-scroller]");
        const r = el.getBoundingClientRect();
        let node = globalThis.__perfMarked;
        if (!node || !node.isConnected) {
          node = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          globalThis.__perfMarked = node;
        }
        return node ? node.getBoundingClientRect().top : null;
      });
    await page.evaluate(() => (globalThis.__perfMarked = null));
    const before = await mark();
    await page.waitForTimeout(4000);
    const after = await mark();
    return before === null || after === null ? null : Math.round(Math.abs(after - before));
  };
  // Types `text` into the focused field, returning keystroke-to-paint times and the longest task.
  const typeTimed = async (text, delay = 120) => {
    const longFrom = (await counters(page)).long;
    await page.evaluate(() => globalThis.__perfKeys(true));
    await page.keyboard.type(text, { delay });
    await page.waitForTimeout(300);
    const keys = await page.evaluate(() => globalThis.__perfKeys(false));
    const long = await longSince(page, longFrom);
    return { keys, longest: Math.round(Math.max(0, ...long.map((task) => task.ms))) };
  };
  const clearField = async () => {
    await page.keyboard.press("Control+A");
    await page.keyboard.press("Delete");
  };
  // One timed tap: the time from the pointerdown to the frame that draws `targets`.
  const timed = async (targets, act, timeout = 30_000) => {
    const longFrom = (await counters(page)).long;
    await arm(page, targets);
    await act();
    const seen = await watched(page, timeout).catch(async (error) => {
      await page.screenshot({ path: join(home, "perf-timed.png") }).catch(() => {});
      throw error;
    });
    await untilQuiet(page, 300);
    const long = await longSince(page, longFrom);
    return { ...seen, longest: Math.round(Math.max(0, ...long.map((task) => task.ms))) };
  };
  const gcHeap = async () => {
    await cdp.send("HeapProfiler.collectGarbage");
    await page.waitForTimeout(200);
    await cdp.send("HeapProfiler.collectGarbage");
    const m = await metrics(cdp);
    const timers = await page.evaluate(() => globalThis.__perfTimers?.() ?? null);
    return { heapMB: round(m.JSHeapUsedSize / 1048576), listeners: m.JSEventListeners, nodes: m.Nodes, intervals: timers?.intervals ?? null, timeouts: timers?.timeouts ?? null };
  };

  async function openSearch() {
    await nav("Open Search");
    const input = page.getByRole("textbox", { name: "Search Multica", exact: true }).filter({ visible: true }).first();
    await input.waitFor({ timeout: 30_000 });
    return input;
  }

  // The long thread, through Search: the result's label is "<key>: <title>".
  async function openThread(timedOpen = true) {
    const info = heavy();
    const title = info ? "Long thread: roll out payment retries" : process.env.PERF_THREAD_TITLE;
    const input = await openSearch();
    await input.fill("");
    await input.fill(info ? "Long thread" : title);
    const result = page.getByRole("button", { name: new RegExp(`^[A-Z]+-\\d+: ${title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`) }).filter({ visible: true }).first();
    await result.waitFor({ timeout: 30_000 });
    await untilQuiet(page, 300);
    if (!timedOpen) {
      await result.click();
      await by("Comment").waitFor({ timeout: 30_000 });
      return null;
    }
    const seen = await timed([target.text(title, "paint"), target.comment], () => result.click());
    return seen;
  }

  async function backFromTicket() {
    if (compact) await page.goBack();
    else {
      const back = page.getByRole("button", { name: /^Back to / }).filter({ visible: true }).first();
      if (await back.isVisible().catch(() => false)) await back.click();
    }
    await untilQuiet(page, 300);
  }

  const setOpenAtLatest = (on) =>
    page.evaluate((value) => {
      const key = "@paseo:plugin-device-settings:multica/navigation";
      const saved = JSON.parse(localStorage.getItem(key) || '{"version":1,"values":{}}');
      localStorage.setItem(key, JSON.stringify({ version: saved.version, values: { ...saved.values, openTicketsAtTop: !value } }));
    }, on);

  // perf.mjs's navTo, but a phone that can't get back to the navigation in a few steps (Back may
  // leave the app after a reload) starts the app again.
  async function nav(name) {
    await toHome();
    await navTo(page, name);
  }
  async function toHome() {
    if (!compact) {
      // Wide layouts: a ticket (the app may reopen the last one) has a Back button to the rail.
      for (let i = 0; i < 3; i++) {
        const back = page.getByRole("button", { name: /^Back to / }).filter({ visible: true }).first();
        if (!(await back.isVisible().catch(() => false))) break;
        await back.click().catch(() => {});
        await page.waitForTimeout(300);
      }
    }
    if (compact) {
      const home = page.getByRole("button", { name: "New issue", exact: true }).filter({ visible: true }).first();
      for (let i = 0; i < 3 && !(await home.isVisible().catch(() => false)); i++) {
        if (!page.url().startsWith(ctx.url)) break;
        await page.goBack().catch(() => {});
        await page.waitForTimeout(300);
      }
      if (!(await home.isVisible().catch(() => false))) {
        await reload();
        await home.waitFor({ timeout: 30_000 }).catch(() => {});
      }
    }
  }

  async function reload() {
    // The app's start page, not the screen the page is on: a phone reloaded on a plugin screen shows
    // no menu button to tell that it got past onboarding.
    await page.goto(ctx.url);
    await ctx.passOnboarding(page);
    if (compact) await ctx.openMultica(page);
    else await page.getByTestId("plugin-sidebar-multica-board").click();
    await page.waitForTimeout(1500);
  }

  // ---- thread ------------------------------------------------------------------------------------
  async function thread() {
    const info = heavy();
    const lastText = "Update 242:";
    const out = { firstPaintMs: [], loadedMs: [], openLongestMs: [], fillShiftPx: [], latestMs: [], keyMs: [], keyP95Ms: [], keyLongestMs: [], typingThreadRenders: [], scrollFps: [], scrollFpsDropped: [], scrollFpsWorstFrameMs: [], liveCommentMs: [], liveCommentRenders: [], liveTicketRenders: [] };
    for (let run = 0; run < RUNS; run++) {
      const seen = await openThread();
      out.firstPaintMs.push(seen.paint);
      out.loadedMs.push(seen.comment);
      out.openLongestMs.push(seen.longest);
      await backFromTicket();
    }
    // Scrolling down while the rest of the thread is still drawing.
    await openThread(false);
    out.fillShiftPx = [await shiftUnderReader(600)];
    await backFromTicket();
    // Typing in the comment box with the thread mounted.
    await openThread(false);
    await untilQuiet(page, 500);
    const box = by("Comment");
    for (let run = 0; run < RUNS; run++) {
      await box.click();
      const before = await renders();
      const typed = await typeTimed("Checking the retry numbers again ");
      const after = await renders();
      out.keyMs.push(median(typed.keys));
      out.keyP95Ms.push(pct(typed.keys, 0.95));
      out.keyLongestMs.push(typed.longest);
      out.typingThreadRenders.push(diff(after, before, "TicketActivity") + diff(after, before, "Comment"));
      await clearField();
      await page.waitForTimeout(300);
    }
    await page.mouse.click(5, 450);
    await fpsRuns(out, "scrollFps");
    out.heap = await gcHeap();
    out.domNodes = await page.evaluate(() => document.querySelectorAll("*").length);
    // A comment from elsewhere, while the thread is open.
    if (info) {
      for (let run = 0; run < Math.min(RUNS, 3); run++) {
        await untilQuiet(page, 800);
        const before = await renders();
        const note = `Live note ${Date.now() % 1_000_000}`;
        await page.evaluate(() => (globalThis.__perfSeen = null));
        await page.evaluate((text) => {
          const look = () => {
            if (globalThis.__perfHasText(text)) return void (globalThis.__perfSeen = Date.now());
            requestAnimationFrame(look);
          };
          requestAnimationFrame(look);
        }, note);
        const t0 = Date.now();
        cli(["issue", "comment", "add", info.thread, "--content", note, "--output", "json"]);
        await page.waitForFunction(() => globalThis.__perfSeen !== null, null, { timeout: 30_000 });
        out.liveCommentMs.push((await page.evaluate(() => globalThis.__perfSeen)) - t0);
        await untilQuiet(page, 1500);
        const after = await renders();
        out.liveCommentRenders.push(diff(after, before, "Comment"));
        out.liveTicketRenders.push(diff(after, before, "TicketPage"));
      }
    }
    await backFromTicket();
    // Opening at the latest update: the newest comment on screen.
    await setOpenAtLatest(true);
    await reload();
    for (let run = 0; run < RUNS; run++) {
      const input = await openSearch();
      const title = info ? "Long thread: roll out payment retries" : process.env.PERF_THREAD_TITLE;
      await input.fill(info ? "Long thread" : title);
      const result = page.getByRole("button", { name: new RegExp(`^[A-Z]+-\\d+: ${title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`) }).filter({ visible: true }).first();
      await result.waitFor({ timeout: 30_000 });
      await untilQuiet(page, 300);
      // The newest comment (one the live check added, if any, else the fixtures' last).
      const seen = await timed([{ name: "latest", kind: "contains", text: info ? (out.liveCommentMs.length ? "Live note" : lastText) : process.env.PERF_THREAD_LATEST }], () => result.click()).catch(() => ({ latest: null }));
      out.latestMs.push(seen.latest);
      // Once: scrolled up straight away while the older comments are still drawing above.
      if (run === 0) out.latestFillShiftPx = [await shiftUnderReader(-600)];
      await backFromTicket();
    }
    await setOpenAtLatest(false);
    await reload();
    return out;
  }

  // ---- chat --------------------------------------------------------------------------------------
  // A phone opens Chat from the navigation, which the caller has already brought up (toChatButton):
  // the panel's time runs from the Chat tap, not from the Back before it.
  async function openChatList() {
    if (compact) await navTo(page, /^Chat/);
    else await button(/^Chat(, \d+ unread)?$/).click();
  }
  // Phone only: Issues back to the navigation, timed on its own (panelBackMs). Timing the whole way
  // from Issues in one watch counted the driver's own steps between the two taps too (its pause after
  // the Back, its checks for the drawer), about 400 ms that no user waits for. panelBackMs plus panelMs
  // is what a user waits for, from Issues to the first chat row.
  async function toChatButton() {
    const navigation = { name: "navigation", kind: "label", pattern: "^Open Search$" };
    const seen = await timed([navigation], async () => {
      await toHome();
      await phoneNavigation(page);
    }).catch(() => ({ navigation: null }));
    return seen.navigation;
  }
  async function closeChat() {
    if (compact) await page.goBack();
    else {
      const close = page.getByRole("button", { name: /^(Close chat|Hide chat)$/ }).filter({ visible: true }).first();
      if (await close.isVisible().catch(() => false)) await close.click();
      else await page.keyboard.press("Escape");
    }
    await untilQuiet(page, 300);
  }
  async function chat() {
    const info = heavy();
    const row = { name: "row", kind: "label", pattern: "^Chat .+ with " };
    const out = { panelBackMs: [], panelMs: [], panelLongestMs: [], listRows: [], listScrollFps: [], openLongMs: [], openLongLongestMs: [], fillShiftPx: [], keyMs: [], keyP95Ms: [], keyLongestMs: [], typingMessageRenders: [], scrollFps: [], scrollFpsDropped: [], replyMs: [], replyRenders: [], replyConversationRenders: [] };
    for (let run = 0; run < RUNS; run++) {
      await nav(/^Issues/);
      await waitCard(page);
      await untilQuiet(page, 300);
      if (compact) out.panelBackMs.push(await toChatButton());
      const seen = await timed([row], () => openChatList());
      out.panelMs.push(seen.row);
      out.panelLongestMs.push(seen.longest);
      out.listRows.push(await page.getByRole("button", { name: /^Chat .+ with / }).count());
      if (run === 0) await fpsRuns({ fps: out.listScrollFps }, "fps", 30).catch(() => {});
      if (run < RUNS - 1) await closeChat();
    }
    const longRow = page.getByRole("button", { name: /^Chat Long chat: the retry design with / }).filter({ visible: true }).first();
    for (let run = 0; run < RUNS; run++) {
      if (run > 0) {
        // Back to the list.
        const back = page.getByRole("button", { name: /^(Back to chats|All chats|Chats)$/ }).filter({ visible: true }).first();
        if (await back.isVisible().catch(() => false)) await back.click();
        else if (compact) await page.goBack();
        await untilQuiet(page, 300);
      }
      await longRow.scrollIntoViewIfNeeded().catch(() => {});
      const seen = await timed([{ name: "latest", kind: "contains", text: "Update 319:" }, { name: "box", kind: "selector", selector: '[aria-label="Message"]' }], () => longRow.click(), 90_000).catch(() => ({ latest: null, longest: null }));
      out.openLongMs.push(seen.latest);
      out.openLongLongestMs.push(seen.longest);
    }
    // Opened again, scrolled up straight away while the older messages are still drawing.
    {
      const back = page.getByRole("button", { name: /^(Back to chats|All chats|Chats)$/ }).filter({ visible: true }).first();
      if (await back.isVisible().catch(() => false)) await back.click();
      else if (compact) await page.goBack();
      await untilQuiet(page, 300);
      await longRow.scrollIntoViewIfNeeded().catch(() => {});
      await longRow.click();
      await page.waitForFunction(() => globalThis.__perfHasText("Update 319:"), null, { timeout: 90_000 }).catch(() => {});
      out.fillShiftPx.push(await shiftUnderReader(-600));
    }
    await untilQuiet(page, 500);
    const box = by("Message");
    for (let run = 0; run < RUNS; run++) {
      await box.click();
      const before = await renders();
      const typed = await typeTimed("How does the cap work across retries ");
      const after = await renders();
      out.keyMs.push(median(typed.keys));
      out.keyP95Ms.push(pct(typed.keys, 0.95));
      out.keyLongestMs.push(typed.longest);
      out.typingMessageRenders.push(diff(after, before, "ChatMessage"));
      await clearField();
    }
    await page.mouse.click(compact ? 5 : 700, 300);
    await fpsRuns(out, "scrollFps", 40);
    // A reply arriving: one message sent, the agent's answer (the fake's scripted agent).
    if (info) {
      writeFileSync(join(home, "fake-multica", "chat-control.json"), JSON.stringify({ replyMs: 1500 }));
      for (let run = 0; run < Math.min(RUNS, 3); run++) {
        await box.click();
        const text = `Ping ${run} ${Date.now() % 100000}`;
        await page.keyboard.type(text);
        await untilQuiet(page, 300);
        const before = await renders();
        // A phone's Enter is a new line: it sends with the button.
        if (compact) await page.getByRole("button", { name: "Send message", exact: true }).filter({ visible: true }).first().click();
        else await page.keyboard.press("Enter");
        const t0 = Date.now();
        await page.waitForFunction((t) => globalThis.__perfHasText(`On "${t}"`), text, { timeout: 30_000 });
        out.replyMs.push(Date.now() - t0);
        await untilQuiet(page, 1500);
        const after = await renders();
        out.replyRenders.push(diff(after, before, "ChatMessage"));
        out.replyConversationRenders.push(diff(after, before, "ChatConversation"));
      }
      writeFileSync(join(home, "fake-multica", "chat-control.json"), "{}");
    }
    out.heap = await gcHeap();
    await closeChat();
    return out;
  }

  // ---- search keys -------------------------------------------------------------------------------
  async function searchKeys() {
    const query = process.env.PERF_SEARCH_KEYS || (real ? "testbed perf" : "retry cache");
    const out = { keyMs: [], keyLongestMs: [], resultsMs: [], scrollFps: [] };
    for (let run = 0; run < RUNS; run++) {
      const input = await openSearch();
      await input.fill("");
      await untilQuiet(page, 500);
      await input.focus();
      const times = [];
      let longest = 0;
      const t0 = Date.now();
      for (const key of query.split("")) {
        const seen = await timed([{ name: "list", kind: "changed", pattern: `${CARD.source}|^No results` }], () => page.keyboard.press(key === " " ? "Space" : key), 10_000).catch(() => null);
        if (seen) {
          times.push(seen.list);
          longest = Math.max(longest, seen.longest);
        }
      }
      out.resultsMs.push(Date.now() - t0);
      out.keyMs.push(median(times));
      out.keyLongestMs.push(longest);
      if (run === 0) await fpsRuns(out, "scrollFps", 30);
    }
    return out;
  }

  // ---- working and agents ------------------------------------------------------------------------
  async function idleFor(seconds) {
    await page.evaluate(() => globalThis.__perfFrames(true));
    const before = await metrics(cdp);
    const c0 = (await counters(page)).commits;
    await page.waitForTimeout(seconds * 1000);
    const after = await metrics(cdp);
    const frames = await page.evaluate(() => globalThis.__perfFrames(false));
    return { scriptMsPerS: round(((after.ScriptDuration - before.ScriptDuration) * 1000) / seconds), layoutMsPerS: round(((after.LayoutDuration - before.LayoutDuration) * 1000) / seconds), recalcMsPerS: round(((after.RecalcStyleDuration - before.RecalcStyleDuration) * 1000) / seconds), framesPerS: round(frames.length / seconds), commitsPerS: round(((await counters(page)).commits - c0) / seconds) };
  }
  // Finishes one running run of the fake's: the stream announces it.
  const finishRun = (filter = () => true) => {
    let finished = null;
    writeState((data) => {
      const run = data.runs.find((item) => item.status === "running" && filter(item));
      if (!run) return;
      Object.assign(run, { status: "completed", completed_at: new Date().toISOString() });
      finished = run;
    });
    return finished;
  };
  async function working() {
    const workingRow = { name: "row", kind: "label", pattern: CARD.source };
    const out = { openMs: [], openLongestMs: [], rows: [], idleScriptMsPerS: [], idleLayoutMsPerS: [], idleFramesPerS: [], idleCommitsPerS: [], eventMs: [], eventLongestMs: [], eventRenders: [], agentsOpenMs: [], agentsOpenLongestMs: [], agentsIdleScriptMsPerS: [], agentsEventLongestMs: [], agentsEventRenders: [] };
    for (let run = 0; run < RUNS; run++) {
      await nav(/^Issues/);
      await waitCard(page);
      await untilQuiet(page, 300);
      // From the navigation already shown: the watch starts at the first tap or Back, and a phone gets
      // to the navigation by Back, which would time that and its wait too.
      await toHome();
      const seen = await timed([workingRow], () => navTo(page, /^Working/));
      out.openMs.push(seen.row);
      out.openLongestMs.push(seen.longest);
      out.rows.push(await page.getByRole("button", { name: CARD }).filter({ visible: true }).count());
    }
    await untilQuiet(page, 1000);
    await untilDrawn("WorkingView");
    const idle = await idleFor(10);
    out.idleScriptMsPerS.push(idle.scriptMsPerS);
    out.idleLayoutMsPerS.push(idle.layoutMsPerS);
    out.idleFramesPerS.push(idle.framesPerS);
    out.idleCommitsPerS.push(idle.commitsPerS);
    out.idleRecalcMsPerS = idle.recalcMsPerS;
    // One run finishing while the list is open: its row goes.
    if (!real) {
      for (let run = 0; run < Math.min(RUNS, 3); run++) {
        await untilQuiet(page, 800);
        const before = await renders();
        const longFrom = (await counters(page)).long;
        const finished = finishRun((item) => /^b2/.test(item.agent_id));
        if (!finished) break;
        const issue = JSON.parse(readFileSync(stateFile, "utf8")).issues.find((item) => item.id === finished.issue_id);
        const t0 = Date.now();
        await page.getByRole("button", { name: `${issue.identifier}: ${issue.title}`, exact: true }).waitFor({ state: "detached", timeout: 30_000 }).catch(() => {});
        out.eventMs.push(Date.now() - t0);
        await untilQuiet(page, 1000);
        const long = await longSince(page, longFrom);
        out.eventLongestMs.push(Math.round(Math.max(0, ...long.map((task) => task.ms))));
        const after = await renders();
        out.eventRenders.push(diff(after, before, "WorkingView"));
      }
    }
    // Agents.
    for (let run = 0; run < RUNS; run++) {
      await nav(/^Issues/);
      await waitCard(page);
      await untilQuiet(page, 300);
      await toHome();
      const seen = await timed([{ name: "agent", kind: "contains", text: "Worker 0" }], () => navTo(page, /^Agents/)).catch(() => ({ agent: null, longest: null }));
      out.agentsOpenMs.push(seen.agent);
      out.agentsOpenLongestMs.push(seen.longest);
    }
    await untilQuiet(page, 1000);
    await untilDrawn("AgentCard");
    out.agentsIdleScriptMsPerS.push((await idleFor(10)).scriptMsPerS);
    if (!real) {
      for (let run = 0; run < Math.min(RUNS, 3); run++) {
        await untilQuiet(page, 800);
        const before = await renders();
        const longFrom = (await counters(page)).long;
        if (!finishRun((item) => /^b2/.test(item.agent_id))) break;
        await page.waitForTimeout(1500);
        await untilQuiet(page, 1000);
        const long = await longSince(page, longFrom);
        out.agentsEventLongestMs.push(Math.round(Math.max(0, ...long.map((task) => task.ms))));
        out.agentsEventRenders.push(diff(await renders(), before, "AgentCard"));
      }
    }
    return out;
  }

  // ---- pull requests -----------------------------------------------------------------------------
  async function openPr(number) {
    await openThread(false);
    await untilQuiet(page, 300);
    const chip = page.getByRole("button", { name: `Open pull request lumen-demo/checkout-web number ${number}` }).filter({ visible: true }).first();
    await chip.scrollIntoViewIfNeeded();
    await chip.click();
    await page.getByLabel(/^Show Files/).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
    await untilQuiet(page, 500);
  }
  async function pr() {
    const out = { filesMs: [], filesLongestMs: [], scrollFps: [], scrollFpsDropped: [], toggleMs: [], toggleLongestMs: [], keyMs: [], keyLongestMs: [], longFilesMs: [], longScrollFps: [], domNodes: [] };
    if (real) return out;
    await openPr(103);
    for (let run = 0; run < RUNS; run++) {
      if (run > 0) {
        await page.getByLabel(/^Show Conversation/).filter({ visible: true }).first().click();
        await untilQuiet(page, 300);
      }
      const seen = await timed([{ name: "file", kind: "label", pattern: "^(Collapse|Expand) src/payments/module-" }], () => page.getByLabel(/^Show Files/).filter({ visible: true }).first().click());
      out.filesMs.push(seen.file);
      out.filesLongestMs.push(seen.longest);
    }
    out.domNodes.push(await page.evaluate(() => document.querySelectorAll("*").length));
    await fpsRuns(out, "scrollFps");
    // Collapse and expand the first file on screen.
    for (let run = 0; run < RUNS; run++) {
      const header = page.getByRole("button", { name: /^(Collapse|Expand) src\/payments\/module-/ }).filter({ visible: true }).first();
      const label = await header.getAttribute("aria-label");
      const path = label.replace(/^(Collapse|Expand) /, "");
      const next = label.startsWith("Collapse") ? `Expand ${path}` : `Collapse ${path}`;
      const seen = await timed([{ name: "toggled", kind: "label", pattern: `^${next.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$` }], () => header.click());
      out.toggleMs.push(seen.toggled);
      out.toggleLongestMs.push(seen.longest);
    }
    // A line comment: tap an added line, type.
    const line = page.getByRole("button", { name: /^(Added \d+|New line \d+) of src\/payments\/module-/ }).filter({ visible: true }).first();
    if (await line.isVisible().catch(() => false)) {
      await line.click();
      const box = by("Line comment");
      await box.waitFor({ timeout: 10_000 });
      for (let run = 0; run < RUNS; run++) {
        await box.click();
        const typed = await typeTimed("Cap this one too ");
        out.keyMs.push(median(typed.keys));
        out.keyLongestMs.push(typed.longest);
        await clearField();
      }
      await button("Cancel comment").click().catch(() => {});
    }
    // The 3,000-line file.
    if (compact) await page.goBack();
    else await page.getByRole("button", { name: /^Back/ }).filter({ visible: true }).first().click().catch(() => page.goBack());
    await untilQuiet(page, 500);
    await backFromTicket();
    await openPr(102);
    for (let run = 0; run < Math.min(RUNS, 3); run++) {
      if (run > 0) {
        await page.getByLabel(/^Show Conversation/).filter({ visible: true }).first().click();
        await untilQuiet(page, 300);
      }
      const seen = await timed([{ name: "file", kind: "label", pattern: "^(Collapse|Expand) src/checkout/test-cards.ts$" }], () => page.getByLabel(/^Show Files/).filter({ visible: true }).first().click());
      out.longFilesMs.push(seen.file);
    }
    const longFps = { fps: [] };
    await fpsRuns(longFps, "fps");
    out.longScrollFps = longFps.fps;
    if (compact) await page.goBack();
    else await page.getByRole("button", { name: /^Back/ }).filter({ visible: true }).first().click().catch(() => page.goBack());
    await untilQuiet(page, 500);
    await backFromTicket();
    return out;
  }

  // ---- New issue form, pickers, the filter menu ---------------------------------------------------
  async function create() {
    const out = { formMs: [], formLongestMs: [], assigneeMs: [], assigneeOptions: [], projectMs: [], projectLongestMs: [], labelsMs: [], labelsLongestMs: [], ticketAssigneeMs: [], ticketAssigneeLongestMs: [], filterMenuMs: [], filterMenuLongestMs: [] };
    for (let run = 0; run < RUNS; run++) {
      // The phone's New issue is on its navigation; wide layouts have it beside the board.
      if (compact) await toHome();
      else {
        await nav(/^Issues/);
        await waitCard(page);
      }
      await untilQuiet(page, 300);
      const form = await timed([{ name: "form", kind: "contains", text: "Write it myself" }], () => page.getByRole("button", { name: /^New issue/ }).filter({ visible: true }).first().click()).catch(() => ({ form: null, longest: null }));
      out.formMs.push(form.form);
      out.formLongestMs.push(form.longest);
      // Write it myself: assignee and project pickers.
      const manual = page.getByRole("radio", { name: /Write it myself/ }).filter({ visible: true }).first();
      if (await manual.isVisible().catch(() => false)) {
        await manual.click();
        await untilQuiet(page, 300);
      }
      const assignee = by("Choose assignee");
      if (await assignee.isVisible().catch(() => false)) {
        const seen = await timed([{ name: "option", kind: "label", pattern: "^(Worker \\d+|Unassigned|Builder)" }], () => assignee.click()).catch(() => ({ option: null }));
        out.assigneeMs.push(seen.option);
        out.assigneeOptions.push(await page.getByRole("button", { name: /^Worker \d+/ }).count());
        await page.keyboard.press("Escape");
        await untilQuiet(page, 300);
      }
      const project = by("Choose project");
      if (await project.isVisible().catch(() => false)) {
        const seen = await timed([{ name: "option", kind: "contains", text: "Atlas migration" }], () => project.click()).catch(() => ({ option: null, longest: null }));
        out.projectMs.push(seen.option);
        out.projectLongestMs.push(seen.longest);
        await page.keyboard.press("Escape");
        await untilQuiet(page, 300);
      }
      // Close the form.
      for (let i = 0; i < 3 && (await by("Title").isVisible().catch(() => false) || await by("What the ticket is about").isVisible().catch(() => false)); i++) {
        await page.keyboard.press("Escape");
        await page.waitForTimeout(200);
      }
      const cancel = page.getByRole("button", { name: /^(Cancel|Close)$/ }).filter({ visible: true }).first();
      if (await cancel.isVisible().catch(() => false)) await cancel.click();
      await untilQuiet(page, 300);
    }
    // Labels on a ticket (the long thread): the label editor with 150+ labels.
    await openThread(false);
    await untilQuiet(page, 500);
    if (compact) await button("Show properties").click().catch(() => {});
    for (let run = 0; run < RUNS; run++) {
      // The ticket's assignee picker: every member and agent.
      const people = page.getByRole("button", { name: "Change assignee" }).filter({ visible: true }).first();
      if (await people.isVisible().catch(() => false)) {
        const seen = await timed([{ name: "option", kind: "contains", text: "Worker 01" }], () => people.click()).catch(() => ({ option: null, longest: null }));
        out.ticketAssigneeMs.push(seen.option);
        out.ticketAssigneeLongestMs.push(seen.longest);
        await people.click().catch(() => {});
        await untilQuiet(page, 300);
      }
      const labels = page.getByRole("button", { name: /^Change labels?$/ }).filter({ visible: true }).first();
      if (!(await labels.isVisible().catch(() => false))) continue;
      const seen = await timed([{ name: "option", kind: "contains", text: "api-bug" }], () => labels.click()).catch(() => ({ option: null, longest: null }));
      out.labelsMs.push(seen.option);
      out.labelsLongestMs.push(seen.longest);
      await labels.click().catch(() => {});
      await page.keyboard.press("Escape");
      await untilQuiet(page, 300);
    }
    await backFromTicket();
    // The inbox's Filter menu.
    await nav(/^Inbox/);
    await page.getByRole("button", { name: INBOX_ROW }).first().waitFor({ timeout: 60_000 });
    await untilQuiet(page, 500);
    for (let run = 0; run < RUNS; run++) {
      const seen = await timed([{ name: "menu", kind: "selector", selector: '[aria-label="Search filters"]' }], () => page.getByRole("button", { name: /^Inbox filter: / }).filter({ visible: true }).first().click()).catch(() => ({ menu: null, longest: null }));
      out.filterMenuMs.push(seen.menu);
      out.filterMenuLongestMs.push(seen.longest);
      if (compact) await button("Done filtering").click();
      else {
        await by("Search filters").focus();
        await page.keyboard.press("Escape");
      }
      await by("Search filters").waitFor({ state: "hidden", timeout: 5_000 }).catch(() => {});
      await untilQuiet(page, 300);
    }
    return out;
  }

  // ---- bursts ------------------------------------------------------------------------------------
  async function burstOnce(change, checkLabel) {
    await untilQuiet(page, 1000);
    const before = await renders();
    const longFrom = (await counters(page)).long;
    wire.take();
    await page.evaluate(() => globalThis.__perfFrames(true));
    await page.evaluate((label) => {
      globalThis.__perfSeen = null;
      const look = () => {
        // The marker card's label changes with the burst: done when its old label is gone from the
        // screen (the card shows its new title, or has moved to a column whose cards aren't drawn yet).
        if (!document.querySelector(`[aria-label="${CSS.escape(label)}"]`)) globalThis.__perfSeen = Date.now();
        else requestAnimationFrame(look);
      };
      if (label) requestAnimationFrame(look);
    }, checkLabel);
    const t0 = Date.now();
    change();
    if (checkLabel) await page.waitForFunction(() => globalThis.__perfSeen !== null, null, { timeout: 30_000 }).catch(() => {});
    await page.waitForTimeout(3000);
    await untilQuiet(page, 1000);
    const frames = await page.evaluate(() => globalThis.__perfFrames(false));
    const gaps = frames.slice(1).map((t, i) => t - frames[i]);
    const long = await longSince(page, longFrom);
    const after = await renders();
    const w = wire.take();
    const seenAt = await page.evaluate(() => globalThis.__perfSeen);
    return {
      lastMs: seenAt ? seenAt - t0 : null,
      droppedFrames: gaps.filter((gap) => gap > 50).length,
      worstFrameMs: Math.round(Math.max(0, ...gaps)),
      burstLongestMs: Math.round(Math.max(0, ...long.map((task) => task.ms))),
      longTasks: long.length,
      cardRenders: diff(after, before, "Card"),
      workingRenders: diff(after, before, "WorkingView"),
      liveEvents: w["live event"]?.n ?? 0,
      wireKB: Math.round(Object.values(w).reduce((sum, entry) => sum + entry.bytes, 0) / 1024),
      rpcs: Object.fromEntries(Object.entries(w).map(([method, entry]) => [method, entry.n])),
    };
  }
  async function burst() {
    const out = { lastMs: [], droppedFrames: [], worstFrameMs: [], burstLongestMs: [], longTasks: [], cardRenders: [], liveEvents: [], wireKB: [], finishLongestMs: [], finishDroppedFrames: [], finishWorkingRenders: [], finishWireKB: [], resyncLongestMs: [], resyncWireKB: [], resyncServerMs: [] };
    if (real) return out;
    await nav(/^Issues/);
    await waitCard(page);
    if (compact) await page.getByRole("tab", { name: /^Todo, \d+$/ }).first().click();
    await untilQuiet(page, 1000);
    for (let run = 0; run < Math.min(RUNS, 3); run++) {
      // 50 tickets change status at once (a bulk move), Todo <-> In Review; the first one is on screen.
      const data = JSON.parse(readFileSync(stateFile, "utf8"));
      const from = run % 2 === 0 ? "todo" : "in_review";
      const to = run % 2 === 0 ? "in_review" : "todo";
      const shown = await page.getByRole("button", { name: CARD }).filter({ visible: true }).evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")));
      const picks = data.issues.filter((issue) => issue.status === from).sort((a, b) => (shown.includes(`${b.identifier}: ${b.title}`) ? 1 : 0) - (shown.includes(`${a.identifier}: ${a.title}`) ? 1 : 0)).slice(0, 50);
      const marker = picks[0];
      const changedTitle = `${marker.title.replace(/ \(burst \d+\)$/, "")} (burst ${run})`;
      const once = await burstOnce(() =>
        writeState((state) => {
          const now = new Date().toISOString();
          const ids = new Set(picks.map((issue) => issue.id));
          for (const issue of state.issues) if (ids.has(issue.id)) Object.assign(issue, { status: to, status_name: "", status_category: to, updated_at: now, revision: (Number(issue.revision) || 0) + 1, ...(issue.id === marker.id ? { title: changedTitle } : {}) });
        }),
        shown.includes(`${marker.identifier}: ${marker.title}`) ? `${marker.identifier}: ${marker.title}` : null,
      );
      for (const key of ["lastMs", "droppedFrames", "worstFrameMs", "burstLongestMs", "longTasks", "cardRenders", "liveEvents", "wireKB"]) out[key].push(once[key]);
      out.rpcs = once.rpcs;
    }
    // 50 agents finishing at once, with Working open.
    await nav(/^Working/);
    await page.getByRole("button", { name: CARD }).first().waitFor({ timeout: 30_000 });
    const once = await burstOnce(() =>
      writeState((state) => {
        const now = new Date().toISOString();
        let n = 0;
        for (const run of state.runs) if (run.status === "running" && n < 50) (Object.assign(run, { status: "completed", completed_at: now }), (n += 1));
      }),
      null,
    );
    out.finishLongestMs.push(once.burstLongestMs);
    out.finishDroppedFrames.push(once.droppedFrames);
    out.finishWorkingRenders.push(once.workingRenders);
    out.finishWireKB.push(once.wireKB);
    // A reconnect: the plugin resyncs from the snapshot.
    await nav(/^Issues/);
    await waitCard(page);
    const offset = ctx.logSize();
    const control = join(home, "fake-multica", "stream-control.json");
    const resync = await burstOnce(() => writeFileSync(control, JSON.stringify({ drop: true })), null);
    writeFileSync(control, "{}");
    out.resyncLongestMs.push(resync.burstLongestMs);
    out.resyncWireKB.push(resync.wireKB);
    const spans = ctx.serverSince(offset) ?? {};
    out.resyncServerMs.push(Math.round(Object.values(spans).reduce((sum, span) => sum + (span.ms ?? 0), 0)));
    out.resyncSpans = Object.fromEntries(Object.entries(spans).map(([name, span]) => [name, { n: span.n, ms: Math.round(span.ms ?? 0), outKB: Math.round((span.outBytes ?? 0) / 1024) }]));
    return out;
  }

  // ---- the board kept while hidden (#140) ---------------------------------------------------------
  async function hidden() {
    const out = { cardRenders: [], boardRendersOnReturn: [], returnMs: [] };
    if (real || compact) return out;
    await nav(/^Issues/);
    await waitCard(page);
    await untilQuiet(page, 500);
    for (let run = 0; run < Math.min(RUNS, 3); run++) {
      // Open a card's ticket: the board stays mounted underneath.
      const card = page.getByRole("button", { name: CARD }).filter({ visible: true }).first();
      await card.click();
      await by("Comment").waitFor({ timeout: 30_000 });
      await untilQuiet(page, 800);
      const before = await renders();
      // 20 tickets change while the board is hidden.
      writeState((state) => {
        const now = new Date().toISOString();
        state.issues.filter((issue) => issue.status === "backlog").slice(0, 20).forEach((issue, i) => Object.assign(issue, { priority: ["low", "medium", "high"][(i + run) % 3], updated_at: now, revision: (Number(issue.revision) || 0) + 1 }));
      });
      await page.waitForTimeout(3000);
      await untilQuiet(page, 800);
      const mid = await renders();
      out.cardRenders.push(diff(mid, before, "Card"));
      const seen = await timed([target.card], () => page.getByRole("button", { name: "Back to board" }).filter({ visible: true }).first().click());
      out.returnMs.push(seen.card);
      out.boardRendersOnReturn.push(diff(await renders(), mid, "Card"));
    }
    return out;
  }

  // ---- memory across screen visits ---------------------------------------------------------------
  async function memory() {
    const cycles = Number(process.env.PERF_MEMORY_CYCLES || 6);
    const samples = [];
    const visit = async () => {
      await nav(/^Issues/);
      await waitCard(page);
      const card = page.getByRole("button", { name: CARD }).filter({ visible: true }).first();
      await card.click();
      await by("Comment").waitFor({ timeout: 30_000 });
      await page.waitForTimeout(300);
      await backFromTicket();
      if (heavy()) {
        await openThread(false);
        await page.waitForTimeout(500);
        await backFromTicket();
      }
      for (const name of [/^Inbox/, /^Working/, /^Agents/, /^Pull requests/, "Open Search"]) {
        await nav(name).catch(() => {});
        await page.waitForTimeout(500);
      }
      await nav(/^Issues/);
      await waitCard(page);
      await openChatList().catch(() => {});
      await page.waitForTimeout(500);
      await closeChat().catch(() => {});
    };
    const t0 = Date.now();
    await visit();
    samples.push({ cycle: 0, ...(await gcHeap()) });
    for (let cycle = 1; cycle <= cycles; cycle++) {
      await visit();
      samples.push({ cycle, ...(await gcHeap()) });
    }
    const slope = (key) => {
      // Least squares over the cycles after the first (which warms caches).
      const points = samples.slice(1).filter((s) => typeof s[key] === "number");
      if (points.length < 2) return null;
      const mx = points.reduce((s, p) => s + p.cycle, 0) / points.length;
      const my = points.reduce((s, p) => s + p[key], 0) / points.length;
      const num = points.reduce((s, p) => s + (p.cycle - mx) * (p[key] - my), 0);
      const den = points.reduce((s, p) => s + (p.cycle - mx) ** 2, 0);
      return round(num / den);
    };
    const out = { cycles, minutes: round((Date.now() - t0) / 60_000), samples: Object.fromEntries(samples.map(({ cycle, ...rest }) => [cycle, rest])), heapGrowthMBPerCycle: slope("heapMB"), listenerGrowthPerCycle: slope("listeners"), nodeGrowthPerCycle: slope("nodes"), timerGrowthPerCycle: slope("intervals"), timeoutGrowthPerCycle: slope("timeouts") };
    // 200 live events with the board open.
    if (!real) {
      await nav(/^Issues/);
      await waitCard(page);
      const before = await gcHeap();
      for (let batch = 0; batch < 10; batch++) {
        writeState((state) => {
          const now = new Date().toISOString();
          state.issues.slice(30 + batch * 20, 50 + batch * 20).forEach((issue) => Object.assign(issue, { priority: ["low", "medium", "high", "urgent"][(batch + issue.number) % 4], updated_at: now, revision: (Number(issue.revision) || 0) + 1 }));
        });
        await page.waitForTimeout(1000);
      }
      await untilQuiet(page, 1000);
      const afterEvents = await gcHeap();
      out.heapAfter200EventsMB = round(afterEvents.heapMB - before.heapMB);
      out.listenersAfter200Events = afterEvents.listeners - before.listeners;
    }
    return out;
  }

  // ---- the plugin server's footprint -------------------------------------------------------------
  function processesOf() {
    // The daemon and every process started for this home (plugin workers, the fake API server).
    const pids = [];
    for (const name of readdirSync("/proc")) {
      if (!/^\d+$/.test(name)) continue;
      try {
        const cmd = readFileSync(`/proc/${name}/cmdline`, "utf8").replace(/\0/g, " ");
        if (cmd.includes(home) && !cmd.includes("perf.mjs") && !cmd.includes("chrom")) pids.push({ pid: Number(name), cmd: cmd.slice(0, 120) });
      } catch {}
    }
    return pids;
  }
  const statOf = (pid) => {
    try {
      const fields = readFileSync(`/proc/${pid}/stat`, "utf8").split(") ")[1].split(" ");
      const rss = Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${pid}/status`, "utf8"))?.[1] ?? 0);
      return { cpuTicks: Number(fields[11]) + Number(fields[12]), rssKB: rss };
    } catch {
      return null;
    }
  };
  async function server() {
    const procs = processesOf();
    const before = new Map(procs.map((p) => [p.pid, statOf(p.pid)]));
    const seconds = 30;
    await page.waitForTimeout(seconds * 1000);
    const hz = Number(execFileSync("getconf", ["CLK_TCK"], { encoding: "utf8" }).trim()) || 100;
    const rows = procs.map((p) => {
      const a = before.get(p.pid);
      const b = statOf(p.pid);
      return a && b ? { cmd: p.cmd, rssMB: round(b.rssKB / 1024), cpuPct: round((((b.cpuTicks - a.cpuTicks) / hz) / seconds) * 100) } : null;
    }).filter(Boolean);
    // RPCs over 50 ms and replies over 50 KB, from everything logged so far.
    const spans = ctx.serverSince(0) ?? {};
    const slow = Object.entries(spans).filter(([name, s]) => s.n && s.maxMs > 50).map(([name, s]) => ({ span: name, n: s.n, meanMs: Math.round(s.ms / s.n), maxMs: Math.round(s.maxMs), spawnsPerCall: round(s.spawns / s.n), httpPerCall: round(s.http / s.n), outKBPerCall: round(s.outBytes / s.n / 1024) }));
    const big = Object.entries(spans).filter(([, s]) => s.n && s.outBytes / s.n > 50 * 1024).map(([name, s]) => ({ span: name, n: s.n, outKBPerCall: round(s.outBytes / s.n / 1024) }));
    return { processes: Object.fromEntries(rows.map((r, i) => [`${i} ${r.cmd.replace(/\/tmp\/\S*/g, "…").slice(0, 60)}`, { rssMB: r.rssMB, cpuPct: r.cpuPct }])), rssMB: round(rows.reduce((sum, r) => sum + r.rssMB, 0)), idleCpuPct: round(rows.reduce((sum, r) => sum + r.cpuPct, 0)), slow: Object.fromEntries(slow.map(({ span, ...rest }) => [span, rest])), big: Object.fromEntries(big.map(({ span, ...rest }) => [span, rest])) };
  }

  // ---- two hosts ---------------------------------------------------------------------------------
  // PERF_SECOND_HOME names a second dev daemon (FAKE_MULTICA_FIXTURES=ops): it joins this browser as
  // "Build box" (the step changes the page's hosts, so it runs last). The merged inbox and Working
  // are timed to each host's first row, then again with Build box's reads slowed to 2 s
  // (readDelayMs in its fake's control files): Laptop's rows must not wait for it. Search across
  // hosts is `--only search --second-home`, and a host slow from a cold start `--only slow-host`.
  async function hosts() {
    const second = process.env.PERF_SECOND_HOME;
    if (!second || real) return { skipped: "PERF_SECOND_HOME not set" };
    const serverId = readFileSync(join(second, "server-id"), "utf8").trim();
    const port = readFileSync(join(second, "port"), "utf8").trim();
    await page.evaluate(({ serverId, port }) => {
      const registry = JSON.parse(localStorage.getItem("@paseo:daemon-registry") || "[]");
      if (registry.some((entry) => entry.serverId === serverId)) return;
      const now = new Date().toISOString();
      const connection = { id: `direct:127.0.0.1:${port}`, type: "directTcp", endpoint: `127.0.0.1:${port}` };
      registry.push({ serverId, label: "Build box", connections: [connection], preferredConnectionId: connection.id, createdAt: now, updatedAt: now });
      localStorage.setItem("@paseo:daemon-registry", JSON.stringify(registry));
    }, { serverId, port });
    await page.goto(ctx.url);
    await ctx.passOnboarding(page);
    const allow = page.getByTestId("plugin-execution-approval-allow");
    for (let deadline = Date.now() + 15_000; Date.now() < deadline; ) {
      if (await allow.first().isVisible().catch(() => false)) await allow.first().click({ timeout: 2000 }).catch(() => {});
      await page.waitForTimeout(400);
    }
    await reload();
    const controls = ["comment-control.json", "chat-control.json"].map((file) => join(second, "fake-multica", file));
    // Working rows start with their key; a merged inbox row carries its host's tag.
    const laptop = { name: "laptop", kind: "label", pattern: "^(LUM-\\d+|On (?!Build box$))" };
    const buildBox = { name: "buildBox", kind: "label", pattern: "^(OPS-\\d+|On Build box$)" };
    const failed = (what) => (error) => (console.error(`hosts: ${what}: ${String(error?.message ?? error).split("\n")[0]}`), null);
    const out = {};
    const add = (name, value) => (out[name] ??= []).push(value ?? null);
    const pass = async (tag) => {
      for (let run = 0; run < RUNS; run++) {
        for (const [screen, target] of [["inbox", /^Inbox/], ["working", /^Working/]]) {
          // A fresh page (the hosts' servers keep their copies, so a slow read only shows when theirs is stale).
          await reload();
          await untilQuiet(page, 500);
          // With Build box slowed only Laptop is watched: Build box's rows land below what is shown
          // (client/host-waves.ts), off a phone's screen.
          const seen = await timed(tag ? [laptop] : [laptop, buildBox], () => nav(target), 20_000).catch(failed(screen));
          add(`${tag}${tag ? screen[0].toUpperCase() + screen.slice(1) : screen}LaptopMs`, seen?.laptop);
          add(`${tag}${tag ? screen[0].toUpperCase() + screen.slice(1) : screen}BuildBoxMs`, seen?.buildBox);
          add(`${tag}${tag ? screen[0].toUpperCase() + screen.slice(1) : screen}LongestMs`, seen?.longest);
        }
      }
    };
    await pass("");
    try {
      for (const file of controls) writeFileSync(file, JSON.stringify({ readDelayMs: 2000 }));
      await pass("slow");
    } finally {
      for (const file of controls) rmSync(file, { force: true });
    }
    return out;
  }

  return { thread, chat, "search-keys": searchKeys, working, pr, create, burst, hidden, memory, server, hosts };
}
