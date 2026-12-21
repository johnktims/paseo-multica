// A wide layout shows a ticket, a pull request or another section in place on Multica's home
// screen; a phone shows each as a screen of its own (issue #187). When the window narrows (a rotation,
// an iPad split), every home screen in Paseo's stack mounts afresh as a phone screen, so the one that
// was on top opens, as screens, what it showed in place. Only that one: the homes under it mount too,
// and a ticket or pull request screen opened over a home doesn't mount again.
//
// So Multica's screens note themselves in a stack as they mount (ScreenRoot): an opened screen goes
// on top, Back takes it off, and the mounts and unmounts a flip causes leave the stack as it was.
// Screens that aren't Multica's (a Paseo agent opened over it) aren't in it.
const KEY = Symbol.for("paseo-plugin-multica.screen-top");

export interface Pane<Ticket, Pr> {
  section: string;
  // The section this wide mount showed first (a phone's Chat screen, widened, shows the last section
  // beside its panel): only a section you went to since is opened.
  opened?: string;
  ticket: Ticket | null;
  pr: Pr | null;
  // The wide Inbox's own pane: the ticket it shows beside the list.
  inbox?: Ticket | null;
}

// A screen in the stack; `leftAt` once a flip unmounted it, until the flip mounts it again.
interface Entry {
  id: string;
  leftAt: number | null;
}

interface State {
  // Multica's screens in Paseo's stack, bottom first, as they mounted.
  stack: Entry[];
  panes: Map<string, Pane<unknown, unknown>>;
  opened?: number;
}

function state(): State {
  const scope = globalThis as unknown as Record<symbol, State | undefined>;
  return (scope[KEY] ??= { stack: [], panes: new Map() });
}

// How long a screen a flip unmounted keeps its place for the flip to mount it again (Paseo draws the
// other layout at once; a busy device takes longer).
export const REMOUNT_MS = 5000;

// A screen mounts. One a flip unmounted lately comes back to its place; any other (opened, or opened
// by a narrowing home) goes on top.
export function screenMounted(id: string, now = Date.now()) {
  const current = state();
  current.stack = current.stack.filter((entry) => entry.leftAt === null || now - entry.leftAt < REMOUNT_MS);
  const back = current.stack.find((entry) => entry.id === id && entry.leftAt !== null);
  if (back) back.leftAt = null;
  else {
    current.stack.push({ id, leftAt: null });
    current.opened = (current.opened ?? 0) + 1;
  }
}

// A screen unmounts. Outside a flip that is a Back: it leaves the stack. During a flip it keeps its
// place for a while, not counting as on top, in case the flip draws it again; a Back during a flip
// (nothing mounts it again) then simply never comes back.
export function screenUnmounted(id: string, duringFlip: boolean, now = Date.now()) {
  const { stack } = state();
  const entry = [...stack].reverse().find((item) => item.id === id && item.leftAt === null);
  if (!entry) return;
  if (duringFlip) entry.leftAt = now;
  else stack.splice(stack.indexOf(entry), 1);
}

// How many screens have mounted as opened (not brought back by a flip): a home opening several
// screens waits for each before the next, so the browser keeps one history entry for each.
export function openedCount(): number {
  return state().opened ?? 0;
}

// The top screen: one unmounted and not (yet) mounted again doesn't count.
export function isTop(id: string): boolean {
  const shown = state().stack.filter((entry) => entry.leftAt === null);
  return shown[shown.length - 1]?.id === id;
}

// What home `id` shows in place, as of now (wide layouts only).
export function rememberPane<Ticket, Pr>(id: string, pane: Pane<Ticket, Pr>) {
  state().panes.set(id, pane);
}

export function recallPane<Ticket, Pr>(id: string): Pane<Ticket, Pr> | null {
  return (state().panes.get(id) as Pane<Ticket, Pr> | undefined) ?? null;
}

// A narrow home shows nothing in place: once it has opened its pane (or had none to open), the pane
// is gone, so a later narrowing doesn't open it again.
export function forgetPane(id: string) {
  state().panes.delete(id);
}

// A screen's identity across the mounts a flip causes: its host and the params it was opened with.
export function homeId(hostId: string, params: Record<string, string | undefined>): string {
  const sorted = Object.keys(params).sort().map((key) => [key, params[key]]);
  return `home:${hostId}:${JSON.stringify(sorted)}`;
}

// What a phone opens for a wide home's pane, in order (each over the one before): the section when it
// isn't the one the screen was opened on, then the ticket, then the pull request over it.
export type NarrowOpen<Ticket, Pr> = { kind: "section"; section: string } | { kind: "ticket"; ticket: Ticket } | { kind: "inbox"; ticket: Ticket } | { kind: "pr"; pr: Pr };

export function narrowOpens<Ticket, Pr>(pane: Pane<Ticket, Pr> | null, openedOn: string): NarrowOpen<Ticket, Pr>[] {
  if (!pane) return [];
  const out: NarrowOpen<Ticket, Pr>[] = [];
  if (pane.section !== (pane.opened ?? openedOn) && pane.section !== "chat" && pane.section !== "navigation") out.push({ kind: "section", section: pane.section });
  if (pane.ticket) out.push({ kind: "ticket", ticket: pane.ticket });
  // The Inbox's pane, when the Inbox is what showed (no ticket or pull request over it).
  else if (pane.section === "inbox" && pane.inbox && !pane.pr) out.push({ kind: "inbox", ticket: pane.inbox });
  if (pane.pr) out.push({ kind: "pr", pr: pane.pr });
  return out;
}

// Mounts within this long of a flip are the flip's own (Paseo draws the other layout at once).
export const FLIP_MOUNT_MS = 1500;
