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

// ---- the comment box's text (issue #153) -----------------------------------------------------------
// The draft, the outbox and what is sent keep Multica's mention syntax, `[@Name](mention://agent/<id>)`.
// The box shows each mention as "@Name" (a TextInput can't style a range, so no chip inside it), and
// an edit to the shown text is mapped back: text typed or deleted around a mention keeps it, a
// deletion that touches it removes the whole mention, and typing inside one turns it into plain text.

// A name may hold brackets ("[beta] Helper"): it runs to the first "](mention://agent/", and never
// across another "[@".
const MENTION_LINK = /\[@((?:(?!\[@)[^\n])*?)\]\(mention:\/\/agent\/([^)\s]+)\)/g;

interface Span {
  // Where "@Name" sits in the shown text.
  start: number;
  end: number;
  // The Markdown it stands for.
  link: string;
}

// The shown text and where each mention is in it.
export function mentionDisplay(text: string): { text: string; spans: Span[] } {
  const spans: Span[] = [];
  let shown = "";
  let from = 0;
  for (const match of text.matchAll(MENTION_LINK)) {
    shown += text.slice(from, match.index);
    const label = `@${match[1]}`;
    spans.push({ start: shown.length, end: shown.length + label.length, link: match[0] });
    shown += label;
    from = match.index! + match[0].length;
  }
  return { text: shown + text.slice(from), spans };
}

// The stored text for a stretch [from, to) of the shown text; a mention inside it keeps its link,
// one in `plain` becomes the text it shows.
function storedRange(shown: string, spans: Span[], from: number, to: number, plain: Set<Span>): string {
  let out = "";
  let at = from;
  for (const span of spans) {
    if (span.end <= from || span.start >= to) continue;
    out += shown.slice(at, Math.max(at, span.start));
    out += plain.has(span) || span.start < from || span.end > to ? shown.slice(Math.max(span.start, from), Math.min(span.end, to)) : span.link;
    at = Math.min(span.end, to);
  }
  return out + shown.slice(at, to);
}

// The stored text after the box changed from `stored`'s shown text to `next`; `caret` is where the
// cursor goes when the change was widened to a whole mention (else null: the box keeps its own).
export function mentionEdit(stored: string, next: string): { text: string; caret: number | null } {
  const { text: shown, spans } = mentionDisplay(stored);
  if (next === shown) return { text: stored, caret: null };
  let prefix = 0;
  while (prefix < shown.length && prefix < next.length && shown[prefix] === next[prefix]) prefix++;
  let suffix = 0;
  while (suffix < shown.length - prefix && suffix < next.length - prefix && shown[shown.length - 1 - suffix] === next[next.length - 1 - suffix]) suffix++;
  let from = prefix;
  let to = shown.length - suffix;
  const inserted = next.slice(prefix, next.length - suffix);
  const plain = new Set<Span>();
  let widened = false;
  if (to > from) {
    // A deletion (or a replacement) that touches a mention takes all of it.
    for (const span of spans) {
      if (span.start < to && span.end > from && (span.start < from || span.end > to)) {
        from = Math.min(from, span.start);
        to = Math.max(to, span.end);
        widened = true;
      }
    }
  } else {
    // Typing inside a mention leaves its text, no longer a mention.
    for (const span of spans) if (span.start < from && from < span.end) plain.add(span);
  }
  const before = storedRange(shown, spans, 0, from, plain);
  const text = before + inserted + storedRange(shown, spans, to, shown.length, plain);
  return { text, caret: widened ? mentionDisplay(before + inserted).text.length : null };
}
