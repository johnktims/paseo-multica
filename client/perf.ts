// Render accounting for issue #128, for scripts/perf.mjs only. Off unless the page defines
// `__MULTICA_PERF__` before the plugin loads (the script does, with Playwright's addInitScript): then
// every render of the counted components is tallied there. With it off, countRender is one property
// read.

interface Sink {
  renders: Record<string, number>;
}

export function countRender(name: string): void {
  const counters = (globalThis as { __MULTICA_PERF__?: Sink }).__MULTICA_PERF__;
  if (counters) counters.renders[name] = (counters.renders[name] ?? 0) + 1;
}
