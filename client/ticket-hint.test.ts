import assert from "node:assert/strict";
import { test } from "node:test";
import { rememberTicketHint, ticketHint } from "./ticket-hint.ts";

test("a remembered key and title come back, merged, and empty hints are ignored", () => {
  rememberTicketHint("a", { identifier: "LUM-1" });
  rememberTicketHint("a", { title: "Retry timeouts" });
  rememberTicketHint("b", {});
  assert.deepEqual(ticketHint("a"), { identifier: "LUM-1", title: "Retry timeouts" });
  assert.equal(ticketHint("b"), undefined);
});
