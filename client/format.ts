export function formatTime(value: string | number): string {
  const date = new Date(value);
  const sameDay = date.toDateString() === new Date().toDateString();
  return sameDay
    ? date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : date.toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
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
  if (days >= 30) return new Date(time).toLocaleDateString([], { month: "short", day: "numeric" });
  const short = minutes < 60 ? `${minutes}m` : hours < 24 ? `${hours}h` : `${days}d`;
  return ago ? `${short} ago` : short;
}
