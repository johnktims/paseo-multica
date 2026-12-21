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
  ticket: Ticket | null;
  pr: Pr | null;
  // The wide Inbox's own pane: the ticket it shows beside the list.
  inbox?: Ticket | null;
}

interface State {
  // Multica's screens in Paseo's stack, bottom first, as they mounted.
  stack: string[];
  panes: Map<string, Pane<unknown, unknown>>;
}

function state(): State {
  const scope = globalThis as unknown as Record<symbol, State | undefined>;
  return (scope[KEY] ??= { stack: [], panes: new Map() });
}

// A screen mounts. Opened, it goes on top; mounted again by a flip, it keeps its place (and one a
// narrowing home opens, new to the stack, goes on top).
export function screenMounted(id: string, flipMount: boolean) {
  const { stack } = state();
  if (flipMount && stack.includes(id)) return;
  stack.push(id);
}

// A screen unmounts: gone from the stack (Back), unless a flip is drawing it again.
export function screenUnmounted(id: string, flipUnmount: boolean) {
  if (flipUnmount) return;
  const { stack } = state();
  const at = stack.lastIndexOf(id);
  if (at >= 0) stack.splice(at, 1);
}

export function isTop(id: string): boolean {
  const { stack } = state();
  return stack[stack.length - 1] === id;
}

// What home `id` shows in place, as of now (wide layouts only).
export function rememberPane<Ticket, Pr>(id: string, pane: Pane<Ticket, Pr>) {
  state().panes.set(id, pane);
}

export function recallPane<Ticket, Pr>(id: string): Pane<Ticket, Pr> | null {
  return (state().panes.get(id) as Pane<Ticket, Pr> | undefined) ?? null;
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
  if (pane.section !== openedOn && pane.section !== "chat" && pane.section !== "navigation") out.push({ kind: "section", section: pane.section });
  if (pane.ticket) out.push({ kind: "ticket", ticket: pane.ticket });
  // The Inbox's pane, when the Inbox is what showed (no ticket or pull request over it).
  else if (pane.section === "inbox" && pane.inbox && !pane.pr) out.push({ kind: "inbox", ticket: pane.inbox });
  if (pane.pr) out.push({ kind: "pr", pr: pane.pr });
  return out;
}

// Mounts within this long of a flip are the flip's own (Paseo draws the other layout at once).
export const FLIP_MOUNT_MS = 1500;
