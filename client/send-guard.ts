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
