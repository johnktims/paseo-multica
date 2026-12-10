// Multica's own web addresses for a ticket, a comment and a chat (issues #126 and #127). The app's
// address and the workspace's slug come from the host (server/links.ts: the CLI config's `app_url`
// and `workspace list`; never the token); the shapes are the ones Multica's web app puts in its
// address bar and copies with its own "Copy link":
//   ticket   <app>/<workspace slug>/issues/<key>          (the key; the app falls back to the id)
//   comment  <app>/<workspace slug>/issues/<key>#comment-<comment id>
//   chat     <app>/<workspace slug>/chat?session=<chat id>
// Pure, so it is tested and shared by the client and the server.

export interface WebScope {
  appUrl: string | null;
  workspaceSlug: string | null;
}

function base(scope: WebScope): string | null {
  if (!scope.appUrl || !scope.workspaceSlug) return null;
  return `${scope.appUrl.replace(/\/+$/, "")}/${encodeURIComponent(scope.workspaceSlug)}`;
}

export function ticketWebUrl(scope: WebScope, keyOrId: string | null | undefined): string | null {
  const root = base(scope);
  return root && keyOrId ? `${root}/issues/${encodeURIComponent(keyOrId)}` : null;
}

export function commentWebUrl(scope: WebScope, keyOrId: string | null | undefined, commentId: string): string | null {
  const ticket = ticketWebUrl(scope, keyOrId);
  return ticket ? `${ticket}#comment-${encodeURIComponent(commentId)}` : null;
}

export function chatWebUrl(scope: WebScope, chatId: string): string | null {
  const root = base(scope);
  return root ? `${root}/chat?session=${encodeURIComponent(chatId)}` : null;
}

// "[LUM-12 Retry timeouts](https://…)", with the brackets in the title escaped.
export function ticketMarkdown(key: string, title: string, url: string): string {
  const text = `${key} ${title}`.replace(/\s+/g, " ").trim().replace(/([\\[\]])/g, "\\$1");
  return `[${text}](${url})`;
}
