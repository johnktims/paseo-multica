// Posting a comment from the device's outbox (client/outbox.ts) at most once, whatever happens to
// the answer. Pure parts here, so they are tested; handlers.ts runs the CLI.
//
// Multica keeps an idempotency key per comment (`issue comment add --idempotency-key`, kept for
// seven days): posting again with the same key returns the comment already posted and starts no
// agent. Each outbox entry's id is its key, so a retry after a timeout, a lost connection or an app
// reload is safe. A CLI from before the flag refuses it; then the handler posts without a key, and
// on a retry first looks for the comment among the ticket's comments (same author, parent and text,
// written since the entry was queued).

// Comments are capped by Multica at 65,536 characters.
export const COMMENT_LIMIT = 65_536;
// Longer than a healthy `issue comment add` (tens of milliseconds) by far, and shorter than the
// daemon's 30 s limit on a plugin call, so the reason reaches the device instead of a bare timeout.
export const COMMENT_TIMEOUT_MS = 20_000;

export function idempotencyKey(clientId: string): string {
  return `paseo-${clientId}`;
}

// The CLI said it doesn't know the flag (a release before idempotency keys).
export function keyUnsupported(message: string): boolean {
  return /idempotency-key/.test(message) && /unknown flag|unknown option|flag provided but not defined/i.test(message);
}

// What the CLI writes to stderr when the key had already been used.
export function replayed(stderr: string): boolean {
  return /already posted/i.test(stderr);
}

export interface PostedComment {
  id: string;
  parent_id: string | null;
  created_at: string;
  author_type: string;
  author_id: string;
  content: string;
}

// The comment an earlier attempt of this entry posted, when one did. Multica stores the text as sent
// apart from surrounding whitespace, so that is ignored; timestamps are compared with a minute of
// slack for clocks that differ.
export function findEarlier(comments: PostedComment[], want: { userId: string; parentId: string | null; content: string; since: string | undefined }): PostedComment | null {
  const since = want.since ? Date.parse(want.since) - 60_000 : Number.NEGATIVE_INFINITY;
  const text = want.content.trim();
  return (
    comments.find(
      (comment) =>
        comment.author_type === "member" &&
        comment.author_id === want.userId &&
        (comment.parent_id ?? null) === want.parentId &&
        comment.content.trim() === text &&
        Date.parse(comment.created_at) >= since,
    ) ?? null
  );
}

// The message for a send that failed, saying whether it may have been posted.
export function failureMessage(error: Error, timedOut: boolean): string {
  if (timedOut) return `Multica didn't answer within ${COMMENT_TIMEOUT_MS / 1000} seconds. It may have been posted; Retry won't post it twice.`;
  return error.message;
}

// Each attached file's name in the folder the CLI uploads from: unique, so two "image.png" pastes
// don't overwrite each other ("image.png", "image-2.png").
export function attachmentNames(names: readonly string[]): string[] {
  const used = new Set<string>();
  return names.map((name) => {
    const dot = name.lastIndexOf(".");
    const [base, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
    let candidate = name;
    for (let n = 2; used.has(candidate.toLowerCase()); n++) candidate = `${base}-${n}${ext}`;
    used.add(candidate.toLowerCase());
    return candidate;
  });
}

// A comment or message with images and no text: Multica wants some text, so the images are placed
// in it (the CLI rewrites a local path to the uploaded file; chat gets the upload's address).
export function imageOnlyBody(images: readonly { name: string; url: string }[]): string {
  return images.map((image) => `![${image.name.replace(/[[\]\\]/g, "")}](${image.url})`).join("\n\n");
}
