// One send at a time from a comment box. A key shortcut can fire twice before React re-renders
// with the mutation's pending flag, so the flag alone lets a second post through; this is set and
// read synchronously. Pure, so it is tested.
export class SendGuard {
  private sending = false;

  get busy(): boolean {
    return this.sending;
  }

  // True when the send may start; false while another is in flight.
  start(): boolean {
    if (this.sending) return false;
    this.sending = true;
    return true;
  }

  finish(): void {
    this.sending = false;
  }
}

// One send per key press. A press can reach a comment box twice (Paseo's shortcut and the field's
// own key handler, or a key event and the browser's synthetic one), both in the same task, before
// React re-renders. The first claim wins; the gate reopens on the next task. Pure, so it is tested.
export class KeypressGate {
  private claimed = false;
  private readonly later: (reopen: () => void) => void;

  constructor(later: (reopen: () => void) => void = (reopen) => setTimeout(reopen, 0)) {
    this.later = later;
  }

  claim(): boolean {
    if (this.claimed) return false;
    this.claimed = true;
    this.later(() => (this.claimed = false));
    return true;
  }
}
