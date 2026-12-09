// Live updates for a local (Paseo) connection: while someone watches, read the host's workspaces
// and agents every few seconds and name the tickets whose fields or agents changed. Local reads,
// so polling costs little; no watcher runs for a local connection while nobody watches (it has no
// inbox to push yet).
import type { LocalPaseo } from "../paseo-api.ts";
import { encodeId, TICKET_META } from "../paseo-model.ts";
import { issueTopic, TOPICS } from "./diff.ts";

export const LOCAL_POLL_MS = 5_000;

// One line per ticket: what the board and the ticket page show of it.
export async function localFingerprints(paseo: LocalPaseo): Promise<Map<string, string>> {
  const [workspaces, agents] = await Promise.all([paseo.workspaces.list({ page: { limit: 500 } }), paseo.agents.list({ page: { limit: 500 } })]);
  const lines = new Map<string, string>();
  for (const workspace of workspaces.entries) {
    lines.set(encodeId(workspace.id), JSON.stringify([workspace.title ?? workspace.name, workspace.status, workspace.labels ?? [], workspace.metadata?.[TICKET_META] ?? null, workspace.pinnedAt ?? null]));
  }
  for (const { agent } of agents.entries) {
    if (!agent.workspaceId) continue;
    const id = encodeId(agent.workspaceId);
    lines.set(id, `${lines.get(id) ?? ""}|${agent.id}:${agent.status}:${agent.updatedAt}:${agent.archivedAt ?? ""}`);
  }
  return lines;
}

export function changedTopics(previous: Map<string, string>, next: Map<string, string>): string[] {
  const changed = [...new Set([...previous.keys(), ...next.keys()])].filter((id) => previous.get(id) !== next.get(id));
  return changed.length ? [TOPICS.issues, TOPICS.runs, ...changed.map(issueTopic)] : [];
}

export function watchLocal(paseo: LocalPaseo, deliver: (event: { topics: string[]; error?: string | null }) => void, signal: AbortSignal, everyMs = LOCAL_POLL_MS): void {
  let previous: Map<string, string> | null = null;
  let failing: string | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tick = async () => {
    try {
      const next = await localFingerprints(paseo);
      if (signal.aborted) return;
      if (failing) deliver({ topics: [], error: (failing = null) });
      if (previous) {
        const topics = changedTopics(previous, next);
        if (topics.length) deliver({ topics });
      }
      previous = next;
    } catch (error) {
      const message = (error as Error).message;
      if (!signal.aborted && message !== failing) deliver({ topics: [], error: (failing = message) });
    }
    if (!signal.aborted) timer = setTimeout(tick, everyMs);
  };
  signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
  void tick();
}
