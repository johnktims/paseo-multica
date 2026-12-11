import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { RunEntry } from "../shared/contracts.ts";
import { arrivals, beamGeometry, duration, durationFor, easing, period, shakeOffsets, shimmerBand } from "./motion.ts";
import { settleMemory, settleRuns } from "./run-settle.ts";

// Issue #104: every animation's timing comes from client/motion.ts, the values measured from Multica's
// running app, so a screen can't drift back to its own durations.
const dir = import.meta.dirname;
const MOTION_FILES = new Set(["motion-views.tsx"]);
const sources = readdirSync(dir)
  .filter((name) => name.endsWith(".tsx") && !MOTION_FILES.has(name))
  .map((name) => ({ name, text: readFileSync(join(dir, name), "utf8") }));

test("no screen writes an animation's duration, delay or curve itself: they come from motion.ts", () => {
  const found: string[] = [];
  for (const { name, text } of sources) {
    for (const pattern of [/\b(duration|delay)\s*:\s*\d/, /\btransition(Duration|Delay|TimingFunction)\b/, /\banimation(Duration|Delay|TimingFunction|Keyframes)\b/, /\bEasing\.\w+/, /\bAnimated\.(loop|timing|spring|decay)\(/]) {
      if (pattern.test(text)) found.push(`${name}: ${pattern}`);
    }
  }
  assert.deepEqual(found, [], "animate with client/motion-views.tsx and the timings in client/motion.ts");
});

test("spinners are the plugin's own (Multica's loader), not the platform's ActivityIndicator", () => {
  const found = sources.flatMap(({ name, text }) => (/\bActivityIndicator\b/.test(text) ? [name] : []));
  assert.deepEqual(found, []);
});

test("the timings are the ones measured from Multica", () => {
  assert.equal(duration.fast, 100);
  assert.equal(duration.base, 150);
  assert.equal(duration.slow, 220);
  assert.equal(duration.fadeIn, 130);
  assert.equal(duration.slideIn, 160);
  assert.equal(duration.collapse, 180);
  assert.equal(duration.toast, 400);
  assert.equal(duration.highlight, 700);
  assert.equal(duration.skeletonHold, 200);
  assert.equal(duration.shake, 150);
  assert.deepEqual([...shakeOffsets], [3, -3, 3, -3, 0]);
  assert.deepEqual(period, { spin: 900, spinChat: 1000, spokes: 800, pulse: 1600, shimmer: 2500, beam: 3200, skeleton: 2000, dot: 2000 });
  assert.deepEqual(easing.standard, [0.4, 0, 0.2, 1]);
  assert.deepEqual(easing.emphasised, [0.23, 1, 0.32, 1]);
  assert.deepEqual(easing.exit, [0.4, 0, 1, 1]);
  assert.deepEqual(easing.skeleton, [0.4, 0, 0.6, 1]);
});

test("reduced motion makes every transition instant", () => {
  assert.equal(durationFor(duration.collapse, true), 0);
  assert.equal(durationFor(duration.collapse, false), 180);
});

test("the shimmer's band crosses the text in the first half of its period", () => {
  const band = shimmerBand(45);
  assert.equal(band.from, -45);
  assert.equal(band.to, 135);
  // The widest window is the band (0.9 widths either side of its middle); narrower ones sit inside it.
  assert.equal(band.windows[0]!.width, 81);
  assert.ok(band.windows.every((window, index) => index === 0 || window.width < band.windows[index - 1]!.width));
  // Half way through, the band's middle is one width past the text's start: past the end of the text.
  const middle = band.from + (band.to - band.from) / 2;
  assert.equal(middle, 45);
});

test("the beam's wedges reach every corner and end the turn at the top", () => {
  const geometry = beamGeometry(176, 28);
  assert.ok(geometry.radius >= Math.hypot(88, 14));
  assert.equal(geometry.angles.length, 5);
  assert.equal(geometry.wedge, 28);
  assert.equal(geometry.angles[0], 360 - 140 + 14);
  assert.equal(geometry.angles[4], 360 - 14);
});

test("only rows that arrive after the first draw animate, and a refresh animates none", () => {
  const seen = new Set<string>();
  assert.deepEqual([...arrivals(seen, ["a", "b"], true)], []);
  assert.deepEqual([...arrivals(seen, ["a", "b"], false)], []);
  assert.deepEqual([...arrivals(seen, ["c", "a", "b"], false)], ["c"]);
  // The 10 s refresh brings the same rows back in another order: still nothing.
  assert.deepEqual([...arrivals(seen, ["b", "c", "a"], false)], []);
});

function run(id: string, status: string): RunEntry {
  return { id, agentName: "Builder", status, trigger: "assigned", createdAt: "2026-01-01T00:00:00Z", startedAt: "2026-01-01T00:00:01Z", completedAt: status === "running" ? null : "2026-01-01T00:00:30Z", tokens: null, latestStep: null };
}

test("a run that finishes on screen settles for a moment, then leaves", () => {
  const memory = settleMemory();
  assert.equal(settleRuns(memory, [run("r", "running")], 0).settling.size, 0);
  const settling = settleRuns(memory, [run("r", "failed")], 1000);
  assert.equal(settling.runs[0]!.status, "running");
  assert.equal(settling.settling.get("r"), "failed");
  assert.equal(settling.next, 1000 + duration.settle);
  const done = settleRuns(memory, [run("r", "failed")], 1000 + duration.settle);
  assert.equal(done.runs[0]!.status, "failed");
  assert.equal(done.settling.size, 0);
  assert.equal(done.next, null);
});

test("a run already finished when the page opens doesn't settle", () => {
  const result = settleRuns(settleMemory(), [run("old", "completed")], 0);
  assert.equal(result.settling.size, 0);
  assert.equal(result.runs[0]!.status, "completed");
});

// Issue #142: react-native-web writes an empty @keyframes rule for a transform array in
// animationKeyframes, so a CSS loop built from one never moves (the shimmer, beam and spinner stood
// still on the web). Keyframe transforms are CSS strings; the browser check in screenshot.mjs
// (--only motion) samples the computed transforms.
test("CSS loop keyframes use transform strings, never transform arrays", () => {
  const text = readFileSync(join(dir, "motion-views.tsx"), "utf8");
  const frames = text.match(/(?:SPIN_FRAMES|SPOKE_FRAMES|function slide|function breathe)[^\n]*\n?[^\n]*/g) ?? [];
  assert.ok(frames.length >= 3, "found the keyframe definitions");
  assert.deepEqual(frames.filter((line) => /transform:\s*\[/.test(line)), []);
});
