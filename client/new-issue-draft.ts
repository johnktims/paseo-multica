// The New issue form kept outside its component (issue #186). Rotating a phone can flip
// `layout.compact`; Paseo then draws the other layout's tree and every component of this plugin
// mounts afresh, taking the form's open flag and its fields with it. So both live in drafts.ts's
// session store: which form is open (per site: the screen's New issue, the board's column +, a
// chat's Make this a ticket) and what is typed in it (per slot: the site plus what it was opened
// for). Closing the form keeps its fields, so New issue offers the unsent draft back; Create and
// Discard clear them. Kept for the app session only, like the comment drafts.
import { useEffect, useRef, useSyncExternalStore } from "react";
import { readDraft, watchDraft, writeDraft } from "./drafts.ts";
import type { AssigneeIdentity } from "./create-target.ts";

export type NewIssueMode = "agent" | "manual";
export type NewIssueFocus = "prompt" | "title" | "description";

export interface NewIssueFields {
  mode?: NewIssueMode;
  agentId?: string | null;
  prompt: string;
  title: string;
  description: string;
  // undefined: not picked yet (the default shows); null: "Unassigned" picked.
  assignee?: string | null;
  priority: string;
  // undefined: the project the form opened for.
  projectId?: string | null;
  another: boolean;
  // The box that last had the cursor, so a remounted form puts it back there.
  focus?: NewIssueFocus;
  // Where the ticket goes (a source key: host and connection), once picked in the form (issue #190).
  target?: string;
  // Right after the target changed: the names of the project, assignee and agent of the workspace the
  // form left, for the new one to look up by name (client/create-target.ts).
  carry?: { project: string | null; assignee: AssigneeIdentity | null; agent: AssigneeIdentity | null };
  // What didn't come along, as a quiet note under the host field.
  note?: string;
}

export const EMPTY_FIELDS: NewIssueFields = { prompt: "", title: "", description: "", priority: "none", another: false };

// What a site stores while its form is open: the slot of its fields, whether the form came back
// with a draft already in it, and whatever the site needs to draw it again (`meta`).
export interface NewIssueOpen<Meta = unknown> {
  slot: string;
  restored: boolean;
  meta: Meta;
  // The instance of the site that draws the form. A site can be mounted twice at once (the chat panel
  // and its expanded copy), and two forms would stack; after a layout flip the owner is gone and the
  // new instance takes over.
  owner?: number;
}

// Whether `id` should draw the form: it owns it, or the owner is no longer mounted and `id` takes over.
export function claimsOpen(open: NewIssueOpen | null | undefined, id: number, alive: ReadonlySet<number>): "owns" | "takes" | "no" {
  if (!open) return "no";
  if (open.owner === id) return "owns";
  return open.owner === undefined || !alive.has(open.owner) ? "takes" : "no";
}

const fieldsKey = (slot: string) => `new-issue:fields:${slot}`;
const openKey = (site: string) => `new-issue:open:${site}`;

export function readNewIssueFields(slot: string): NewIssueFields | undefined {
  return readDraft<NewIssueFields>(fieldsKey(slot));
}

// Whether the user typed anything (a picked project or priority alone is not worth offering back).
export function hasNewIssueContent(fields: NewIssueFields | undefined | null): boolean {
  return Boolean(fields && (fields.prompt.trim() || fields.title.trim() || fields.description.trim()));
}

export function writeNewIssueFields(slot: string, fields: NewIssueFields | null) {
  writeDraft(fieldsKey(slot), fields);
}

export function readNewIssueOpen<Meta>(site: string): NewIssueOpen<Meta> | undefined {
  return readDraft<NewIssueOpen<Meta>>(openKey(site));
}

// Opens the form of `site`; it comes back with what was typed under `slot` before, if anything.
export function openNewIssue<Meta>(site: string, slot: string, meta: Meta, owner?: number) {
  writeDraft(openKey(site), { slot, meta, owner, restored: hasNewIssueContent(readNewIssueFields(slot)) } satisfies NewIssueOpen<Meta>);
}

// Closes the form. What was typed stays for the next New issue unless `discard` (Create, Discard),
// and an untouched form leaves nothing behind.
export function closeNewIssue(site: string, options: { discard?: boolean } = {}) {
  const open = readNewIssueOpen(site);
  writeDraft(openKey(site), null);
  if (!open) return;
  if (options.discard || !hasNewIssueContent(readNewIssueFields(open.slot))) writeNewIssueFields(open.slot, null);
}

const ALIVE = Symbol.for("paseo-plugin-multica.new-issue-alive");
const NEXT_ID = Symbol.for("paseo-plugin-multica.new-issue-next-id");

function nextOwnerId(): number {
  const scope = globalThis as unknown as Record<symbol, number | undefined>;
  return (scope[NEXT_ID] = (scope[NEXT_ID] ?? 0) + 1);
}

function alive(): Set<number> {
  const scope = globalThis as unknown as Record<symbol, Set<number> | undefined>;
  return (scope[ALIVE] ??= new Set());
}

// The open form of `site`, for the one mounted instance that draws it (`mine`).
export function useNewIssueOpen<Meta>(site: string): [NewIssueOpen<Meta> | null, (slot: string, meta: Meta) => void] {
  const id = useRef(0);
  if (!id.current) id.current = nextOwnerId();
  const open = useSyncExternalStore(
    (listener) => watchDraft(openKey(site), listener),
    () => readNewIssueOpen<Meta>(site) ?? null,
    () => null,
  );
  const note = () => {
    const current = readNewIssueOpen(site);
    if (current) writeDraft(openKey(site), { ...current });
  };
  useEffect(() => {
    alive().add(id.current);
    note();
    return () => {
      alive().delete(id.current);
      note();
    };
  }, [site]);
  const claim = claimsOpen(open, id.current, alive());
  useEffect(() => {
    const latest = readNewIssueOpen<Meta>(site);
    if (latest && claimsOpen(latest, id.current, alive()) === "takes") {
      writeDraft(openKey(site), { ...latest, owner: id.current });
    }
  }, [claim, open, site]);
  return [claim === "owns" ? open : null, (slot, meta) => openNewIssue(site, slot, meta, id.current)];
}

// The target picked in the form under `slot`, for the part of the form that draws it.
export function useNewIssueTarget(slot: string): string | undefined {
  return useSyncExternalStore(
    (listener) => watchDraft(fieldsKey(slot), listener),
    () => readNewIssueFields(slot)?.target,
    () => undefined,
  );
}
