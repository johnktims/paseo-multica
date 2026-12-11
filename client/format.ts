// Date formatters, made once (issue #135): toLocaleString with options builds a new Intl formatter on
// every call, a fraction of a millisecond each that a board of cards adds up.
type DateFormat = { format(date: Date): string };
const formats = new Map<string, DateFormat>();
function formatter(key: string, options: Intl.DateTimeFormatOptions): DateFormat {
  let made = formats.get(key);
  if (!made) {
    made = typeof Intl !== "undefined" && typeof Intl.DateTimeFormat === "function" ? new Intl.DateTimeFormat(undefined, options) : { format: (date: Date) => date.toLocaleString([], options) };
    formats.set(key, made);
  }
  return made;
}

export function formatTime(value: string | number): string {
  const date = new Date(value);
  const today = new Date();
  const sameDay = date.getFullYear() === today.getFullYear() && date.getMonth() === today.getMonth() && date.getDate() === today.getDate();
  return sameDay ? formatter("time", { hour: "2-digit", minute: "2-digit" }).format(date) : formatter("dateTime", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(date);
}

// How long ago, the one way every list says it, like Multica's own: "just now", "5m", "3h", "2d",
// then the date after a month. `ago` adds " ago" for running text ("Updated 5m ago").
export function timeAgo(value: string, { ago = false, now = Date.now() }: { ago?: boolean; now?: number } = {}): string {
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return "";
  const minutes = Math.floor((now - time) / 60_000);
  if (minutes < 1) return "just now";
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  if (days >= 30) return formatter("date", { month: "short", day: "numeric" }).format(new Date(time));
  const short = minutes < 60 ? `${minutes}m` : hours < 24 ? `${hours}h` : `${days}d`;
  return ago ? `${short} ago` : short;
}

// The device's way of writing a snooze's end (issue #151): "9:00 AM", "Sat", "Dec 18".
export const SNOOZE_FORMAT = {
  time: (date: Date) => formatter("clock", { hour: "numeric", minute: "2-digit" }).format(date),
  weekday: (date: Date) => formatter("weekday", { weekday: "short" }).format(date),
  date: (date: Date) => formatter("monthDay", { month: "short", day: "numeric" }).format(date),
};
