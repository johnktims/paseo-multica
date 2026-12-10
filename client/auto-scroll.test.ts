import assert from "node:assert/strict";
import { test } from "node:test";
import { anchorOffset, atChatEnd, begin, cancel, IDLE, mayScroll, OWN_SCROLL_MS, pickAnchor, scrolled, scrollEvent, settle, type Intent } from "./auto-scroll.ts";

const INTENTS: Intent[] = ["initial", "highlight", "send", "reveal"];

// Issue #113: with a reply box open (focused, with text or empty) nothing the page does by itself may
// scroll it. Every trigger asks `mayScroll` for its intent; with none live, all are refused.
test("with no explicit action live, no trigger may scroll the page", () => {
  for (const intent of INTENTS) assert.equal(mayScroll(IDLE, intent, 1_000), false, intent);
});

test("an explicit action may scroll for its own intent only, and only within its window", () => {
  const sent = begin(IDLE, "send", 1_000, 5_000);
  assert.equal(mayScroll(sent, "send", 1_000), true);
  assert.equal(mayScroll(sent, "reveal", 1_000), false);
  assert.equal(mayScroll(sent, "initial", 1_000), false);
  assert.equal(mayScroll(sent, "send", 6_001), false, "never laid out: gone after its cap");
});

test("once the target is laid out, later layouts may correct the scroll for a moment only", () => {
  const laidOut = settle(begin(IDLE, "send", 0, 5_000), 100, 800);
  assert.equal(mayScroll(laidOut, "send", 900), true, "a re-layout within 800 ms (the composer emptying)");
  assert.equal(mayScroll(laidOut, "send", 901), false, "a live refresh, a row growing, a keystroke later on");
  // Settling again (a second layout of the same comment) does not extend the window.
  assert.deepEqual(settle(laidOut, 800, 800), laidOut);
});

test("a user scroll (wheel, drag, keys) cancels a pending automatic scroll at once", () => {
  for (const intent of INTENTS) {
    const live = begin(IDLE, intent, 0, 10_000);
    const { state, user } = scrollEvent(live, 10);
    assert.equal(user, true);
    assert.equal(mayScroll(state, intent, 11), false, intent);
    assert.equal(mayScroll(cancel(live), intent, 11), false, `${intent} (drag)`);
  }
});

test("the page's own scroll events are not the user's, and do not cancel", () => {
  const live = scrolled(begin(IDLE, "initial", 0, 1_500), 100, false);
  const own = scrollEvent(live, 100 + OWN_SCROLL_MS.instant);
  assert.equal(own.user, false);
  assert.equal(mayScroll(own.state, "initial", 300), true);
  const animated = scrolled(IDLE, 0, true);
  assert.equal(scrollEvent(animated, OWN_SCROLL_MS.animated).user, false);
  assert.equal(scrollEvent(animated, OWN_SCROLL_MS.animated + 1).user, true);
});

// The keyboard helper (client/keyboard.tsx): focusing a reply box brings it out from under the
// keyboard once; then the scroll view's own layout changes (Jump to latest appearing as you scroll
// up), the keyboard changing size and the box growing find nothing to act on.
test("a focus's reveal follows the keyboard opening, then is gone", () => {
  const focused = begin(IDLE, "reveal", 0, 1_000);
  assert.equal(mayScroll(focused, "reveal", 50), true, "the first look");
  assert.equal(mayScroll(focused, "reveal", 600), true, "the look after the keyboard settles");
  assert.equal(mayScroll(focused, "reveal", 1_001), false, "a later layout or keyboard change");
  const scrolledAway = scrollEvent(focused, 400).state;
  assert.equal(mayScroll(scrolledAway, "reveal", 401), false, "scrolling up while it opens");
  assert.equal(mayScroll(cancel(focused), "reveal", 60), false, "blurred");
});

test("the item across the top edge of the view is the one kept still", () => {
  const spans = new Map([
    ["a", { top: 100, bottom: 300 }],
    ["b", { top: 312, bottom: 700 }],
    ["c", { top: 712, bottom: 900 }],
  ]);
  assert.deepEqual(pickAnchor(spans, 400), { id: "b", offset: -88 });
  assert.equal(pickAnchor(spans, 0), null, "the top of the page");
  assert.equal(pickAnchor(spans, 305), null, "between items: what changes is in view");
});

test("content growing above what you read moves the page by as much, and only then", () => {
  const anchor = { offset: -88 };
  // A reply arrived in a thread above: the item now starts 120 lower.
  assert.equal(anchorOffset(anchor, { top: 432, y: 400 }), 520);
  // Something above shrank.
  assert.equal(anchorOffset(anchor, { top: 262, y: 400 }), 350);
  // Nothing above changed (it grew below the top edge), or the browser anchored it already.
  assert.equal(anchorOffset(anchor, { top: 312, y: 400 }), null);
  assert.equal(anchorOffset(anchor, { top: 432, y: 520 }), null);
});

test("a chat follows its newest message only while you are at its end", () => {
  assert.equal(atChatEnd({ atEnd: true, y: 1000 }, { y: 1000, distance: 0 }), true);
  assert.equal(atChatEnd({ atEnd: true, y: 1000 }, { y: 990, distance: 10 }), false, "a short scroll up, still near the end");
  assert.equal(atChatEnd({ atEnd: false, y: 990 }, { y: 990, distance: 30 }), false, "content changed under you: still away");
  assert.equal(atChatEnd({ atEnd: false, y: 400 }, { y: 980, distance: 20 }), true, "scrolled back down to near the end");
  assert.equal(atChatEnd({ atEnd: false, y: 400 }, { y: 400, distance: 600 }), false);
  assert.equal(atChatEnd({ atEnd: false, y: 400 }, { y: 300, distance: 0 }), true, "content shrank and clamped you to the end");
});
