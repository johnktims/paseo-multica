// A chat message of yours still waiting behind the agent's reply: Edit, the up arrow and Cancel, as
// a queued ticket comment has them (shared/queued-comment.ts), and the one quiet line after the up
// arrow. The host does each in one call (chatQueuedRpc).
import type { ChatMessage, ChatQueuedOutcome } from "./contracts.ts";

export interface QueuedChatActions {
  // Into the reply in flight now, the one the page shows: only where the host can promise that reply
  // and no later one (the next message in line, on a Local connection whose agent can be steered).
  steer: boolean;
  // Its text changed where it waits.
  edit: boolean;
  // Taken back so the agent never gets it.
  cancel: boolean;
  // The last message waiting: sending it again after Cancel puts it back where it was (Undo), and
  // on Multica an edit keeps its place.
  last: boolean;
}

// The actions of each queued message, by its id. `queue` is the chat's answer's (missing on a host
// that can't do them; `queue.steer`: the next message in line can go into the reply in flight).
// Multica sends a changed message again, and can't send files again that way, so a message with
// files can only be cancelled there; and sent again it lands at the end, so on Multica (`local`
// false) only the last message waiting can be edited without moving.
export function queuedChatActions(messages: readonly ChatMessage[], queue: { steer: boolean } | undefined, local = false): Map<string, QueuedChatActions> {
  const actions = new Map<string, QueuedChatActions>();
  if (!queue) return actions;
  const waiting = messages.filter((message) => message.queued && !message.fromAgent);
  waiting.forEach((message, index) => {
    const files = (message.files?.length ?? 0) > 0;
    const last = index === waiting.length - 1;
    actions.set(message.id, { steer: queue.steer && index === 0 && !files, edit: !files && (local || last), cancel: true, last });
  });
  return actions;
}

// The line under the message after the up arrow (or an edit or cancel that found it gone), from what
// the host reported. Null: nothing to say (withdrawn has its Undo row; edited shows the new text).
export function queuedChatNote(outcome: ChatQueuedOutcome, agentName: string): string | null {
  switch (outcome) {
    case "steered":
      return "Added to the current reply";
    case "queued":
    case "ended":
      return `The reply ended first; ${agentName} answers this in a reply of its own`;
    case "unsupported":
      return `This reply can't take added messages; ${agentName} answers this after it`;
    case "started":
      return `${agentName} has already started on this`;
    case "gone":
      return "This message isn't waiting any more";
    case "later":
      return "A newer message arrived, so this can't be changed in place";
    case "moved":
      return "Edited. A message sent meanwhile now comes before it";
    case "edited":
    case "withdrawn":
    case "unsent":
      return null;
  }
}

// A message sent with a page in view starts with that page's mention line(s) (issue #156). Edit
// changes the words after it and keeps the page: [the mention lines, the rest].
const LEADING_MENTIONS = /^(?:\s*\[(?:\\.|[^\]\\])*\]\(mention:\/\/[^)]*\)[ \t]*\n)+\s*/;

export function splitPage(text: string): [string, string] {
  const page = LEADING_MENTIONS.exec(text)?.[0] ?? "";
  return [page, text.slice(page.length)];
}
