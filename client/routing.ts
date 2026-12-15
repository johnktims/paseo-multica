// Which host's copy of the plugin opens a screen. Pure, so it can be tested without React.
//
// Paseo draws a host picker in the header of every plugin screen, naming the host whose copy of
// the plugin renders it, and `openScreen` opens a screen on the host of the installation that calls
// it. So a ticket, a pull request or a one-host list is opened by its own host's installation,
// through that installation's `openScreen` in the host-links registry (host-links.ts), and the
// picker names the right host. A host whose copy is older has no `openScreen` there: the screen is
// then opened here with `host` in its params, as before, and shows that host's record under this
// host's name.
//
// Every screen opened this way carries `onHost`, the host it was opened on. When Paseo's picker is
// changed, Paseo reopens the same screen with the same params on the picked host, so a screen whose
// `onHost` is not its own host was moved there by the picker. Screens opened by older copies have no
// `onHost`, so they never look moved.
import type { Section } from "./nav-sections.ts";

export const ON_HOST = "onHost";
const BOARD_SOURCE_HOST = "boardSourceHost";

export type ScreenParams = Record<string, string>;

export interface ScreenInput {
  screenId: string;
  params?: ScreenParams;
}

export interface OpenPlan {
  // "here": this installation opens it on its own host. "there": the target host's installation
  // does. "fallback": the target's copy can't, so this one opens it with `host` in the params.
  via: "here" | "there" | "fallback";
  input: ScreenInput;
}

export function planOpen(target: string, here: string, canOpenThere: boolean, input: ScreenInput): OpenPlan {
  const { [ON_HOST]: _previousHost, [BOARD_SOURCE_HOST]: _previousBoardSource, ...params } = input.params ?? {};
  if (target === here) return { via: "here", input: { screenId: input.screenId, params: { ...params, [ON_HOST]: here } } };
  if (canOpenThere) return { via: "there", input: { screenId: input.screenId, params: { ...params, [ON_HOST]: target } } };
  if (input.screenId === "board" && params.section === "board") {
    return { via: "fallback", input: { screenId: input.screenId, params: { ...params, [ON_HOST]: here, [BOARD_SOURCE_HOST]: target } } };
  }
  return { via: "fallback", input: { screenId: input.screenId, params } };
}

// The user changed Paseo's picker on this screen: it was opened on another host than the one it is
// now on.
export function movedByPicker(params: ScreenParams, screenHost: string | null): boolean {
  const on = params[ON_HOST];
  return Boolean(on && screenHost && on !== screenHost);
}

export function boardSourceHost(params: ScreenParams, screenHost: string): string {
  if (params[ON_HOST] === screenHost && params[BOARD_SOURCE_HOST]) return params[BOARD_SOURCE_HOST];
  return screenHost;
}

// The host a section of the Multica screen belongs on. The board shows one host; another section
// shows one host when only one is on, else it is a merged list and stays where it is.
export function sectionHost(section: Section, hosts: { here: string; board: string; shown: readonly string[] }): string {
  if (section === "board") return hosts.board;
  return hosts.shown.length === 1 ? hosts.shown[0] : hosts.here;
}

// What a ticket or pull request screen shows once the picker has moved it to another host: that
// host's equivalent list. An inbox ticket goes to the inbox, a pull request to the pull requests,
// any other ticket to the board.
export function movedSection(screenId: string, params: ScreenParams): Section {
  if (screenId === "pr") return "prs";
  if (screenId === "issue") return params.scope?.startsWith("inbox") ? "inbox" : "board";
  const section = params.section;
  return section === "search" || section === "inbox" || section === "working" || section === "prs" || section === "agents" ? section : "board";
}
