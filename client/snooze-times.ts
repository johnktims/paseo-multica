// When a snoozed inbox ticket comes back (issue #151), worked out on the device, in its own time zone,
// and sent to the host as a time (`at`), as Multica's own inbox does: each choice says when it ends
// ("Tomorrow, 9:00 AM"), a day or more chosen at night (22:00 to 6:00) comes back at 9:00, and Pick a
// time takes a day and a time of day. Multica takes a time in the future and within a year.

export type SnoozeKey = "1h" | "3h" | "1d" | "3d" | "1w";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export const SNOOZE_PRESETS: readonly { key: SnoozeKey; label: string }[] = [
  { key: "1h", label: "1 hour" },
  { key: "3h", label: "3 hours" },
  { key: "1d", label: "1 day" },
  { key: "3d", label: "3 days" },
  { key: "1w", label: "1 week" },
];

// A day or more chosen at night comes back at this hour.
export const MORNING_HOUR = 9;
const isNight = (date: Date) => date.getHours() >= 22 || date.getHours() < 6;

function addDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

// The end of a choice made at `now`. Days are calendar days (a day over a clock change is still a day).
export function snoozeEnd(key: SnoozeKey, now: Date): Date {
  if (key === "1h") return new Date(now.getTime() + HOUR);
  if (key === "3h") return new Date(now.getTime() + 3 * HOUR);
  const end = addDays(now, key === "1d" ? 1 : key === "3d" ? 3 : 7);
  if (isNight(now)) end.setHours(MORNING_HOUR, 0, 0, 0);
  return end;
}

export interface TimeFormat {
  // "9:00 AM"
  time(date: Date): string;
  // "Sat"
  weekday(date: Date): string;
  // "Dec 18"
  date(date: Date): string;
}

const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());
export const daysBetween = (from: Date, to: Date) => Math.round((startOfDay(to).getTime() - startOfDay(from).getTime()) / DAY);

// "Today" / "Tomorrow" / "Sat" (within the week) / "Thu, Dec 18".
export function dayText(at: Date, now: Date, format: TimeFormat): string {
  const days = daysBetween(now, at);
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  if (days > 1 && days < 7) return format.weekday(at);
  return `${format.weekday(at)}, ${format.date(at)}`;
}

// When it comes back: "4:12 PM" today, else "Tomorrow, 9:00 AM", "Sat, 9:00 AM", "Thu, Dec 18, 3:12 PM".
export function whenText(at: Date, now: Date, format: TimeFormat): string {
  return daysBetween(now, at) === 0 ? format.time(at) : `${dayText(at, now, format)}, ${format.time(at)}`;
}

export interface SnoozeChoice {
  key: SnoozeKey;
  label: string;
  at: Date;
  when: string;
}

export function snoozeChoices(now: Date, format: TimeFormat): SnoozeChoice[] {
  return SNOOZE_PRESETS.map(({ key, label }) => {
    const at = snoozeEnd(key, now);
    return { key, label, at, when: whenText(at, now, format) };
  });
}

// "9", "9:30", "09:30", "17:05", "5pm", "5:30 pm", "12am": hours and minutes, or null.
export function parseClock(text: string): { hours: number; minutes: number } | null {
  const match = /^\s*(\d{1,2})(?:[:.h](\d{2}))?\s*([ap])?\.?\s*m?\.?\s*$/i.exec(text);
  if (!match) return null;
  let hours = Number(match[1]);
  const minutes = match[2] ? Number(match[2]) : 0;
  const half = match[3]?.toLowerCase();
  if (minutes > 59) return null;
  if (half) {
    if (hours < 1 || hours > 12) return null;
    hours = (hours % 12) + (half === "p" ? 12 : 0);
  } else if (hours > 23) return null;
  return { hours, minutes };
}

// The time picked: `day` days from today at that time of day.
export function pickedTime(now: Date, day: number, clock: { hours: number; minutes: number }): Date {
  const at = addDays(startOfDay(now), day);
  at.setHours(clock.hours, clock.minutes, 0, 0);
  return at;
}

// The furthest a snooze can go, in days from today (Multica: within a year).
export const MAX_PICK_DAYS = 364;

// Why a picked time can't be used, or null.
export function pickProblem(at: Date | null, now: Date): string | null {
  if (!at) return "Enter a time such as 9:00 or 5:30 PM";
  if (at.getTime() <= now.getTime() + 60_000) return "That time has passed";
  if (at.getTime() - now.getTime() > 365 * DAY) return "Pick a time within a year";
  return null;
}

// The preset closest to a time, for a host whose plugin takes only presets (it predates `at`).
export function nearestPreset(at: Date, now: Date): SnoozeKey {
  const wanted = at.getTime() - now.getTime();
  const lengths: [SnoozeKey, number][] = [["1h", HOUR], ["3h", 3 * HOUR], ["1d", DAY], ["3d", 3 * DAY], ["1w", 7 * DAY]];
  return lengths.reduce((best, item) => (Math.abs(item[1] - wanted) < Math.abs(best[1] - wanted) ? item : best))[0];
}

// The time sent to the host: RFC 3339 in UTC, to the second.
export const rfc3339 = (at: Date) => at.toISOString().replace(/\.\d{3}Z$/, "Z");
