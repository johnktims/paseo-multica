// Performance check (issue #128): opens the plugin in the dev daemon's web UI and measures what a
// user waits for and what the browser and the plugin server spend, then (with --budgets) fails when a
// budget is exceeded by more than its margin.
//
//   PASEO_DEV_PERF=1 FAKE_MULTICA_SCALE=500 scripts/dev-daemon.sh start
//   node scripts/perf.mjs [--size desktop|phone] [--budgets] [--json out.json] [--steps a,b,...]
//
// The phone size runs with 4x CPU throttling. Steps (all by default, in this order):
//   open    the board from a fresh page load: first card (first content), then quiet (no long task
//           for 500 ms: interactive); the same board again from the Inbox (cached paint)
//   views   My work and Working from the view menu, and back to All issues
//   ticket  board -> ticket (first paint: the title; loaded: the comment box), back to the board
//           (first card) and whether the board kept its scroll position
//   scroll  60 wheel steps down the fullest column (desktop: the board; phone: the fullest tab)
//   idle    30 s with the board open: scripting ms per second, frames drawn, React commits
//   tick    a ticket's title changed outside the plugin (the `multica` the plugin runs): how long
//           until the card shows it, long tasks meanwhile, React commits and card renders
//   inbox   the inbox: first row; scroll FPS down it
//   search  Search: a query typed, first result
//   quiet   (the fake only) every agent run finished, then 30 s more with the board open: the idle
//           cost when nothing is working (the budget's case)
// Each step also reports the plugin's server work during it (from PASEO_MULTICA_PERF, which
// PASEO_DEV_PERF=1 sets to <home>/perf.jsonl): RPC spans, `multica`/`gh` processes, HTTP requests
// and bytes; and the bytes of plugin RPC replies and live events on the WebSocket.
//
// Against a real Multica (PASEO_DEV_REAL_MULTICA=1) the tick step only retitles (and puts back) a
// ticket titled "[testbed] perf ..." on screen, or PERF_TICK_TICKET=<key>; search types PERF_SEARCH.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { chromium } from "playwright";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const { values } = parseArgs({ options: { url: { type: "string" }, size: { type: "string" }, json: { type: "string" }, steps: { type: "string" }, budgets: { type: "boolean" }, label: { type: "string" } } });
const home = process.env.PASEO_DEV_HOME || join(process.env.TMPDIR || tmpdir(), "paseo-multica-dev");
const url = values.url ?? `http://127.0.0.1:${readFileSync(join(home, "port"), "utf8").trim()}/`;
const size = values.size === "phone" ? "phone" : "desktop";
const compact = size === "phone";
const VIEWPORT = compact ? { width: 390, height: 844 } : { width: 1440, height: 900 };
const ALL_STEPS = ["open", "views", "ticket", "scroll", "idle", "tick", "inbox", "search", "quiet"];
const steps = values.steps ? values.steps.split(",") : ALL_STEPS;
const perfLog = join(home, "perf.jsonl");
const CARD = /^[A-Z]+-\d+: /;
const INBOX_ROW = /, (un)?read$/;
const real = process.env.PASEO_DEV_REAL_MULTICA === "1";
// What the search step types: a word many invented titles share (PERF_SEARCH to change it).
const SEARCH = process.env.PERF_SEARCH || (real ? "testbed" : "cache");

// Budgets at 500 tickets (issue #128) and the margin a run may exceed them by before it fails: the
// measurement is noisy, a regression is not.
const BUDGETS = {
  "open.firstContentMs": { max: 1000, margin: 1.5 },
  "open.cachedMs": { max: 150, margin: 2 },
  "ticket.firstPaintMs": { max: 150, margin: 2 },
  "ticket.backMs": { max: 150, margin: 2 },
  "ticket.scrollKept": { equal: true },
  "tick.longestTaskMs": { max: 50, margin: 2 },
  "scroll.fps": { min: compact ? 50 : 60, margin: compact ? 0.8 : 0.85 },
  "quiet.scriptMsPerS": { max: 5, margin: 2 },
  "watcher.callsPerTick": { max: 3, margin: 1 },
};

// ---- the page ---------------------------------------------------------------------------------

function inPage() {
  const sink = (globalThis.__MULTICA_PERF__ = { renders: {}, commits: 0 });
  // React calls a DevTools hook on every commit, production builds included: count them (the whole
  // page's, Paseo's own screens too).
  if (!globalThis.__REACT_DEVTOOLS_GLOBAL_HOOK__) {
    let next = 1;
    globalThis.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
      supportsFiber: true,
      isDisabled: false,
      renderers: new Map(),
      inject(renderer) {
        const id = next++;
        this.renderers.set(id, renderer);
        return id;
      },
      checkDCE() {},
      onScheduleFiberRoot() {},
      onCommitFiberRoot() {
        sink.commits += 1;
      },
      onCommitFiberUnmount() {},
      onPostCommitFiberRoot() {},
      setStrictMode() {},
      on() {},
      off() {},
      emit() {},
      sub() {
        return () => {};
      },
    };
  }
  globalThis.__perfLong = [];
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) globalThis.__perfLong.push({ start: entry.startTime, ms: entry.duration });
    }).observe({ type: "longtask", buffered: true });
  } catch {}
  // rAF frame recorder: __perfFrames(true) starts, __perfFrames(false) returns the intervals.
  let frames = null;
  globalThis.__perfFrames = (on) => {
    if (on) {
      frames = [];
      const tick = (t) => {
        if (!frames) return;
        frames.push(t);
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
      return null;
    }
    const out = frames ?? [];
    frames = null;
    return out;
  };
}

async function startPage(browser) {
  const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1, ...(existsSync(statePath()) ? { storageState: statePath() } : {}) });
  await context.addInitScript(inPage);
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send("Performance.enable");
  if (compact) await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  return { context, page, cdp };
}

function statePath() {
  return join(home, "perf-browser-state.json");
}

async function passOnboarding(page) {
  const sidebarItem = page.getByTestId("plugin-sidebar-multica-board");
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    const skip = page.getByText("Skip setup", { exact: true });
    const allow = page.getByTestId("plugin-execution-approval-allow");
    if (await skip.isVisible().catch(() => false)) await skip.click({ timeout: 2000 }).catch(() => {});
    else if (await allow.isVisible().catch(() => false)) await allow.click({ timeout: 2000 }).catch(() => {});
    else if (compact || (await sidebarItem.isVisible().catch(() => false))) {
      await page.waitForTimeout(300);
      if (!(await skip.isVisible().catch(() => false)) && !(await allow.isVisible().catch(() => false))) return;
    }
    await page.waitForTimeout(200);
  }
  throw new Error("Paseo web UI did not get past onboarding and plugin approval");
}

async function openMultica(page) {
  if (compact) {
    const menu = page.getByTestId("menu-button").filter({ visible: true }).first();
    if (await menu.isVisible().catch(() => false)) await menu.click();
  }
  await page.getByTestId("plugin-sidebar-multica-board").click();
}

const visibleCard = (page) => page.getByRole("button", { name: CARD }).filter({ visible: true }).first();

async function navTo(page, name) {
  if (compact) {
    const homeButton = page.getByRole("button", { name: "New issue", exact: true });
    for (let i = 0; i < 4 && !(await homeButton.isVisible().catch(() => false)); i++) {
      await page.goBack();
      await page.waitForTimeout(300);
    }
  }
  await page.getByRole("button", { name }).filter({ visible: true }).first().click();
}

async function metrics(cdp) {
  const { metrics: list } = await cdp.send("Performance.getMetrics");
  return Object.fromEntries(list.map(({ name, value }) => [name, value]));
}

async function counters(page) {
  return page.evaluate(() => ({ ...globalThis.__MULTICA_PERF__, renders: { ...globalThis.__MULTICA_PERF__.renders }, long: globalThis.__perfLong.length }));
}

async function longSince(page, from) {
  return page.evaluate((n) => globalThis.__perfLong.slice(n), from);
}

// Waits until no long task has started for `quietMs`; returns when the last one ended (ms since `since`, page clock).
async function untilQuiet(page, quietMs = 500, timeoutMs = 20_000) {
  const started = Date.now();
  for (;;) {
    const state = await page.evaluate(() => ({ now: performance.now(), last: globalThis.__perfLong.at(-1) }));
    const lastEnd = state.last ? state.last.start + state.last.ms : 0;
    if (state.now - lastEnd >= quietMs || Date.now() - started > timeoutMs) return lastEnd;
    await page.waitForTimeout(100);
  }
}

// ---- server and wire accounting --------------------------------------------------------------

function logSize() {
  return existsSync(perfLog) ? statSync(perfLog).size : 0;
}

function serverSince(offset) {
  if (!existsSync(perfLog)) return null;
  const text = readFileSync(perfLog, "utf8").slice(offset);
  const spans = {};
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    let record;
    try {
      record = JSON.parse(line);
    } catch {
      continue;
    }
    if (record.span === "live push") {
      const s = (spans["live push"] ??= { n: 0, outBytes: 0 });
      s.n += 1;
      s.outBytes += record.outBytes;
      continue;
    }
    if (record.span === "(none)") continue;
    const s = (spans[record.span] ??= { n: 0, ms: 0, maxMs: 0, spawns: 0, gh: 0, http: 0, inBytes: 0, outBytes: 0, calls: {}, perCall: [] });
    s.n += 1;
    s.perCall.push(record.spawns + record.http);
    s.ms += record.ms;
    s.maxMs = Math.max(s.maxMs, record.ms);
    s.spawns += record.spawns;
    s.gh += record.gh;
    s.http += record.http;
    s.inBytes += record.inBytes;
    s.outBytes += Math.max(0, record.outBytes);
    for (const [call, count] of Object.entries(record.calls ?? {})) s.calls[call] = (s.calls[call] ?? 0) + count;
  }
  return spans;
}

function wireRecorder(page) {
  const methods = new Map();
  let log = [];
  page.on("websocket", (socket) => {
    socket.on("framesent", ({ payload }) => {
      if (typeof payload !== "string" || !payload.includes("plugin.rpc")) return;
      try {
        const message = JSON.parse(payload).message;
        if (message?.pluginId === "multica" && message.requestId) methods.set(message.requestId, message.method);
      } catch {}
    });
    socket.on("framereceived", ({ payload }) => {
      if (typeof payload !== "string" || !payload.includes("plugin.rpc")) return;
      try {
        const message = JSON.parse(payload).message;
        const id = message?.payload?.requestId;
        const method = id && methods.get(id);
        if (method) log.push({ method, bytes: payload.length });
        else if (/subscription/.test(message?.type ?? "") || /event/.test(message?.type ?? "")) log.push({ method: "live event", bytes: payload.length });
      } catch {}
    });
  });
  return {
    take() {
      const out = {};
      for (const { method, bytes } of log) {
        const entry = (out[method] ??= { n: 0, bytes: 0 });
        entry.n += 1;
        entry.bytes += bytes;
      }
      log = [];
      return out;
    },
  };
}

// ---- steps -------------------------------------------------------------------------------------

const results = { size, url: values.label ?? null, at: new Date().toISOString() };

async function measure(name, page, cdp, wire, work) {
  const offset = logSize();
  const before = await metrics(cdp);
  const countsBefore = await counters(page);
  wire.take();
  const t0 = Date.now();
  const out = await work();
  const after = await metrics(cdp);
  const countsAfter = await counters(page);
  const long = await longSince(page, countsBefore.long);
  results[name] = {
    ...out,
    wallMs: Date.now() - t0,
    scriptMs: Math.round((after.ScriptDuration - before.ScriptDuration) * 1000),
    taskMs: Math.round((after.TaskDuration - before.TaskDuration) * 1000),
    longTasks: long.length,
    longestTaskMs: Math.round(Math.max(0, ...long.map((task) => task.ms))),
    commits: countsAfter.commits - countsBefore.commits,
    renders: Object.fromEntries(Object.entries(countsAfter.renders).map(([key, value]) => [key, value - (countsBefore.renders[key] ?? 0)]).filter(([, value]) => value > 0)),
    domNodes: await page.evaluate(() => document.querySelectorAll("*").length),
    heapMB: Math.round((after.JSHeapUsedSize / 1048576) * 10) / 10,
    wire: wire.take(),
    server: serverSince(offset),
  };
  console.log(`${name}: ${JSON.stringify({ ...results[name], server: undefined, wire: undefined })}`);
  return results[name];
}

async function waitCard(page, timeout = 60_000) {
  await visibleCard(page).waitFor({ timeout });
}

// The element that scrolls the cards vertically, found from a visible card (the board on a phone, the
// page or column on a wide layout), tagged with data-perf-scroller for the steps that scroll it.
async function tagScroller(page, cardName) {
  return page.evaluate((pattern) => {
    const re = new RegExp(pattern);
    const cards = [...document.querySelectorAll("[aria-label]")].filter((el) => re.test(el.getAttribute("aria-label")) && el.getBoundingClientRect().height > 0);
    // The column with the most cards: its scroller.
    const scrollers = new Map();
    for (const card of cards) {
      for (let el = card.parentElement; el; el = el.parentElement) {
        const style = getComputedStyle(el);
        if ((style.overflowY === "auto" || style.overflowY === "scroll") && el.scrollHeight > el.clientHeight + 4) {
          scrollers.set(el, (scrollers.get(el) ?? 0) + 1);
          break;
        }
      }
    }
    document.querySelectorAll("[data-perf-scroller]").forEach((el) => el.removeAttribute("data-perf-scroller"));
    const best = [...scrollers].sort((a, b) => b[1] - a[1])[0]?.[0];
    if (!best) return null;
    best.setAttribute("data-perf-scroller", "1");
    return { scrollHeight: best.scrollHeight, clientHeight: best.clientHeight, top: best.scrollTop };
  }, cardName.source);
}

async function scrollFps(page, steps = 60, delta = 120) {
  const box = await page.locator("[data-perf-scroller]").boundingBox();
  if (!box) return { fps: null };
  await page.mouse.move(box.x + Math.min(box.width / 2, 150), box.y + Math.min(box.height / 2, 300));
  await page.evaluate(() => globalThis.__perfFrames(true));
  const started = Date.now();
  for (let i = 0; i < steps; i++) {
    await page.mouse.wheel(0, delta);
    await page.waitForTimeout(16);
  }
  await page.waitForTimeout(200);
  const frames = await page.evaluate(() => globalThis.__perfFrames(false));
  const ms = frames.length > 1 ? frames.at(-1) - frames[0] : 0;
  const gaps = frames.slice(1).map((t, i) => t - frames[i]);
  return {
    fps: ms > 0 ? Math.round(((frames.length - 1) / ms) * 1000 * 10) / 10 : null,
    dropped: gaps.filter((gap) => gap > 25).length,
    worstFrameMs: Math.round(Math.max(0, ...gaps)),
    scrolledTo: await page.evaluate(() => document.querySelector("[data-perf-scroller]")?.scrollTop ?? null),
    scrollWallMs: Date.now() - started,
  };
}

function multicaBin() {
  if (real) return "multica";
  return join(repo, "scripts", "fake-multica", "multica");
}

function multicaEnv() {
  if (real) return process.env;
  return { ...process.env, FAKE_MULTICA_STATE: join(home, "fake-multica", "state.json"), FAKE_MULTICA_LOG: join(home, "fake-multica", "calls.log"), FAKE_MULTICA_WORKDIRS: join(home, "multica-runs") };
}

function retitle(key, title) {
  execFileSync(multicaBin(), ["issue", "update", key, "--no-start", `--title=${title}`, "--output", "json"], { env: multicaEnv(), stdio: "ignore" });
}

async function main() {
  const browser = await chromium.launch();
  try {
    const { context, page, cdp } = await startPage(browser);
    const wire = wireRecorder(page);
    await page.goto(url);
    await passOnboarding(page);
    await page.evaluate(() => {
      // Ticket shots open at the top: the "latest update" setting off on this browser.
      const key = "@paseo:plugin-device-settings:multica/navigation";
      const saved = JSON.parse(localStorage.getItem(key) || '{"version":1,"values":{}}');
      localStorage.setItem(key, JSON.stringify({ version: saved.version, values: { ...saved.values, openAtLatest: false } }));
    });
    await context.storageState({ path: statePath() });

    // Warm the host (the daemon may have just started), then measure a fresh page load.
    await openMultica(page);
    if (compact) await navTo(page, /^Issues/);
    await waitCard(page, 120_000);
    await page.waitForTimeout(1500);
    await page.goto(url);
    await passOnboarding(page);

    if (steps.includes("open")) {
      await measure("open", page, cdp, wire, async () => {
        const t0 = Date.now();
        const pageT0 = await page.evaluate(() => performance.now());
        await openMultica(page);
        if (compact) await navTo(page, /^Issues/);
        await waitCard(page);
        const firstContentMs = Date.now() - t0;
        const quietAt = await untilQuiet(page);
        const interactiveMs = Math.max(firstContentMs, Math.round(quietAt - pageT0));
        const cards = await page.getByRole("button", { name: CARD }).count();
        await page.waitForTimeout(500);
        // Cached: away to the Inbox and back to the board.
        await navTo(page, /^Inbox/);
        await page.waitForTimeout(1500);
        const t1 = Date.now();
        await navTo(page, /^Issues/);
        await waitCard(page);
        const cachedMs = Date.now() - t1;
        await untilQuiet(page);
        return { firstContentMs, interactiveMs, cachedMs, cardsInDom: cards };
      });
    }

    if (!steps.includes("open")) {
      await openMultica(page);
      if (compact) await navTo(page, /^Issues/);
      await waitCard(page);
    }

    if (steps.includes("views")) {
      await measure("views", page, cdp, wire, async () => {
        const out = {};
        for (const [name, label] of [["mine", "Show My work"], ["working", "Show Working"], ["all", "Show All issues"]]) {
          await page.getByRole("button", { name: /^View: / }).filter({ visible: true }).first().click();
          const t = Date.now();
          await page.getByRole("menuitem", { name: label }).filter({ visible: true }).first().click();
          await untilQuiet(page, 300);
          out[`${name}Ms`] = Date.now() - t;
        }
        return out;
      });
    }

    if (steps.includes("ticket")) {
      await measure("ticket", page, cdp, wire, async () => {
        await waitCard(page);
        // Scroll the fullest column a little, open a card further down it, come back.
        await tagScroller(page, CARD);
        const scrolledTo = await page.evaluate(() => {
          const el = document.querySelector("[data-perf-scroller]");
          if (!el) return null;
          el.scrollTop = 600;
          return el.scrollTop;
        });
        await page.waitForTimeout(500);
        const target = await page.evaluate((pattern) => {
          const re = new RegExp(pattern);
          const scroller = document.querySelector("[data-perf-scroller]");
          const box = scroller?.getBoundingClientRect();
          const card = [...(scroller ?? document).querySelectorAll("[aria-label]")].find((el) => {
            const r = el.getBoundingClientRect();
            return re.test(el.getAttribute("aria-label")) && r.height > 0 && (!box || (r.top >= box.top && r.bottom <= box.bottom));
          });
          return card?.getAttribute("aria-label") ?? null;
        }, CARD.source);
        if (!target) throw new Error("no card in view to open");
        const title = target.replace(CARD, "");
        const t0 = Date.now();
        await page.getByRole("button", { name: target, exact: true }).first().click();
        await page.getByText(title, { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
        const firstPaintMs = Date.now() - t0;
        await page.getByRole("textbox", { name: "Comment", exact: true }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
        const loadedMs = Date.now() - t0;
        await untilQuiet(page, 300);
        const t1 = Date.now();
        if (compact) await page.goBack();
        else await page.getByRole("button", { name: "Back to board" }).filter({ visible: true }).first().click();
        await waitCard(page);
        const backMs = Date.now() - t1;
        await page.waitForTimeout(300);
        const after = await page.evaluate(() => document.querySelector("[data-perf-scroller]")?.scrollTop ?? null);
        const kept = await tagScroller(page, CARD);
        return { firstPaintMs, loadedMs, backMs, scrolledTo, scrollAfterBack: after ?? kept?.top ?? null, scrollKept: scrolledTo !== null && (after ?? kept?.top) === scrolledTo };
      });
    }

    if (steps.includes("scroll")) {
      await measure("scroll", page, cdp, wire, async () => {
        if (compact) {
          // The fullest status tab.
          const tabs = await page.getByRole("tab").filter({ visible: true }).evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")));
          const fullest = tabs.map((label) => ({ label, n: Number(/(\d+)$/.exec(label ?? "")?.[1] ?? 0) })).sort((a, b) => b.n - a.n)[0];
          if (fullest) await page.getByRole("tab", { name: fullest.label, exact: true }).first().click();
          await untilQuiet(page, 300);
        }
        const info = await tagScroller(page, CARD);
        await page.evaluate(() => {
          const el = document.querySelector("[data-perf-scroller]");
          if (el) el.scrollTop = 0;
        });
        await page.waitForTimeout(300);
        return { ...(await scrollFps(page)), scrollHeight: info?.scrollHeight ?? null };
      });
    }

    async function idle(name) {
      await page.evaluate(() => {
        const el = document.querySelector("[data-perf-scroller]");
        if (el) el.scrollTop = 0;
      });
      await page.waitForTimeout(2000);
      await measure(name, page, cdp, wire, async () => {
        await page.evaluate(() => globalThis.__perfFrames(true));
        const before = await metrics(cdp);
        await page.waitForTimeout(30_000);
        const after = await metrics(cdp);
        const frames = await page.evaluate(() => globalThis.__perfFrames(false));
        const seconds = 30;
        return {
          scriptMsPerS: Math.round(((after.ScriptDuration - before.ScriptDuration) * 1000 * 10) / seconds) / 10,
          taskMsPerS: Math.round(((after.TaskDuration - before.TaskDuration) * 1000 * 10) / seconds) / 10,
          layoutMsPerS: Math.round(((after.LayoutDuration - before.LayoutDuration) * 1000 * 10) / seconds) / 10,
          framesPerS: Math.round((frames.length / seconds) * 10) / 10,
        };
      });
    }
    if (steps.includes("idle")) await idle("idle");

    if (steps.includes("tick")) {
      // A ticket on screen; on a real Multica only one titled "[testbed] perf" (or PERF_TICK_TICKET).
      const onScreen = real ? page.getByRole("button", { name: /^[A-Z]+-\d+: \[testbed\] perf / }) : page.getByRole("button", { name: CARD });
      const key = (real && process.env.PERF_TICK_TICKET) || (await onScreen.filter({ visible: true }).first().getAttribute("aria-label", { timeout: 5_000 }).catch(() => null))?.split(":")[0];
      if (!key) console.log("tick: skipped (no ticket the check may retitle on screen: set PERF_TICK_TICKET)");
      else {
        const label = await page.getByRole("button", { name: new RegExp(`^${key}: `) }).first().getAttribute("aria-label");
        const original = label.slice(key.length + 2);
        const changed = `${original} (perf ${Date.now() % 100000})`;
        await measure("tick", page, cdp, wire, async () => {
          const t0 = Date.now();
          retitle(key, changed);
          await page.getByRole("button", { name: `${key}: ${changed}`, exact: true }).first().waitFor({ state: "attached", timeout: 60_000 });
          const visibleMs = Date.now() - t0;
          await untilQuiet(page, 500);
          await page.waitForTimeout(1500);
          return { visibleMs };
        });
        retitle(key, original);
      }
    }

    if (steps.includes("inbox")) {
      await measure("inbox", page, cdp, wire, async () => {
        const t0 = Date.now();
        await navTo(page, /^Inbox/);
        const row = page.getByRole("button", { name: INBOX_ROW }).filter({ visible: true }).first();
        await row.waitFor({ timeout: 30_000 }).catch(() => {});
        const firstRowMs = Date.now() - t0;
        await untilQuiet(page, 300);
        const info = await tagScroller(page, INBOX_ROW);
        const scroll = info ? await scrollFps(page, 40) : { fps: null };
        return { firstRowMs, rows: await page.getByRole("button", { name: INBOX_ROW }).count(), scrollFps: scroll.fps, scrollDropped: scroll.dropped ?? null };
      });
    }

    if (steps.includes("search")) {
      await measure("search", page, cdp, wire, async () => {
        await navTo(page, "Open Search");
        const input = page.getByRole("textbox", { name: "Search Multica", exact: true }).filter({ visible: true }).first();
        await input.waitFor({ timeout: 30_000 });
        const t0 = Date.now();
        await input.pressSequentially(SEARCH, { delay: 60 });
        await page.getByRole("button", { name: CARD }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
        return { resultsMs: Date.now() - t0, typedMs: SEARCH.length * 60 };
      });
    }

    if (steps.includes("quiet") && !real) {
      const state = join(home, "fake-multica", "state.json");
      const data = JSON.parse(readFileSync(state, "utf8"));
      const now = new Date().toISOString();
      // The seeded chat reply in flight too (its Chat button animates while it lasts).
      for (const task of data.chatTasks ?? []) if (task.status === "queued" || task.status === "running") Object.assign(task, { starts_at: now, ends_at: now });
      for (const run of data.runs) if (["queued", "dispatched", "running", "waiting_local_directory"].includes(run.status)) Object.assign(run, { status: "completed", started_at: run.started_at ?? now, completed_at: now });
      writeFileSync(`${state}.perf.tmp`, JSON.stringify(data));
      execFileSync("mv", [`${state}.perf.tmp`, state]);
      await navTo(page, /^Issues/);
      await waitCard(page);
      // The watcher's next poll sees the runs end; the board drops its working marks.
      await page.waitForTimeout(15_000);
      await idle("quiet");
    }

    // The watcher's own cost, from every tick in the log so far.
    const all = serverSince(0);
    const tick = all?.["watcher tick"];
    // A tick's calls: the median tick (the budget), the mean (the chat list is read again once a
    // minute, or when a chat turn starts or ends) and the most any tick made.
    const sorted = tick ? [...tick.perCall].sort((a, b) => a - b) : [];
    if (tick) results.watcher = { ticks: tick.n, msPerTick: Math.round(tick.ms / tick.n), callsPerTick: sorted[Math.floor(sorted.length / 2)], meanCallsPerTick: Math.round(((tick.spawns + tick.http) / tick.n) * 10) / 10, maxCallsPerTick: sorted.at(-1), spawnsPerTick: Math.round((tick.spawns / tick.n) * 10) / 10, httpPerTick: Math.round((tick.http / tick.n) * 10) / 10, bytesPerTick: Math.round(tick.inBytes / tick.n) };
    console.log(`watcher: ${JSON.stringify(results.watcher ?? null)}`);
    await context.close();
  } finally {
    await browser.close();
  }

  if (values.json) writeFileSync(values.json, JSON.stringify(results, null, 2));

  if (values.budgets) {
    const failures = [];
    for (const [path, budget] of Object.entries(BUDGETS)) {
      const [step, field] = path.split(".");
      const value = results[step]?.[field];
      if (value === undefined || value === null) continue;
      if (budget.equal !== undefined && value !== budget.equal) failures.push(`${path} = ${value}, wanted ${budget.equal}`);
      if (budget.max !== undefined && value > budget.max * budget.margin) failures.push(`${path} = ${value}, budget ${budget.max} (fails above ${budget.max * budget.margin})`);
      if (budget.min !== undefined && value < budget.min * budget.margin) failures.push(`${path} = ${value}, budget ${budget.min} (fails below ${Math.round(budget.min * budget.margin * 10) / 10})`);
    }
    if (failures.length) {
      console.error(`Over budget:\n  ${failures.join("\n  ")}`);
      process.exit(1);
    }
    console.log("Within budget.");
  }
}

await main();
