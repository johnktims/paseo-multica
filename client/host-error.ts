// Words for a failed call to a host. When the host itself can't be reached, say so in plain words
// instead of the transport's own message; any other error keeps its raw message.
const OFFLINE = /transport (is )?not connected|not connected|econnrefused|econnreset|enotfound|etimedout|network (request )?failed|failed to fetch|socket hang up|host (is )?(offline|unreachable)|websocket (is )?(closed|not open)/i;

export function isOfflineError(message: string): boolean {
  return OFFLINE.test(message);
}

export function hostErrorMessage(message: string, hostLabel?: string | null): string {
  if (!isOfflineError(message)) return message;
  return `Can't reach ${hostLabel || "the host"}. Showing what it last sent.`;
}
