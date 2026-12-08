// A colour per host, so merged lists and the host buttons tell hosts apart at a glance.
//
// Paseo lets the user give each host a colour in the app ("host appearance"), but its plugin API
// does not pass that on: useHosts() returns only { serverId, label, status } (0.19.1 and 0.20.2),
// and the plugin theme has no identity palette. So the plugin picks its own: a stable choice per
// host from the theme's own tokens, which a per-device override in Settings -> Navigation can change.
// Pure, so it can be tested without React.

// Theme tokens a host can be tinted with. Order matters: the automatic palette is the first four,
// so the first hosts get clearly different hues. Success comes fourth: it is close to the accent's
// green in several themes, so it is only used for a fourth host.
export const HOST_COLOR_KEYS = ["accent", "statusWarning", "statusDanger", "statusSuccess", "foregroundMuted"] as const;
export type HostColorKey = (typeof HOST_COLOR_KEYS)[number];
const AUTO_KEYS = HOST_COLOR_KEYS.slice(0, 4);

export const HOST_COLOR_LABELS: Record<HostColorKey, string> = {
  accent: "Accent",
  statusWarning: "Amber",
  statusSuccess: "Green",
  statusDanger: "Red",
  foregroundMuted: "Grey",
};

export function isHostColorKey(value: unknown): value is HostColorKey {
  return typeof value === "string" && (HOST_COLOR_KEYS as readonly string[]).includes(value);
}

// FNV-1a, 32 bit: small, stable, and spreads similar ids.
export function hashId(id: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < id.length; index += 1) {
    hash ^= id.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

// The colour of every host. An override that names a known token wins; anything else ("auto", a
// removed token, "none") is automatic. Automatic hosts are taken in hash order (so it does not depend
// on the order Paseo lists them) and each gets the first palette colour no other host has, which keeps
// the first hosts' hues apart. Past four hosts the id's hash picks a colour that repeats.
export function hostColors(ids: readonly string[], overrides: Readonly<Record<string, string>> = {}): Map<string, HostColorKey> {
  const result = new Map<string, HostColorKey>();
  const taken = new Set<HostColorKey>();
  const unique = [...new Set(ids)];
  for (const id of unique) {
    const chosen = overrides[id];
    if (isHostColorKey(chosen)) {
      result.set(id, chosen);
      taken.add(chosen);
    }
  }
  const automatic = unique.filter((id) => !result.has(id)).sort((a, b) => hashId(a) - hashId(b) || a.localeCompare(b));
  for (const id of automatic) {
    const key = AUTO_KEYS.find((candidate) => !taken.has(candidate)) ?? AUTO_KEYS[hashId(id) % AUTO_KEYS.length];
    result.set(id, key);
    taken.add(key);
  }
  return result;
}
