import { fuzzyScore } from "./fuzzy.ts";

interface Agent {
  id: string;
  name: string;
}

const TRAILING_MENTION = /(^|\s)@([^\s@]*)$/;

export function mentionLink(agent: Agent): string {
  return `[@${agent.name}](mention://agent/${agent.id}) `;
}

export function mentionQuery(draft: string): string | null {
  return TRAILING_MENTION.exec(draft)?.[2] ?? null;
}

export function mentionSuggestions<T extends Agent>(agents: T[], query: string): T[] {
  if (!query) return agents;
  return agents
    .map((agent) => ({ agent, score: fuzzyScore(query, agent.name) }))
    .filter((entry): entry is { agent: T; score: number } => entry.score !== null)
    .sort((a, b) => b.score - a.score || a.agent.name.localeCompare(b.agent.name))
    .map((entry) => entry.agent);
}

export function applyMention(draft: string, agent: Agent): string {
  return draft.replace(TRAILING_MENTION, (_match, lead: string) => `${lead}${mentionLink(agent)}`);
}
