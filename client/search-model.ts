// Search (issue #61), the parts without React: what counts as a query, how each host's answers merge
// into one list, which answers are stale, the recents, the client-side matches (projects, agents,
// pull requests) and moving the highlight. Pure, so it is tested.
import { RECENT_LIMIT, type AgentSummary, type PrListRow, type RecentTicket, type SearchHit, type SearchSettings, type Tree } from "../shared/contracts.ts";

export const DEBOUNCE_MS = 250;
export const MIN_CHARS = 2;
// Rows per host at first, and what "Show more" adds (the server caps a search at 50).
export const FIRST_PAGE = 10;
export const MORE_PAGE = 20;
export const MAX_PAGE = 50;
// Client-side matches shown per kind.
export const LOCAL_LIMIT = 4;

// A ticket key ("LUM-12", any prefix) or a bare number ("12", "#12"): the CLI matches the ticket
// with that number.
export function keyPattern(text: string): { prefix: string | null; number: number } | null {
  const match = /^(?:([A-Za-z][A-Za-z0-9]*)-|#)?(\d+)$/.exec(text.trim());
  return match ? { prefix: match[1]?.toUpperCase() ?? null, number: Number(match[2]) } : null;
}

// The query to send for what is typed, or null while it is too short: two characters, or one when
// it is a whole key or number ("7"). A leading "#" is dropped (the CLI takes the number).
export function searchTerm(text: string): string | null {
  const trimmed = text.trim().replace(/\s+/g, " ");
  if (!trimmed) return null;
  const key = keyPattern(trimmed);
  if (key) return key.prefix ? `${key.prefix}-${key.number}` : String(key.number);
  return trimmed.length >= MIN_CHARS ? trimmed.slice(0, 200) : null;
}

// The hit is the ticket the query names: its key, or its number for a bare number.
export function isExactKey(hit: Pick<SearchHit, "identifier" | "number">, term: string): boolean {
  const key = keyPattern(term);
  if (!key) return false;
  if (key.prefix) return hit.identifier.toUpperCase() === `${key.prefix}-${key.number}`;
  const number = hit.number ?? Number(/-(\d+)$/.exec(hit.identifier)?.[1] ?? NaN);
  return number === key.number;
}

// One host's (and connection's) answer, tagged with the query it answered.
export interface HostAnswer {
  source: string;
  term: string;
  hits: SearchHit[];
}

export interface MergedHit {
  source: string;
  hit: SearchHit;
  exact: boolean;
}

// An answer for an earlier query (still on screen while the new one runs, or arriving late) never
// mixes into the current one's list.
export function isFresh(answer: { term: string } | null | undefined, term: string | null): boolean {
  return Boolean(answer && term !== null && answer.term === term);
}

function time(value: string | null | undefined): number {
  const parsed = value ? Date.parse(value) : NaN;
  return Number.isNaN(parsed) ? 0 : parsed;
}

// An answer for an earlier query that the typed text extends ("ret" then "retry"), cut down to the
// hits that still match, so the list follows each key at once and the host's own answer replaces it
// when it comes (performance round 3). A hit that matched in its description or a comment, without
// the text to check, stays. Null when the answer is for a query the text doesn't extend, or the text
// names a ticket by key (the host finds that one).
export function narrowAnswer(answer: HostAnswer, typed: string | null): HostAnswer | null {
  if (typed === null) return null;
  if (answer.term === typed) return answer;
  const want = typed.toLowerCase();
  if (keyPattern(typed) || !want.startsWith(answer.term.toLowerCase())) return null;
  const has = (text: string | null | undefined) => Boolean(text && text.toLowerCase().includes(want));
  const hits = answer.hits.filter((hit) => has(hit.title) || has(hit.identifier) || has(hit.snippet) || ((hit.matchSource === "description" || hit.matchSource === "comment") && !hit.snippet));
  return { source: answer.source, term: typed, hits };
}

// One list from every host's answer: tickets the query names by key first (newest first), then the
// rest in each host's own order (the CLI ranks them), taking each host's first hit, then each
// host's second and so on, newest first within a round. A host that answers later slots in without
// reordering the others' hits among themselves. Answers for another query are left out.
export function mergeHits(answers: readonly HostAnswer[], term: string | null): MergedHit[] {
  if (term === null) return [];
  const rows: (MergedHit & { rank: number; order: number })[] = [];
  const seen = new Set<string>();
  answers.forEach((answer, order) => {
    if (!isFresh(answer, term)) return;
    answer.hits.forEach((hit, rank) => {
      const id = `${answer.source}\n${hit.id}`;
      if (seen.has(id)) return;
      seen.add(id);
      rows.push({ source: answer.source, hit, exact: isExactKey(hit, term), rank, order });
    });
  });
  rows.sort(
    (a, b) =>
      Number(b.exact) - Number(a.exact) ||
      (a.exact ? 0 : a.rank - b.rank) ||
      time(b.hit.updatedAt) - time(a.hit.updatedAt) ||
      a.order - b.order ||
      a.rank - b.rank,
  );
  return rows.map(({ source, hit, exact }) => ({ source, hit, exact }));
}

// Done and cancelled tickets. Search always includes them, as Multica's own search does (its command
// palette and its mobile search ask the server with include_closed), and lists them under "Closed"
// after the open ones (issue #154), each host's order kept.
const CLOSED = new Set(["done", "cancelled"]);

export function isClosedHit(hit: Pick<SearchHit, "statusCategory">): boolean {
  return CLOSED.has(hit.statusCategory);
}

// The merged list in the screen's three parts: the tickets the query names by key (open or closed),
// the other open tickets, then the other closed ones.
export function splitHits(rows: readonly MergedHit[]): { exact: MergedHit[]; open: MergedHit[]; closed: MergedHit[] } {
  const exact: MergedHit[] = [];
  const open: MergedHit[] = [];
  const closed: MergedHit[] = [];
  for (const row of rows) (row.exact ? exact : isClosedHit(row.hit) ? closed : open).push(row);
  return { exact, open, closed };
}

// Where the hit matched, in words, when it wasn't the title.
export function matchLabel(source: string | null | undefined): string | null {
  if (source === "description") return "in the description";
  if (source === "comment") return "in a comment";
  return null;
}

// --- Recents ---------------------------------------------------------------------------------------

export function addRecentQuery(queries: readonly string[], text: string, limit = RECENT_LIMIT): string[] {
  const query = text.trim().replace(/\s+/g, " ");
  if (!query) return [...queries];
  return [query, ...queries.filter((item) => item.toLowerCase() !== query.toLowerCase())].slice(0, limit);
}

export function addRecentTicket(tickets: readonly RecentTicket[], ticket: RecentTicket, limit = RECENT_LIMIT): RecentTicket[] {
  return [ticket, ...tickets.filter((item) => !(item.source === ticket.source && item.issueId === ticket.issueId))].slice(0, limit);
}

export function clearRecents(settings: SearchSettings): SearchSettings {
  return { ...settings, queries: [], tickets: [] };
}

// --- Client-side matches ---------------------------------------------------------------------------

// How well `text` matches: the whole of it, its start, a word's start, anywhere. Null: no match.
export function textScore(term: string, text: string | null | undefined): number | null {
  if (!text) return null;
  const needle = term.toLowerCase();
  const hay = text.toLowerCase();
  if (hay === needle) return 4;
  if (hay.startsWith(needle)) return 3;
  const at = hay.indexOf(needle);
  if (at < 0) return null;
  return /[a-z0-9]/i.test(hay[at - 1] ?? "") ? 1 : 2;
}

function best(term: string, texts: (string | null | undefined)[]): number | null {
  const scores = texts.map((text) => textScore(term, text)).filter((score): score is number => score !== null);
  return scores.length ? Math.max(...scores) : null;
}

function top<T>(items: { item: T; score: number; name: string }[], limit: number): T[] {
  return items
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
    .slice(0, limit)
    .map((entry) => entry.item);
}

export interface ProjectMatch {
  source: string;
  id: string;
  title: string;
  issueCount: number;
}

export function matchProjects(trees: readonly { source: string; tree: Tree | undefined }[], term: string, limit = LOCAL_LIMIT): ProjectMatch[] {
  const found: { item: ProjectMatch; score: number; name: string }[] = [];
  for (const { source, tree } of trees) {
    if (!tree) continue;
    for (const project of [...tree.folders.flatMap((folder) => folder.projects), ...tree.unfiled]) {
      const score = textScore(term, project.title);
      if (score !== null) found.push({ item: { source, id: project.id, title: project.title, issueCount: project.issueCount }, score, name: project.title });
    }
  }
  return top(found, limit);
}

export interface AgentMatch {
  source: string;
  agent: AgentSummary;
}

export function matchAgents(lists: readonly { source: string; agents: AgentSummary[] | undefined }[], term: string, limit = LOCAL_LIMIT): AgentMatch[] {
  const found: { item: AgentMatch; score: number; name: string }[] = [];
  for (const { source, agents } of lists) {
    for (const agent of agents ?? []) {
      // A local connection's model rows match by provider too ("Claude" finds Opus and Sonnet).
      const score = textScore(term, agent.name) ?? (agent.group ? textScore(term, `${agent.group} ${agent.name}`) : null);
      if (score !== null) found.push({ item: { source, agent }, score, name: agent.name });
    }
  }
  return top(found, limit);
}

export interface PrMatch {
  source: string;
  row: PrListRow;
}

// Open pull requests by title, repo#number (or just #number), branch or the ticket's key.
export function matchPrs(lists: readonly { source: string; rows: PrListRow[] | undefined }[], term: string, limit = LOCAL_LIMIT): PrMatch[] {
  const found: { item: PrMatch; score: number; name: string }[] = [];
  const number = /^#?(\d+)$/.exec(term.trim())?.[1];
  const seen = new Set<string>();
  for (const { source, rows } of lists) {
    for (const row of rows ?? []) {
      const id = `${source}\n${row.repo}#${row.number}`;
      if (seen.has(id)) continue;
      const short = `${row.repo.split("/").pop()}#${row.number}`;
      const score = number && Number(number) === row.number ? 4 : best(term, [row.title, `${row.repo}#${row.number}`, short, row.branch, row.identifier]);
      if (score === null) continue;
      seen.add(id);
      found.push({ item: { source, row }, score, name: row.title });
    }
  }
  return top(found, limit);
}

// --- Keyboard --------------------------------------------------------------------------------------

// The highlighted row after moving by `delta`, clamped to the list; the first row when none is
// highlighted (or the highlighted one is gone).
export function moveHighlight(keys: readonly string[], current: string | null, delta: number): string | null {
  if (keys.length === 0) return null;
  const at = current === null ? -1 : keys.indexOf(current);
  if (at < 0) return keys[0];
  return keys[Math.min(Math.max(at + delta, 0), keys.length - 1)];
}
