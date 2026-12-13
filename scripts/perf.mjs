// Performance check (issues #128, #135): opens the plugin in the dev daemon's web UI and measures what
// a user waits for and what the browser and the plugin server spend, then (with --budgets) fails when
// the median of a timed metric is over its budget by more than its margin.
//
//   PASEO_DEV_PERF=1 FAKE_MULTICA_SCALE=500 scripts/dev-daemon.sh start
//   node scripts/perf.mjs [--size desktop|phone] [--budgets] [--runs n] [--wait-load minutes]
//                         [--json out.json] [--steps a,b,...] [--profile dir]
//
// The phone size runs with 4x CPU throttling. The timed metrics are taken --runs times (default 5)
// and reported as the median with the 25th and 75th percentiles; budgets apply to the median. The
// machine's load average is recorded with each step and a warning printed when the 1-minute load is
// over PERF_MAX_LOAD (default 8): numbers from a busy machine are not the plugin's. --wait-load n
// waits up to n minutes for the load to drop under it before each step.
//
// Times are measured in the page: from the tap (pointerdown, or the history change of a back) to the
// first frame that draws the thing waited for (a rAF loop checks after each DOM change), so they hold
// no test-driver overhead. Each step also reports the driver's own wall time for the same wait.
//
// Steps (all by default, in this order):
//   start   the board's address loaded afresh (app start): when Paseo started evaluating the plugin's
//           bundle (Paseo's own start-up, the floor no plugin can beat), how long that evaluation
//           took, the screen's first render, the board's data, the first card drawn; and the longest
//           task after it until the page is quiet
//   open    from Paseo's home: the Multica sidebar item to the first card (first content; a phone
//           goes through the navigation's Issues), the longest task after it, interactive (no long
//           task for 500 ms); then the board again from the Inbox (cachedMs)
//   views   My work and Working from the view menu, and back to All issues
//   ticket  board -> ticket (first paint: the title; loaded: the comment box), back to the board
//           (first card) and whether the board kept its scroll position; a different card each run
//   scroll  60 wheel steps down the fullest column (desktop: the board; phone: the fullest tab)
//   idle    30 s with the board open: scripting ms per second, frames drawn, React commits
//   tick    a ticket's title changed outside the plugin (the `multica` the plugin runs): how long
//           until the card shows it, long tasks meanwhile, React commits and card renders
//   inbox   the inbox: first row; scroll FPS down it
//   search  Search: a query typed, first result
//   quiet   (the fake only) every agent run finished, then 30 s more with the board open: the idle
//           cost when nothing is working (the budget's case)
//   inbox-filter  (follow-up to #138; not in the default set) the inbox's filters: Unread toggled,
//           a label picked from the menu (a status on a real Multica), each key typed in the menu's
//           search, and presets switched (a starter, another, All), each from the tap or key to the
//           frame that draws the changed list or options, with the longest task each caused; then a
//           notification read outside the plugin with Unread on (the row keeps its place) and off,
//           counting the inbox rows drawn again (budget: the changed row only)
//   live    (issue #134; not in the default set) changes made outside the plugin, and how long each
//           takes to show: a ticket created (its card), its status changed (the card moves), an
//           agent assigned (the card's Working badge), the run finishing (the badge goes), a comment
//           (on the open ticket), the agent's reply in the open inbox, a chat message and the
//           agent's reply in the open chat. Times run from the command (or, for what the agent
//           does, from the moment Multica announces it on its event stream, which this script
//           watches too). Against the fake it turns on scripted runs (stream-control.json's runMs).
//           Run it with node --experimental-strip-types (it reads the token through server/api.ts).
//           On a real Multica it creates "[testbed] live ..." items and uses PERF_AGENT (default
//           "[testbed] Echo"); remove them afterwards.
// Each step also reports the plugin's server work during it (from PASEO_MULTICA_PERF, which
// PASEO_DEV_PERF=1 sets to <home>/perf.jsonl): RPC spans, `multica`/`gh` processes, HTTP requests
// and bytes; and the bytes of plugin RPC replies and live events on the WebSocket.
//
// --profile dir writes a CPU profile of one more app start and one more ticket open there
// (start.cpuprofile, ticket.cpuprofile; open them in Chrome's DevTools) and prints where their time
// went: Paseo's code, the plugin's (by function), compiling, GC, idle.
//
// Against a real Multica (PASEO_DEV_REAL_MULTICA=1) the tick step only retitles (and puts back) a
// ticket titled "[testbed] perf ..." on screen, or PERF_TICK_TICKET=<key>; search types PERF_SEARCH.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { cpus, loadavg, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { chromium } from "playwright";
import { multicaBin, realWorkspaceId } from "./real-multica.mjs";
import { HEAVY_BUDGETS, heavyInPage, heavySteps, HEAVY_STEPS } from "./perf-heavy.mjs";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const { values } = parseArgs({
  options: {
    url: { type: "string" },
    size: { type: "string" },
    json: { type: "string" },
    steps: { type: "string" },
    budgets: { type: "boolean" },
    label: { type: "string" },
    runs: { type: "string" },
    "wait-load": { type: "string" },
    profile: { type: "string" },
  },
});
const home = process.env.PASEO_DEV_HOME || join(process.env.TMPDIR || tmpdir(), "paseo-multica-dev");
const url = values.url ?? `http://127.0.0.1:${readFileSync(join(home, "port"), "utf8").trim()}/`;
const size = values.size === "phone" ? "phone" : "desktop";
const compact = size === "phone";
const VIEWPORT = compact ? { width: 390, height: 844 } : { width: 1440, height: 900 };
const ALL_STEPS = ["start", "open", "views", "ticket", "scroll", "idle", "tick", "inbox", "search", "quiet"];
const LIVE_BUDGET_MS = 1000;
const RUNS = Math.max(1, Number(values.runs ?? 5));
const MAX_LOAD = Number(process.env.PERF_MAX_LOAD || 8);
const WAIT_LOAD_MS = Number(values["wait-load"] ?? 0) * 60_000;
const steps = values.steps ? values.steps.split(",") : ALL_STEPS;
const perfLog = join(home, "perf.jsonl");
const CARD = /^[A-Z]+-\d+: /;
const INBOX_ROW = /, (un)?read$/;
const real = process.env.PASEO_DEV_REAL_MULTICA === "1";
const workspaceId = real ? realWorkspaceId() : null;
const workspaceFile = join(home, "real-workspace");
if (workspaceId !== (existsSync(workspaceFile) ? readFileSync(workspaceFile, "utf8").trim() : null)) {
  throw new Error("Multica workspace mismatch. Use the same PASEO_DEV_REAL_MULTICA and PASEO_DEV_REAL_WORKSPACE as the dev daemon.");
}
// The live step imports server/api.ts below for the event stream and chat writes.
if (workspaceId) {
  delete process.env.PASEO_MULTICA_CONFIG;
  process.env.PASEO_MULTICA_WORKSPACE_ID = workspaceId;
} else {
  delete process.env.PASEO_MULTICA_WORKSPACE_ID;
}
// What the search step types: a word many invented titles share (PERF_SEARCH to change it).
const SEARCH = process.env.PERF_SEARCH || (real ? "testbed" : "cache");

// Budgets at 500 tickets (issue #135), per size, on the median of --runs runs, and the margin a median
// may exceed them by before the check fails: a quiet machine still varies, a regression does not.
// Times are ms from the tap to the frame that draws the result.
const BUDGETS = {
  desktop: {
    "open.firstContentMs": { max: 300, margin: 1.25 },
    "open.longestAfterMs": { max: 50, margin: 1.5 },
    "open.cachedMs": { max: 150, margin: 1.25 },
    "ticket.firstPaintMs": { max: 150, margin: 1.25 },
    "ticket.backMs": { max: 150, margin: 1.25 },
    "ticket.scrollKept": { equal: true },
    "tick.longestTaskMs": { max: 50, margin: 2 },
    "scroll.fps": { min: 55, margin: 0.95 },
    "quiet.scriptMsPerS": { max: 5, margin: 2 },
    "watcher.callsPerTick": { max: 3, margin: 1 },
    // Issue #134: an outside change on screen within a second (the fake's stream).
    "live.worstMs": { max: LIVE_BUDGET_MS, margin: 1.5 },
    // Follow-up to #138: a filter change from the tap or key to the list drawn, and a live update while
    // filtered redrawing the changed row only (the row draws twice: the change, then its settle).
    "inbox-filter.unreadMs": { max: 100, margin: 1.25 },
    "inbox-filter.labelMs": { max: 100, margin: 1.25 },
    "inbox-filter.searchKeyMs": { max: 100, margin: 1.25 },
    "inbox-filter.presetMs": { max: 100, margin: 1.25 },
    "inbox-filter.liveRowRenders": { max: 2, margin: 1 },
  },
  phone: {
    "open.firstContentMs": { max: 1000, margin: 1.25 },
    "open.longestAfterMs": { max: 50, margin: 1.5 },
    "open.cachedMs": { max: 300, margin: 1.25 },
    "ticket.firstPaintMs": { max: 300, margin: 1.25 },
    "ticket.backMs": { max: 250, margin: 1.25 },
    "ticket.scrollKept": { equal: true },
    "tick.longestTaskMs": { max: 50, margin: 2 },
    "scroll.fps": { min: 55, margin: 0.95 },
    "quiet.scriptMsPerS": { max: 5, margin: 2 },
    "watcher.callsPerTick": { max: 3, margin: 1 },
    // Issue #134: an outside change on screen within a second (the fake's stream).
    "live.worstMs": { max: LIVE_BUDGET_MS, margin: 1.5 },
    // Follow-up to #138: a filter change from the tap or key to the list drawn, and a live update while
    // filtered redrawing the changed row only (the row draws twice: the change, then its settle).
    "inbox-filter.unreadMs": { max: 250, margin: 1.25 },
    "inbox-filter.labelMs": { max: 250, margin: 1.25 },
    "inbox-filter.searchKeyMs": { max: 250, margin: 1.25 },
    "inbox-filter.presetMs": { max: 250, margin: 1.25 },
    "inbox-filter.liveRowRenders": { max: 2, margin: 1 },
  },
}[size];
Object.assign(BUDGETS, HEAVY_BUDGETS[size]);

// ---- statistics and the machine ---------------------------------------------------------------

function quantile(sorted, q) {
  if (sorted.length === 0) return null;
  const at = (sorted.length - 1) * q;
  const low = Math.floor(at);
  const high = Math.ceil(at);
  return Math.round((sorted[low] + (sorted[high] - sorted[low]) * (at - low)) * 10) / 10;
}

// An array of runs' values: the median, p25 and p75 (booleans: whether every run was true).
function summarize(samples) {
  const present = samples.filter((value) => value !== null && value !== undefined);
  if (present.length === 0) return { value: null, stats: { n: 0 } };
  if (typeof present[0] === "boolean") return { value: present.every(Boolean), stats: { n: present.length, values: present } };
  const sorted = [...present].sort((a, b) => a - b);
  const median = quantile(sorted, 0.5);
  return { value: median, stats: { n: sorted.length, p25: quantile(sorted, 0.25), median, p75: quantile(sorted, 0.75), values: present } };
}

const loadOf = () => loadavg().map((value) => Math.round(value * 100) / 100);

// Waits (up to --wait-load minutes in all) for the 1-minute load to drop under MAX_LOAD.
let loadWaited = 0;
async function settle(step) {
  let load = loadOf();
  while (load[0] > MAX_LOAD && loadWaited < WAIT_LOAD_MS) {
    console.log(`${step}: load ${load[0]} over ${MAX_LOAD}, waiting (${Math.round(loadWaited / 1000)} s so far)`);
    await new Promise((resolve) => setTimeout(resolve, 15_000));
    loadWaited += 15_000;
    load = loadOf();
  }
  if (load[0] > MAX_LOAD) console.warn(`WARNING ${step}: load average ${load.join(" ")} on ${cpus().length} CPUs is over ${MAX_LOAD}; these numbers are not the plugin's alone`);
  return load;
}

// ---- the page ---------------------------------------------------------------------------------

function inPage() {
  const sink = (globalThis.__MULTICA_PERF__ = { renders: {}, marks: {}, commits: 0 });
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
  // Issue #134: what appears and goes while __liveOn is set, with the time (epoch ms): every added or
  // removed element with an aria-label (and the labelled control around it) and every text that
  // appears, so the live step can tell when a change reached the screen.
  globalThis.__liveLog = [];
  globalThis.__liveOn = false;
  const labelled = (node) => node?.closest?.("[role=button][aria-label], [role=tab][aria-label]")?.getAttribute("aria-label") ?? null;
  const note = (kind, el, context) => {
    const at = Date.now();
    const push = (node, ctx) => globalThis.__liveLog.push({ at, kind, label: node.getAttribute("aria-label"), ctx });
    if (el.nodeType === 3) {
      if (kind === "add" && el.textContent.trim()) globalThis.__liveLog.push({ at, kind: "text", text: el.textContent.slice(0, 400) });
      return;
    }
    if (el.nodeType !== 1) return;
    if (kind === "add" && el.textContent.trim()) globalThis.__liveLog.push({ at, kind: "text", text: el.textContent.slice(0, 400) });
    if (el.hasAttribute("aria-label")) push(el, context ?? labelled(el.parentElement));
    for (const child of el.querySelectorAll("[aria-label]")) push(child, context ?? labelled(child.parentElement));
  };
  const observe = () =>
    new MutationObserver((mutations) => {
      if (!globalThis.__liveOn) return;
      for (const mutation of mutations) {
        if (mutation.type === "characterData") note("add", mutation.target);
        else if (mutation.type === "attributes") {
          if (mutation.target.getAttribute("aria-label")) globalThis.__liveLog.push({ at: Date.now(), kind: "add", label: mutation.target.getAttribute("aria-label"), ctx: labelled(mutation.target.parentElement) });
        } else {
          for (const node of mutation.addedNodes) note("add", node);
          const ctx = labelled(mutation.target);
          for (const node of mutation.removedNodes) note("remove", node, ctx);
        }
      }
    }).observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["aria-label"] });
  if (document.documentElement) observe();
  else document.addEventListener("DOMContentLoaded", observe, { once: true });
  globalThis.__perfLong = [];
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) globalThis.__perfLong.push({ start: entry.startTime, ms: entry.duration });
    }).observe({ type: "longtask", buffered: true });
  } catch {}
  // What a user waits for, timed in the page: __perfArm(targets) starts a watch; the next pointerdown
  // or history change (or navigation start, for one armed before a load) is its start, and each
  // target's time is when the first frame that has it in the DOM, on screen and not covered (by
  // elementFromPoint) has been drawn: the check runs in that frame's rAF (only after the DOM changed),
  // and the time is taken by a message posted from there, which runs after the frame's layout and paint.
  const onScreen = (el) => {
    const r = el.getBoundingClientRect();
    if (!(r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth)) return false;
    const x = Math.min(Math.max(r.left + Math.min(r.width / 2, 40), 0), innerWidth - 1);
    const y = Math.min(Math.max(r.top + Math.min(r.height / 2, 10), 0), innerHeight - 1);
    const hit = document.elementFromPoint(x, y);
    return Boolean(hit && (el === hit || el.contains(hit)));
  };
  const inside = (el, pattern) => {
    const re = new RegExp(pattern);
    for (let at = el.parentElement; at; at = at.parentElement) if (re.test(at.getAttribute("aria-label") ?? "")) return true;
    return false;
  };
  // The labels matching `pattern` that are drawn (in the layout, any part in the viewport), in order:
  // a "changed" target is seen once this differs from what it was when the watch was armed (the list
  // under the inbox filter's menu or sheet counts, though the menu covers it).
  const changedSignature = (pattern) => {
    const re = new RegExp(pattern);
    const out = [];
    for (const el of document.querySelectorAll("[aria-label]")) {
      const label = el.getAttribute("aria-label");
      if (!re.test(label)) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight) out.push(label);
    }
    return out.join("\n");
  };
  const found = (target) => {
    if (target.kind === "label") {
      const re = new RegExp(target.pattern);
      for (const el of document.querySelectorAll("[aria-label]")) if (re.test(el.getAttribute("aria-label")) && onScreen(el)) return true;
    } else if (target.kind === "changed") {
      return changedSignature(target.pattern) !== target.before;
    } else if (target.kind === "contains") {
      // A text node holding the words, its element on screen (Markdown draws plain DOM text).
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) if (node.textContent.includes(target.text) && node.parentElement && onScreen(node.parentElement)) return true;
    } else if (target.kind === "text") {
      for (const el of document.querySelectorAll('[dir="auto"]')) if (el.textContent === target.text && !(target.notInside && inside(el, target.notInside)) && onScreen(el)) return true;
    } else {
      for (const el of document.querySelectorAll(target.selector)) if (onScreen(el)) return true;
    }
    return false;
  };
  let dirty = true;
  const watchDom = () => new MutationObserver(() => (dirty = true)).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  watchDom();
  const afterPaint = (callback) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => callback(performance.now());
    channel.port2.postMessage(null);
  };
  globalThis.__perfArm = (targets, start = null) => {
    for (const target of targets) if (target.kind === "changed") target.before = changedSignature(target.pattern);
    const watch = { start, seen: {}, targets };
    globalThis.__perfWatch = watch;
    dirty = true;
    const loop = () => {
      if (globalThis.__perfWatch !== watch) return;
      if (dirty && watch.start !== null) {
        dirty = false;
        for (const target of targets) {
          if (watch.seen[target.name] !== undefined || watch.pending?.[target.name] || !found(target)) continue;
          (watch.pending ??= {})[target.name] = true;
          afterPaint((at) => (watch.seen[target.name] = at));
        }
      }
      if (targets.some((target) => !watch.pending?.[target.name])) requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  };
  const begin = (event) => {
    const watch = globalThis.__perfWatch;
    if (watch && watch.start === null) {
      watch.start = event.timeStamp;
      dirty = true;
    }
  };
  addEventListener("pointerdown", begin, true);
  addEventListener("popstate", begin, true);
  // A key typed into a field (the inbox filter menu's search) starts a watch too.
  addEventListener("keydown", begin, true);
  try {
    const armed = sessionStorage.getItem("__perfArmOnLoad");
    if (armed) {
      sessionStorage.removeItem("__perfArmOnLoad");
      globalThis.__perfArm(JSON.parse(armed), 0);
    }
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
  await context.addInitScript(heavyInPage);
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
    else if (compact ? (await page.getByTestId("menu-button").filter({ visible: true }).first().isVisible().catch(() => false)) && !(await page.getByLabel("Bottom sheet backdrop").first().isVisible().catch(() => false)) : await sidebarItem.isVisible().catch(() => false)) {
      // A phone shows the approval as a sheet a moment after the app: settled when none came.
      await page.waitForTimeout(compact ? 1000 : 300);
      if (!(await skip.isVisible().catch(() => false)) && !(await allow.isVisible().catch(() => false))) return;
    }
    await page.waitForTimeout(200);
  }
  await page.screenshot({ path: join(home, "perf-onboarding.png") }).catch(() => {});
  throw new Error(`Paseo web UI did not get past onboarding and plugin approval (see ${join(home, "perf-onboarding.png")})`);
}

async function openMultica(page, click = true) {
  if (compact) {
    // Paseo's drawer (its menu button shows once the app has started).
    const menu = page.getByTestId("menu-button").filter({ visible: true }).first();
    await menu.waitFor({ timeout: 90_000 });
    await menu.click();
  }
  if (click) await page.getByTestId("plugin-sidebar-multica-board").click();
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
  await page
    .getByRole("button", { name })
    .filter({ visible: true })
    .first()
    .click()
    .catch(async (error) => {
      await page.screenshot({ path: join(home, "perf-nav.png") }).catch(() => {});
      throw error;
    });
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

const results = { size, url: values.label ?? null, at: new Date().toISOString(), runs: RUNS, cpus: cpus().length, maxLoad: MAX_LOAD, load: { start: loadOf() } };

// Runs `work` once; a field it returns as an array (one value per run) becomes the median, with its
// p25/p75 under `stats`.
async function measure(name, page, cdp, wire, work) {
  const loadBefore = await settle(name);
  const offset = logSize();
  const before = await metrics(cdp);
  const countsBefore = await counters(page);
  wire.take();
  const t0 = Date.now();
  const out = await work();
  const after = await metrics(cdp);
  const countsAfter = await counters(page);
  const long = await longSince(page, countsBefore.long);
  const stats = {};
  for (const [key, value] of Object.entries(out)) {
    if (!Array.isArray(value)) continue;
    const summary = summarize(value);
    out[key] = summary.value;
    stats[key] = summary.stats;
  }
  const loadAfter = loadOf();
  results[name] = {
    ...out,
    stats,
    load: { before: loadBefore, after: loadAfter, busy: Math.max(loadBefore[0], loadAfter[0]) > MAX_LOAD },
    wallMs: Date.now() - t0,
    scriptMs: Math.round((after.ScriptDuration - before.ScriptDuration) * 1000),
    taskMs: Math.round((after.TaskDuration - before.TaskDuration) * 1000),
    longTasks: long.length,
    longestTaskMs: Math.round(Math.max(0, ...long.map((task) => task.ms))),
    // Not across a page load (the counters start again).
    commits: countsAfter.commits >= countsBefore.commits ? countsAfter.commits - countsBefore.commits : null,
    renders: Object.fromEntries(Object.entries(countsAfter.renders).map(([key, value]) => [key, value - (countsBefore.renders[key] ?? 0)]).filter(([, value]) => value > 0)),
    domNodes: await page.evaluate(() => document.querySelectorAll("*").length),
    heapMB: Math.round((after.JSHeapUsedSize / 1048576) * 10) / 10,
    wire: wire.take(),
    server: serverSince(offset),
  };
  const shown = { ...results[name], server: undefined, wire: undefined, stats: undefined };
  console.log(`${name}: ${JSON.stringify(shown)}`);
  for (const [key, value] of Object.entries(stats)) if (value.p25 !== undefined) console.log(`  ${name}.${key}: median ${value.median} (p25 ${value.p25}, p75 ${value.p75}, n ${value.n})`);
  return results[name];
}

// ---- timing in the page ---------------------------------------------------------------------

const target = {
  card: { name: "card", kind: "label", pattern: CARD.source },
  inboxRow: { name: "row", kind: "label", pattern: INBOX_ROW.source },
  // The phone's navigation (its New issue button).
  nav: { name: "nav", kind: "label", pattern: "^New issue$" },
  // Text drawn outside any card or inbox row (the ticket's title, not the card it was opened from).
  text: (text, name = "text") => ({ name, kind: "text", text, notInside: `${CARD.source}|${INBOX_ROW.source}` }),
  comment: { name: "comment", kind: "selector", selector: '[aria-label="Comment"]' },
};

async function arm(page, targets) {
  await page.evaluate((list) => globalThis.__perfArm(list), targets);
}

// Waits for an armed watch to see every target; returns { name: ms from its start }.
async function watched(page, timeout = 60_000) {
  const handle = await page.waitForFunction(
    () => {
      const watch = globalThis.__perfWatch;
      return watch && watch.start !== null && watch.targets.every((item) => watch.seen[item.name] !== undefined) ? { start: watch.start, seen: watch.seen } : null;
    },
    null,
    { timeout, polling: 50 },
  );
  const watch = await handle.jsonValue();
  return Object.fromEntries(Object.entries(watch.seen).map(([name, at]) => [name, Math.round(at - watch.start)]));
}

// The longest task that started after `from` (page clock), waiting until the page is quiet.
async function longestAfter(page, from) {
  await untilQuiet(page);
  const tasks = await page.evaluate((after) => globalThis.__perfLong.filter((task) => task.start >= after), from);
  return Math.round(Math.max(0, ...tasks.map((task) => task.ms)));
}

const pageNow = (page) => page.evaluate(() => performance.now());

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

function multicaEnv() {
  if (real) return process.env;
  return { ...process.env, FAKE_MULTICA_STATE: join(home, "fake-multica", "state.json"), FAKE_MULTICA_LOG: join(home, "fake-multica", "calls.log"), FAKE_MULTICA_WORKDIRS: join(home, "multica-runs") };
}

function retitle(key, title) {
  cli(["issue", "update", key, "--no-start", `--title=${title}`, "--output", "json"]);
}

// ---- live (issue #134) --------------------------------------------------------------------------

function cli(args) {
  const bin = real ? multicaBin : join(repo, "scripts", "fake-multica", "multica");
  const flags = workspaceId ? ["--workspace-id", workspaceId] : [];
  return execFileSync(bin, [...flags, ...args], { env: multicaEnv(), encoding: "utf8" });
}

function cliJson(args) {
  return JSON.parse(cli([...args, "--output", "json"]));
}

// Multica's own event stream, watched by this script: when each change was announced (the reference
// for what an agent does). Reads the connection's server and token through the plugin's server/api.ts.
async function serverEvents() {
  if (!real) process.env.PASEO_MULTICA_CONFIG ??= join(home, "fake-multica", "config.json");
  let credentials;
  try {
    credentials = await (await import("../server/api.ts")).streamCredentials();
  } catch (error) {
    console.log(`live: no event stream reference (${error.message}); run with node --experimental-strip-types`);
    return null;
  }
  const { streamUrl } = await import("../server/watch/stream-events.ts");
  const frames = [];
  const socket = new WebSocket(streamUrl(credentials.serverUrl, credentials.workspaceId));
  await new Promise((resolve, reject) => {
    socket.onopen = () => socket.send(JSON.stringify({ type: "auth", payload: { token: credentials.token } }));
    socket.onmessage = (event) => {
      const frame = JSON.parse(String(event.data));
      if (frame.type === "auth_ack") return resolve();
      frames.push({ at: Date.now(), ...frame });
    };
    socket.onerror = () => reject(new Error("the reference stream failed"));
    setTimeout(() => reject(new Error("the reference stream didn't answer")), 10_000);
  });
  return {
    async until(match, since, timeout = 120_000) {
      const end = Date.now() + timeout;
      for (;;) {
        const hit = frames.find((frame) => frame.at >= since && match(frame));
        if (hit) return hit.at;
        if (Date.now() > end) throw new Error("timed out waiting for Multica's event");
        await new Promise((done) => setTimeout(done, 20));
      }
    },
    close: () => socket.close(),
  };
}

// The first entry of the page's log at or after `since` that `match` accepts: its time.
async function seen(page, since, match, what, timeout = 60_000) {
  const end = Date.now() + timeout;
  for (;;) {
    const hit = await page.evaluate(({ since, match }) => {
      const test = (entry) =>
        (match.kind ? entry.kind === match.kind : true) &&
        (match.label ? entry.label !== undefined && entry.label !== null && new RegExp(match.label).test(entry.label) : true) &&
        (match.ctx ? entry.ctx !== undefined && entry.ctx !== null && new RegExp(match.ctx).test(entry.ctx) : true) &&
        (match.text ? typeof entry.text === "string" && entry.text.includes(match.text) : true);
      return globalThis.__liveLog.find((entry) => entry.at >= since && test(entry))?.at ?? null;
    }, { since, match });
    if (hit !== null) return hit;
    if (Date.now() > end) throw new Error(`live: timed out waiting for ${what}`);
    await page.waitForTimeout(25);
  }
}

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

async function liveStep(page, cdp, wire) {
  const stamp = String(Date.now() % 1_000_000);
  const prefix = real ? "[testbed] live" : "Live check";
  const agentName = process.env.PERF_AGENT || (real ? "[testbed] Echo" : "Builder");
  const agent = cliJson(["agent", "list"]).find((item) => item.name === agentName);
  if (!agent) throw new Error(`live: no agent named ${agentName}`);
  const controlFile = join(home, "fake-multica", "stream-control.json");
  if (!real) writeFileSync(controlFile, JSON.stringify({ runMs: 2500 }));
  const events = await serverEvents();
  const out = {};
  const took = (name, ms) => {
    out[name] = Math.round(ms);
    console.log(`live ${name}: ${Math.round(ms)} ms`);
  };
  await page.evaluate(() => {
    globalThis.__liveLog.length = 0;
    globalThis.__liveOn = true;
  });
  try {
    await measure("live", page, cdp, wire, async () => {
      // Board, All issues; on a phone the Todo tab.
      await navTo(page, /^Issues/);
      await waitCard(page);
      if (compact) await page.getByRole("tab", { name: /^Todo, \d+$/ }).first().click();
      await page.waitForTimeout(3_000);

      const title = `${prefix} ${stamp}`;
      let t0 = Date.now();
      const created = cliJson(["issue", "create", "--title", title, "--status", "todo"]);
      const key = created.identifier;
      const card = `^${escape(`${key}: ${title}`)}$`;
      took("created", (await seen(page, t0, { kind: "add", label: card }, "the new card")) - t0);
      await page.waitForTimeout(1_500);

      t0 = Date.now();
      cli(["issue", "status", key, "in_progress", "--output", "json"]);
      took("status", (await seen(page, t0, { kind: compact ? "remove" : "add", label: card }, "the card moving")) - t0);
      if (compact) await page.getByRole("tab", { name: /^In Progress, \d+$/ }).first().click();
      await page.waitForTimeout(1_500);

      t0 = Date.now();
      cli(["issue", "assign", key, "--to-id", agent.id, "--output", "json"]);
      const badge = `^${escape(agentName)} (working|queued)$`;
      took("assignedBadge", (await seen(page, t0, { kind: "add", label: badge, ctx: card }, "the Working badge")) - t0);
      const working = await seen(page, t0, { kind: "add", label: `^${escape(agentName)} working$`, ctx: card }, "the badge saying working");
      if (events) {
        const running = await events.until((frame) => frame.type === "task:running" && frame.payload?.issue_id === created.id, t0);
        took("working", working - running);
        const finished = await events.until((frame) => ["task:completed", "task:failed"].includes(frame.type) && frame.payload?.issue_id === created.id, t0, 180_000);
        took("runFinished", (await seen(page, finished, { kind: "remove", label: `^${escape(agentName)} working$`, ctx: card }, "the badge going")) - finished);
      }
      await page.waitForTimeout(2_000);

      // The ticket page: a comment from elsewhere.
      await page.getByRole("button", { name: `${key}: ${title}`, exact: true }).first().click();
      await page.getByRole("textbox", { name: "Comment", exact: true }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
      await page.waitForTimeout(2_000);
      const note = `Live comment ${stamp}`;
      t0 = Date.now();
      cli(["issue", "comment", "add", key, "--content", note, "--output", "json"]);
      took("comment", (await seen(page, t0, { kind: "text", text: note }, "the comment")) - t0);
      // That comment starts the agent again; its reply (and inbox item) come next.
      if (events) {
        if (compact) await page.goBack();
        await navTo(page, /^Inbox/);
        await page.waitForTimeout(500);
        let item = null;
        const posted = await events.until((frame) => frame.type === "inbox:new" && frame.payload?.item?.issue_id === created.id && (item = frame.payload.item), t0, 180_000);
        // The ticket's row, new or changed in place: what the agent said shows.
        const said = String(item?.body ?? item?.summary ?? "").trim().split("\n")[0].slice(0, 30);
        took("inbox", (await seen(page, posted, said ? { kind: "text", text: said } : { kind: "add", label: `^${escape(title)}, unread$` }, "the inbox row")) - posted);
      }
      await page.waitForTimeout(1_500);

      // Chat: a message from elsewhere and the agent's reply, in the open chat.
      if (events) {
        const chat = (await import("../server/api.ts")).multicaApi;
        const session = await chat("POST", "/api/chat/sessions", { agent_id: agent.id, title: `${prefix} chat ${stamp}` });
        out.chatId = session.id;
        if (compact) await navTo(page, /^Chat, \d+ unread$/);
        else await page.getByRole("button", { name: /^Chat, \d+ unread$/ }).first().click();
        const row = page.getByRole("button", { name: new RegExp(`^Chat ${escape(`${prefix} chat ${stamp}`)} with `) }).first();
        await row.waitFor({ timeout: 60_000 });
        await row.click();
        await page.getByRole("textbox", { name: "Message", exact: true }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
        await page.waitForTimeout(2_000);
        const text = `Live chat ${stamp}: reply in one short sentence`;
        t0 = Date.now();
        await chat("POST", `/api/chat/sessions/${session.id}/messages`, { content: text, submission_id: crypto.randomUUID() });
        took("chatMessage", (await seen(page, t0, { kind: "text", text }, "the chat message")) - t0);
        const done = await events.until((frame) => frame.type === "chat:done" && frame.payload?.chat_session_id === session.id, t0, 180_000);
        const reply = (await chat("GET", `/api/chat/sessions/${session.id}/messages`)).filter((message) => message.role === "assistant").at(-1);
        took("chatReply", (await seen(page, done, { kind: "text", text: String(reply?.content ?? "").slice(0, 40) }, "the chat reply")) - done);
      }
      out.ticket = key;
      out.worstMs = Math.max(...Object.entries(out).filter(([name, value]) => typeof value === "number" && name !== "worstMs").map(([, value]) => value));
      return out;
    });
  } finally {
    events?.close();
    if (!real) rmSync(controlFile, { force: true });
    await page.evaluate(() => (globalThis.__liveOn = false));
  }
}

// ---- inbox filters (follow-up to #138) ----------------------------------------------------------

// The inbox list as drawn (rows and the "n of m shown" count): what a filter change has to change.
const INBOX_LIST = { name: "list", kind: "changed", pattern: `${INBOX_ROW.source}|^\\d+ of \\d+ shown$` };
// The menu's options (and its search results): what typing in its search has to change.
const FILTER_OPTIONS = { name: "options", kind: "changed", pattern: "^(Read state|Type|From|Received|Status|Priority|Agent status|Project|Assignee|Label|Due date|Host): |^No results$" };

// Toggling Unread, picking a label, typing in the menu's search and switching presets, each timed from
// the tap or key to the frame that shows the result, with the longest task each one caused; then a
// row changed outside the plugin while filtered, counting the inbox rows that render again.
async function inboxFilterStep(page, cdp, wire) {
  const by = (name) => page.getByLabel(name, { exact: true }).filter({ visible: true }).first();
  const switcher = () => page.getByRole("button", { name: /^Inbox filter: / }).filter({ visible: true }).first();
  const menuOpen = () => by("Search filters").isVisible().catch(() => false);
  const openMenu = async () => {
    if (!(await menuOpen())) await switcher().click();
    await by("Search filters").waitFor({ timeout: 10_000 });
    await untilQuiet(page, 300);
  };
  const closeMenu = async () => {
    if (!(await menuOpen())) return;
    if (compact) await page.getByRole("button", { name: "Done filtering", exact: true }).filter({ visible: true }).first().click();
    else
      for (let i = 0; i < 3 && (await menuOpen()); i++) {
        await by("Search filters").focus();
        await page.keyboard.press("Escape");
        await page.waitForTimeout(150);
      }
    await by("Search filters").waitFor({ state: "hidden", timeout: 5_000 }).catch(() => {});
    await untilQuiet(page, 300);
  };
  // One timed action: arm, act, wait for the frame, and the longest task it started.
  const timed = async (targetSpec, act) => {
    const longFrom = (await counters(page)).long;
    await arm(page, [targetSpec]);
    await act();
    const ms = (await watched(page, 30_000))[targetSpec.name];
    await untilQuiet(page, 300);
    const long = await longSince(page, longFrom);
    return { ms, longMs: Math.round(Math.max(0, ...long.map((task) => task.ms))) };
  };
  await page.evaluate(() => localStorage.removeItem("@paseo:plugin-device-settings:multica/inbox-filters"));
  await navTo(page, /^Inbox/);
  await page.getByRole("button", { name: INBOX_ROW }).first().waitFor({ timeout: 60_000 });
  await untilQuiet(page, 800);
  // Start from All.
  if ((await switcher().getAttribute("aria-label")) !== "Inbox filter: none") {
    await openMenu();
    await by("Saved filter: All").click();
    await closeMenu();
  }
  const rows = await page.getByRole("button", { name: INBOX_ROW }).count();
  const unreadSwitch = () => page.getByRole("switch", { name: "Unread only" }).filter({ visible: true }).first();
  const out = { rows, unreadMs: [], unreadLongMs: [], labelMs: [], labelLongMs: [], searchKeyMs: [], searchLongMs: [], presetMs: [], presetLongMs: [] };
  const label = real ? null : "bug";
  for (let run = 0; run < RUNS; run++) {
    for (let i = 0; i < 2; i++) {
      const { ms, longMs } = await timed(INBOX_LIST, () => unreadSwitch().click());
      out.unreadMs.push(ms);
      out.unreadLongMs.push(longMs);
    }
    await openMenu();
    // Typing: each key of the query changes the options shown.
    await by("Search filters").fill("");
    await by("Search filters").focus();
    for (const key of (label ?? "to").split("")) {
      const { ms, longMs } = await timed(FILTER_OPTIONS, () => page.keyboard.press(key));
      out.searchKeyMs.push(ms);
      out.searchLongMs.push(longMs);
    }
    // Picking a label (on a real Multica a status), then removing it.
    const option = page.getByRole("checkbox", { name: label ? new RegExp(`^Label: ${label}\\b`) : /^Status: To ?do\b/i }).filter({ visible: true }).first();
    for (let i = 0; i < 2; i++) {
      const { ms, longMs } = await timed(INBOX_LIST, () => option.click());
      out.labelMs.push(ms);
      out.labelLongMs.push(longMs);
    }
    await by("Search filters").fill("");
    await untilQuiet(page, 300);
    // Presets: a starter, another, then All.
    for (const name of ["Mentions & assigned", "Unread", "All"]) {
      const { ms, longMs } = await timed(INBOX_LIST, () => by(`Saved filter: ${name}`).click());
      out.presetMs.push(ms);
      out.presetLongMs.push(longMs);
    }
    await closeMenu();
  }

  // A row changed outside the plugin while filtered (Unread on): the read row keeps its place, and only
  // it renders again. The same unfiltered for comparison.
  const liveRenders = async (filtered) => {
    if ((await unreadSwitch().getAttribute("aria-checked")) !== String(filtered)) await unreadSwitch().click();
    await untilQuiet(page, 1000);
    const unread = cliJson(["inbox", "list"]).filter((item) => !item.read && !item.archived);
    const shown = await page.getByRole("button", { name: /, unread$/ }).filter({ visible: true }).evaluateAll((els) => els.map((el) => el.getAttribute("aria-label").replace(/, unread$/, "")));
    const titleOf = (candidate) => candidate.title || (candidate.issue_identifier ? cliJson(["issue", "get", candidate.issue_identifier]).title : "");
    let item = null;
    let title = "";
    for (const candidate of unread.slice(0, 20)) {
      title = titleOf(candidate);
      if (shown.includes(title)) {
        item = candidate;
        break;
      }
    }
    if (!item) return { renders: null, ms: null };
    const before = (await counters(page)).renders.InboxRow ?? 0;
    // Timed in the page (each frame, the same clock as here) from the CLI having written the change.
    const label = `${title}, read`;
    await page.evaluate((name) => {
      globalThis.__perfSeen = null;
      const look = () => {
        if (document.querySelector(`[aria-label="${CSS.escape(name)}"]`)) globalThis.__perfSeen = Date.now();
        else requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    }, label);
    cli(["inbox", "read", item.id]);
    const written = Date.now();
    await page.getByRole("button", { name: label, exact: true }).first().waitFor({ state: "attached", timeout: 60_000 });
    const ms = Math.max(0, (await page.evaluate(() => globalThis.__perfSeen)) - written);
    await untilQuiet(page, 1500);
    return { renders: ((await counters(page)).renders.InboxRow ?? 0) - before, ms };
  };
  // Three of each, alternating; the most rows any of them re-rendered.
  const live = { true: [], false: [] };
  for (let i = 0; i < 3; i++) for (const filtered of [true, false]) live[filtered].push(await liveRenders(filtered));
  const most = (list) => (list.some((one) => one.renders === null) ? null : Math.max(...list.map((one) => one.renders)));
  out.liveRowRenders = most(live.true);
  out.liveMs = live.true.map((one) => one.ms).filter((ms) => ms !== null);
  out.liveRowRendersUnfiltered = most(live.false);
  out.liveMsUnfiltered = live.false.map((one) => one.ms).filter((ms) => ms !== null);
  out.worstMs = Math.max(...["unreadMs", "labelMs", "searchKeyMs", "presetMs"].map((key) => Math.max(...out[key])));
  return out;
}

// The board's own address (a phone straight to the board section).
function boardUrl() {
  const serverId = readFileSync(join(home, "server-id"), "utf8").trim();
  return new URL(`h/${serverId}/plugin/multica/surface/board?param.section=board&param.onHost=${serverId}`, url).href;
}

// ---- CPU profiles ---------------------------------------------------------------------------------

async function profiled(cdp, file, work) {
  await cdp.send("Profiler.enable");
  await cdp.send("Profiler.setSamplingInterval", { interval: 250 });
  await cdp.send("Profiler.start");
  await work();
  const { profile } = await cdp.send("Profiler.stop");
  mkdirSync(values.profile, { recursive: true });
  writeFileSync(join(values.profile, file), JSON.stringify(profile));
  // Self time by script (the plugin's bundle is evaluated as paseo-plugin://<host>/multica/...), and the
  // plugin's functions by self time.
  const self = new Map();
  for (let i = 0; i < profile.samples.length; i++) self.set(profile.samples[i], (self.get(profile.samples[i]) ?? 0) + (profile.timeDeltas[i + 1] ?? 0));
  const byScript = {};
  const pluginFns = {};
  for (const node of profile.nodes) {
    const us = self.get(node.id) ?? 0;
    if (!us) continue;
    const { url: script, functionName } = node.callFrame;
    const where = script.includes("/multica/") && script.startsWith("paseo-plugin:") ? "plugin" : script ? "paseo and the page" : `(${functionName || "native"})`;
    byScript[where] = (byScript[where] ?? 0) + us;
    if (where === "plugin") pluginFns[functionName || "(top level)"] = (pluginFns[functionName || "(top level)"] ?? 0) + us;
  }
  const ms = (us) => Math.round(us / 100) / 10;
  const top = (record, n) => Object.entries(record).sort((a, b) => b[1] - a[1]).slice(0, n).map(([key, us]) => `${key} ${ms(us)}`).join(", ");
  console.log(`profile ${file}: ${top(byScript, 8)}`);
  console.log(`  plugin functions (self ms): ${top(pluginFns, 15)}`);
}

// ---- the run ----------------------------------------------------------------------------------

async function main() {
  // Every step warms up on a board card, even live, which creates its own ticket later.
  if (real && cliJson(["issue", "list", "--limit", "1", "--fields", "id"]).total === 0) {
    console.error('perf: The selected Multica workspace has no tickets. Create a "[testbed] perf seed" ticket in testbed before running perf.');
    process.exitCode = 1;
    return;
  }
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

    // Warm the host (the daemon may have just started), then measure fresh page loads.
    await openMultica(page);
    if (compact) await navTo(page, /^Issues/);
    await waitCard(page, 120_000);
    await page.waitForTimeout(1500);

    // App start: the board's address loaded afresh, timed from navigation start.
    if (steps.includes("start")) {
      const startOnce = async () => {
        await page.evaluate((targets) => sessionStorage.setItem("__perfArmOnLoad", JSON.stringify(targets)), [target.card]);
        const driver0 = Date.now();
        await page.goto(boardUrl());
        const times = await watched(page);
        const driverMs = Date.now() - driver0;
        const marks = await page.evaluate(() => globalThis.__MULTICA_PERF__.marks ?? {});
        const longest = await longestAfter(page, times.card);
        return { times, driverMs, marks, longest };
      };
      await measure("start", page, cdp, wire, async () => {
        const out = { firstCardMs: [], driverMs: [], pluginEvalStartMs: [], pluginEvalMs: [], screenMs: [], boardDataMs: [], renderMs: [], longestAfterMs: [] };
        for (let run = 0; run < RUNS; run++) {
          const { times, driverMs, marks, longest } = await startOnce();
          out.firstCardMs.push(times.card);
          out.driverMs.push(driverMs);
          out.pluginEvalStartMs.push(marks.pluginEvalStart === undefined ? null : Math.round(marks.pluginEvalStart));
          out.pluginEvalMs.push(marks.pluginEvaluated === undefined || marks.pluginEvalStart === undefined ? null : Math.round(marks.pluginEvaluated - marks.pluginEvalStart));
          out.screenMs.push(marks.screen === undefined ? null : Math.round(marks.screen));
          out.boardDataMs.push(marks.boardData === undefined ? null : Math.round(marks.boardData));
          out.renderMs.push(marks.boardData === undefined ? null : Math.round(times.card - marks.boardData));
          out.longestAfterMs.push(longest);
        }
        return out;
      });
      if (values.profile) await profiled(cdp, "start.cpuprofile", startOnce);
    }

    // From Paseo's home, with the plugin loaded: the sidebar item to the board.
    const openOnce = async () => {
      await page.goto(url);
      await passOnboarding(page);
      const driver0 = Date.now();
      let firstContentMs;
      if (compact) {
        await openMultica(page, false);
        await arm(page, [target.nav]);
        await page.getByTestId("plugin-sidebar-multica-board").click();
        const toNav = (await watched(page)).nav;
        await arm(page, [target.card]);
        await page.getByRole("button", { name: /^Issues/ }).filter({ visible: true }).first().click();
        firstContentMs = toNav + (await watched(page)).card;
      } else {
        await arm(page, [target.card]);
        await page.getByTestId("plugin-sidebar-multica-board").click();
        firstContentMs = (await watched(page)).card;
      }
      const driverMs = Date.now() - driver0;
      const cardAt = await page.evaluate(() => globalThis.__perfWatch.seen.card);
      const pageT0 = await page.evaluate(() => globalThis.__perfWatch.start);
      const longest = await longestAfter(page, cardAt);
      const quietAt = await untilQuiet(page);
      return { firstContentMs, driverMs, longest, interactiveMs: Math.max(firstContentMs, Math.round(quietAt - pageT0)) };
    };

    if (steps.includes("open")) {
      await measure("open", page, cdp, wire, async () => {
        const out = { firstContentMs: [], firstContentDriverMs: [], longestAfterMs: [], interactiveMs: [], cachedMs: [], cachedDriverMs: [], cardsInDom: [] };
        for (let run = 0; run < RUNS; run++) {
          const once = await openOnce();
          out.firstContentMs.push(once.firstContentMs);
          out.firstContentDriverMs.push(once.driverMs);
          out.longestAfterMs.push(once.longest);
          out.interactiveMs.push(once.interactiveMs);
          out.cardsInDom.push(await page.getByRole("button", { name: CARD }).count());
          await page.waitForTimeout(500);
          // Cached: away to the Inbox and back to the board.
          await navTo(page, /^Inbox/);
          await page.waitForTimeout(1500);
          const t1 = Date.now();
          if (compact) {
            // Back to the navigation first (not timed), then its Issues.
            const homeButton = page.getByRole("button", { name: "New issue", exact: true });
            for (let i = 0; i < 4 && !(await homeButton.isVisible().catch(() => false)); i++) {
              await page.goBack();
              await page.waitForTimeout(300);
            }
          }
          await arm(page, [target.card]);
          await page.getByRole("button", { name: /^Issues/ }).filter({ visible: true }).first().click();
          out.cachedMs.push((await watched(page)).card);
          out.cachedDriverMs.push(Date.now() - t1);
          await untilQuiet(page);
        }
        return out;
      });
    } else {
      await page.goto(url);
      await passOnboarding(page);
      // A phone may come back already on a Multica screen, with Paseo's sidebar closed.
      const already = compact && ((await page.getByRole("button", { name: "New issue", exact: true }).isVisible().catch(() => false)) || (await visibleCard(page).isVisible().catch(() => false)));
      if (!already) await openMultica(page);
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

    // Board -> the `run`th card in view of the fullest column scrolled a little -> back.
    const ticketOnce = async (run) => {
      await waitCard(page);
      await tagScroller(page, CARD);
      const scrolledTo = await page.evaluate(() => {
        const el = document.querySelector("[data-perf-scroller]");
        if (!el) return null;
        el.scrollTop = 600;
        return el.scrollTop;
      });
      await page.waitForTimeout(500);
      const label = await page.evaluate(
        ({ pattern, nth }) => {
          const re = new RegExp(pattern);
          const scroller = document.querySelector("[data-perf-scroller]");
          const box = scroller?.getBoundingClientRect();
          const cards = [...(scroller ?? document).querySelectorAll("[aria-label]")].filter((el) => {
            const r = el.getBoundingClientRect();
            return re.test(el.getAttribute("aria-label")) && r.height > 0 && (!box || (r.top >= box.top && r.bottom <= box.bottom));
          });
          return cards[nth % Math.max(1, cards.length)]?.getAttribute("aria-label") ?? null;
        },
        { pattern: CARD.source, nth: run },
      );
      if (!label) throw new Error("no card in view to open");
      const title = label.replace(CARD, "");
      await arm(page, [target.text(title, "paint"), target.comment]);
      const t0 = Date.now();
      await page.getByRole("button", { name: label, exact: true }).first().click();
      const opened = await watched(page, 30_000);
      const driverMs = Date.now() - t0;
      await untilQuiet(page, 300);
      await arm(page, [target.card]);
      const t1 = Date.now();
      if (compact) await page.goBack();
      else await page.getByRole("button", { name: "Back to board" }).filter({ visible: true }).first().click();
      const back = await watched(page, 30_000);
      const backDriverMs = Date.now() - t1;
      await page.waitForTimeout(300);
      const after = await page.evaluate(() => document.querySelector("[data-perf-scroller]")?.scrollTop ?? null);
      const kept = await tagScroller(page, CARD);
      const top = after ?? kept?.top ?? null;
      await untilQuiet(page, 300);
      return { firstPaintMs: opened.paint, loadedMs: opened.comment, backMs: back.card, firstPaintDriverMs: driverMs, backDriverMs, scrollKept: scrolledTo !== null && top === scrolledTo };
    };

    if (steps.includes("ticket")) {
      await measure("ticket", page, cdp, wire, async () => {
        const out = { firstPaintMs: [], loadedMs: [], backMs: [], firstPaintDriverMs: [], backDriverMs: [], scrollKept: [] };
        for (let run = 0; run < RUNS; run++) for (const [key, value] of Object.entries(await ticketOnce(run))) out[key].push(value);
        return out;
      });
      if (values.profile) await profiled(cdp, "ticket.cpuprofile", () => ticketOnce(RUNS));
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
        const out = { fps: [], dropped: [], worstFrameMs: [] };
        let info = null;
        for (let run = 0; run < RUNS; run++) {
          info = await tagScroller(page, CARD);
          await page.evaluate(() => {
            const el = document.querySelector("[data-perf-scroller]");
            if (el) el.scrollTop = 0;
          });
          await page.waitForTimeout(500);
          const once = await scrollFps(page);
          out.fps.push(once.fps);
          out.dropped.push(once.dropped ?? null);
          out.worstFrameMs.push(once.worstFrameMs ?? null);
        }
        return { ...out, scrollHeight: info?.scrollHeight ?? null };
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
        if (compact) {
          const homeButton = page.getByRole("button", { name: "New issue", exact: true });
          for (let i = 0; i < 4 && !(await homeButton.isVisible().catch(() => false)); i++) {
            await page.goBack();
            await page.waitForTimeout(300);
          }
        }
        await arm(page, [target.inboxRow]);
        await page.getByRole("button", { name: /^Inbox/ }).filter({ visible: true }).first().click();
        const firstRowMs = (await watched(page, 30_000).catch(() => ({ row: null }))).row;
        const driverMs = Date.now() - t0;
        await untilQuiet(page, 300);
        const info = await tagScroller(page, INBOX_ROW);
        const scroll = info ? await scrollFps(page, 40) : { fps: null };
        return { firstRowMs, driverMs, rows: await page.getByRole("button", { name: INBOX_ROW }).count(), scrollFps: scroll.fps, scrollDropped: scroll.dropped ?? null };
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

    if (steps.includes("live")) await liveStep(page, cdp, wire);

    if (steps.includes("inbox-filter")) await measure("inbox-filter", page, cdp, wire, () => inboxFilterStep(page, cdp, wire));

    // Performance round 3 (scripts/perf-heavy.mjs): with the heavy fixtures, FAKE_MULTICA_HEAVY=1.
    const heavyRun = heavySteps({ url, page, cdp, wire, measure: null, compact, RUNS, home, real, cli, cliJson, navTo, untilQuiet, counters, arm, watched, longSince, scrollFps, metrics, waitCard, target, CARD, INBOX_ROW, passOnboarding, openMultica, logSize, serverSince });
    for (const name of HEAVY_STEPS) if (steps.includes(name)) await measure(name, page, cdp, wire, heavyRun[name]);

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
    // The budget is the steady poll: the connection's first tick has no snapshot to compare with, so it
    // reads the chat list as a baseline (a fourth call, once). With the stream up there are only a few
    // ticks in a run, so that tick would otherwise be the median of two. The lower median of the rest.
    const sorted = tick ? [...tick.perCall].sort((a, b) => a - b) : [];
    const steady = tick ? tick.perCall.slice(1).sort((a, b) => a - b) : [];
    if (tick) results.watcher = { ticks: tick.n, msPerTick: Math.round(tick.ms / tick.n), firstTickCalls: tick.perCall[0], callsPerTick: steady.length ? steady[Math.floor((steady.length - 1) / 2)] : tick.perCall[0], meanCallsPerTick: Math.round(((tick.spawns + tick.http) / tick.n) * 10) / 10, maxCallsPerTick: sorted.at(-1), spawnsPerTick: Math.round((tick.spawns / tick.n) * 10) / 10, httpPerTick: Math.round((tick.http / tick.n) * 10) / 10, bytesPerTick: Math.round(tick.inBytes / tick.n) };
    console.log(`watcher: ${JSON.stringify(results.watcher ?? null)}`);
    await context.close();
  } finally {
    await browser.close();
  }

  results.load.end = loadOf();
  results.load.busySteps = Object.entries(results).filter(([, step]) => step?.load?.busy).map(([name]) => name);
  if (results.load.busySteps.length) console.warn(`WARNING: load average over ${MAX_LOAD} during ${results.load.busySteps.join(", ")}`);
  if (values.json) writeFileSync(values.json, JSON.stringify(results, null, 2));

  // The timed metrics against their budgets: median (p25-p75).
  const rows = [];
  const failures = [];
  for (const [path, budget] of Object.entries(BUDGETS)) {
    const [step, field] = path.split(".");
    const value = results[step]?.[field];
    if (value === undefined || value === null) continue;
    const spread = results[step]?.stats?.[field];
    let ok = true;
    if (budget.equal !== undefined && value !== budget.equal) {
      ok = false;
      failures.push(`${path} = ${value}, wanted ${budget.equal}`);
    }
    if (budget.max !== undefined && value > budget.max * budget.margin) {
      ok = false;
      failures.push(`${path} = ${value}, budget ${budget.max} (fails above ${budget.max * budget.margin})`);
    }
    if (budget.min !== undefined && value < budget.min * budget.margin) {
      ok = false;
      failures.push(`${path} = ${value}, budget ${budget.min} (fails below ${Math.round(budget.min * budget.margin * 10) / 10})`);
    }
    const within = budget.max !== undefined ? value <= budget.max : budget.min !== undefined ? value >= budget.min : ok;
    const range = spread?.p25 !== undefined ? ` (p25 ${spread.p25}, p75 ${spread.p75})` : "";
    rows.push(`  ${path.padEnd(24)} ${String(value).padStart(7)}${range.padEnd(26)} budget ${budget.equal ?? budget.max ?? `>= ${budget.min}`}  ${ok ? (within ? "met" : "within margin") : "OVER"}`);
  }
  console.log(`Budgets (${size}, median of ${RUNS}, load ${results.load.start[0]} -> ${results.load.end[0]} on ${cpus().length} CPUs):\n${rows.join("\n")}`);
  if (values.budgets) {
    if (failures.length) {
      console.error(`Over budget:\n  ${failures.join("\n  ")}`);
      process.exit(1);
    }
    console.log("Within budget.");
  }
}

await main();
