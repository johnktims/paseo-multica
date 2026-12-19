// Where New issue can create a ticket (issue #190): every host with this plugin and each of its
// connections, whether the navigation shows it or not. Pure, so it is tested.
import { DEFAULT_CONNECTION_ID } from "../shared/contracts.ts";
import { MIN_LINK_PROTOCOL, type ConnectionChoice, type HostButton } from "./host-selection.ts";
import { sourceKey } from "./source-key.ts";
import type { Source } from "./source-key.ts";

export interface TargetOption {
  key: string;
  source: Source;
  hostLabel: string;
  // The connection's own name, when the host has several (or this isn't its default one).
  connectionLabel: string | null;
  disabled: boolean;
  // Why a disabled option can't be picked.
  reason: string | null;
  // An older plugin on that host: its default Multica only.
  older: boolean;
}

export interface TargetInput {
  buttons: readonly HostButton[];
  // A usable host's connections (the default first), as far as they are known.
  connections(hostId: string): readonly ConnectionChoice[];
  // The cross-host link protocol the host's plugin registered, or null.
  protocolOf(hostId: string): number | null;
}

const asSource = (hostId: string, connection: string): Source => ({ hostId, connection: connection === DEFAULT_CONNECTION_ID ? null : connection });

export function targetOptions({ buttons, connections, protocolOf }: TargetInput): TargetOption[] {
  const options: TargetOption[] = [];
  for (const button of buttons) {
    const protocol = protocolOf(button.id);
    // A host whose plugin is older than connections still creates in its default Multica.
    const older = button.dot === "unavailable" && protocol !== null && protocol < MIN_LINK_PROTOCOL;
    if (!button.usable && !older) {
      options.push({ key: sourceKey({ hostId: button.id, connection: null }), source: { hostId: button.id, connection: null }, hostLabel: button.label, connectionLabel: null, disabled: true, reason: button.reason, older: false });
      continue;
    }
    const list = older ? [] : connections(button.id);
    if (list.length <= 1) {
      options.push({ key: sourceKey({ hostId: button.id, connection: null }), source: { hostId: button.id, connection: null }, hostLabel: button.label, connectionLabel: list.length === 1 && list[0]!.id !== DEFAULT_CONNECTION_ID ? list[0]!.label : null, disabled: false, reason: null, older });
      continue;
    }
    for (const item of list) {
      const source = asSource(button.id, item.id);
      options.push({ key: sourceKey(source), source, hostLabel: button.label, connectionLabel: item.label, disabled: false, reason: null, older: false });
    }
  }
  return options;
}

// The field is hidden when there is one place to create.
export function needsTargetField(options: readonly TargetOption[]): boolean {
  return options.length > 1;
}

// Where the form starts: the host it was opened from (a column's board, a chat's host), else the one
// used last on this device, else the first that can be used. A remembered or given target that is
// gone or unusable is skipped.
export function defaultTarget(options: readonly TargetOption[], origin: Source | null, last: string | null): string | null {
  const usable = (key: string | null) => (key ? options.find((option) => option.key === key && !option.disabled)?.key : undefined);
  if (origin) {
    const exact = usable(sourceKey(origin));
    if (exact) return exact;
    // The origin's connection isn't listed (not loaded yet): its host's first usable one.
    const sameHost = options.find((option) => option.source.hostId === origin.hostId && !option.disabled);
    if (sameHost) return sameHost.key;
  }
  return usable(last) ?? options.find((option) => !option.disabled)?.key ?? null;
}

// A value of the workspace the form left, looked up by its name in the one it moves to: kept only when
// the same name exists there. Names are compared without case or surrounding space.
export function carryByName(name: string | null | undefined, choices: readonly { id: string; name: string }[]): string | null {
  if (!name) return null;
  const wanted = name.trim().toLowerCase();
  return choices.find((choice) => choice.name.trim().toLowerCase() === wanted)?.id ?? null;
}

export interface AssigneeIdentity {
  name: string;
  group?: string;
}

export function carryAssignee(wanted: AssigneeIdentity, choices: readonly (AssigneeIdentity & { id: string })[]): string | null {
  const normalize = (value: string | undefined) => value?.trim().toLowerCase() ?? "";
  const group = normalize(wanted.group);
  return carryByName(wanted.name, choices.filter((choice) => normalize(choice.group) === group));
}

export interface Carried {
  field: "project" | "assignee" | "agent";
  name: string;
}

// The quiet note for what didn't come along.
export function carryNote(destination: string, cleared: readonly Carried[]): string | null {
  if (cleared.length === 0) return null;
  const parts = cleared.map((item) => `${item.field} "${item.name}"`);
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0]!;
  return `${destination} has no ${list}, so ${cleared.length > 1 ? "they were" : "it was"} cleared.`;
}
