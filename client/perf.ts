// Render accounting for issue #128, for scripts/perf.mjs only. Off unless the page defines
// `__MULTICA_PERF__` before the plugin loads (the script does, with Playwright's addInitScript): then
// every render of the counted components is tallied there, and perfMark records when a moment of
// start-up first happened (issue #135). With it off, each is one property read.

interface Sink {
  renders: Record<string, number>;
  marks?: Record<string, number>;
}

const sink = () => (globalThis as { __MULTICA_PERF__?: Sink }).__MULTICA_PERF__;

export function countRender(name: string): void {
  const counters = sink();
  if (counters) counters.renders[name] = (counters.renders[name] ?? 0) + 1;
}

// The first time `name` happened since the page loaded, on the page's clock (ms since navigation).
export function perfMark(name: string): void {
  const counters = sink();
  const clock = (globalThis as { performance?: { now(): number } }).performance;
  if (!counters || !clock) return;
  const marks = (counters.marks ??= {});
  if (marks[name] === undefined) marks[name] = clock.now();
}
