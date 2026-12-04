export interface StepWindow {
  number: number;
  started_at: string | null;
  completed_at: string | null;
}

const JOB_URL = /\/actions\/runs\/\d+\/job\/(\d+)/;
const TIMESTAMP = /^\uFEFF?(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.\d+)?Z ?/;
const ANSI = /\u001b\[[0-9;]*[A-Za-z]/g;
const MAX_LINE_CHARS = 500;
const RUNNER_MARKER = /^##\[(start-action|end-action|endgroup)/;

export function jobIdFromUrl(url: string | null | undefined): number | null {
  const match = JOB_URL.exec(url ?? "");
  return match ? Number(match[1]) : null;
}

function wholeSecond(iso: string | null): string | null {
  return iso ? iso.slice(0, 19) : null;
}

export function stepLines(log: string, steps: StepWindow[], stepNumber: number): string[] {
  const step = steps.find((candidate) => candidate.number === stepNumber);
  const start = wholeSecond(step?.started_at ?? null);
  if (!step || !start) return [];
  const end = wholeSecond(step.completed_at) ?? "9999";
  const lines: string[] = [];
  for (const raw of log.split("\n")) {
    const match = TIMESTAMP.exec(raw);
    if (!match) continue;
    const second = match[1];
    if (second < start || second > end) continue;
    const text = raw.slice(match[0].length).replace(ANSI, "");
    if (RUNNER_MARKER.test(text)) continue;
    lines.push(text.slice(0, MAX_LINE_CHARS));
  }
  return lines;
}

export function pageTail(lines: string[], before: number | null, size: number): { lines: string[]; start: number } {
  const end = Math.min(before ?? lines.length, lines.length);
  const start = Math.max(0, end - size);
  return { lines: lines.slice(start, end), start };
}
