import assert from "node:assert/strict";
import { test } from "node:test";
import { noteOwnHost, registerInstallation, subscribeLinks, transportFor } from "./host-links.ts";

test("a screen's own host is callable as soon as the screen notes it, before hosts.list() answers (issue #135)", async () => {
  const client = { rpc: async () => null, subscribe: () => () => {}, paseo: { hosts: { list: () => new Promise(() => {}) } } };
  const stop = registerInstallation(client as never);
  let heard = 0;
  const unsubscribe = subscribeLinks(() => (heard += 1));
  assert.equal(transportFor("host-1"), null);
  noteOwnHost("host-1");
  assert.notEqual(transportFor("host-1"), null, "usable in the same render");
  assert.equal(heard, 0, "listeners are not called during the render");
  await Promise.resolve();
  assert.equal(heard, 1);
  unsubscribe();
  stop();
});
