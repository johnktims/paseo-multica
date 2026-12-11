import assert from "node:assert/strict";
import { test } from "node:test";

// Local times below are in this zone (each test file runs in its own process).
process.env.TZ = "America/Denver";

const { nearestPreset, parseClock, pickedTime, pickProblem, rfc3339, snoozeChoices, snoozeEnd, whenText } = await import("./snooze-times.ts");

const pad = (value: number) => String(value).padStart(2, "0");
const format = {
  time: (date: Date) => `${pad(date.getHours())}:${pad(date.getMinutes())}`,
  weekday: (date: Date) => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][date.getDay()],
  date: (date: Date) => `${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][date.getMonth()]} ${date.getDate()}`,
};
const local = (text: string) => new Date(text);

test("each choice says when the ticket comes back", () => {
  // Thursday afternoon.
  const now = local("2026-12-10T15:12:00");
  const choices = snoozeChoices(now, format);
  assert.deepEqual(
    choices.map((choice) => `${choice.label} · ${choice.when}`),
    ["1 hour · 16:12", "3 hours · 18:12", "1 day · Tomorrow, 15:12", "3 days · Sun, 15:12", "1 week · Thu, Dec 17, 15:12"],
  );
});

test("a day or more chosen at night comes back at 9:00; hours don't", () => {
  const late = local("2026-12-10T23:30:00");
  assert.equal(whenText(snoozeEnd("1d", late), late, format), "Tomorrow, 09:00");
  assert.equal(whenText(snoozeEnd("1h", late), late, format), "Tomorrow, 00:30");
  const early = local("2026-12-11T05:59:00");
  assert.equal(whenText(snoozeEnd("1d", early), early, format), "Tomorrow, 09:00");
  assert.equal(whenText(snoozeEnd("3d", early), early, format), "Mon, 09:00");
  const morning = local("2026-12-11T06:00:00");
  assert.equal(whenText(snoozeEnd("1d", morning), morning, format), "Tomorrow, 06:00");
});

test("a day is a calendar day across a clock change", () => {
  // The clocks go back on 2026-11-01 in Denver.
  const now = local("2026-10-31T15:00:00");
  assert.equal(format.time(snoozeEnd("1d", now)), "15:00");
});

test("parseClock reads 24-hour and AM/PM times", () => {
  assert.deepEqual(parseClock("9"), { hours: 9, minutes: 0 });
  assert.deepEqual(parseClock("09:30"), { hours: 9, minutes: 30 });
  assert.deepEqual(parseClock("17:05"), { hours: 17, minutes: 5 });
  assert.deepEqual(parseClock("5pm"), { hours: 17, minutes: 0 });
  assert.deepEqual(parseClock("5:30 PM"), { hours: 17, minutes: 30 });
  assert.deepEqual(parseClock("12am"), { hours: 0, minutes: 0 });
  assert.deepEqual(parseClock("12 pm"), { hours: 12, minutes: 0 });
  for (const bad of ["", "24:00", "9:75", "13pm", "noon", "9:3"]) assert.equal(parseClock(bad), null, bad);
});

test("a picked time must be in the future and within a year", () => {
  const now = local("2026-12-10T15:12:00");
  const at = pickedTime(now, 1, { hours: 9, minutes: 0 });
  assert.equal(whenText(at, now, format), "Tomorrow, 09:00");
  assert.equal(pickProblem(at, now), null);
  assert.equal(pickProblem(pickedTime(now, 0, { hours: 9, minutes: 0 }), now), "That time has passed");
  assert.equal(pickProblem(pickedTime(now, 366, { hours: 9, minutes: 0 }), now), "Pick a time within a year");
  assert.match(pickProblem(null, now) ?? "", /Enter a time/);
  // Sent in UTC, to the second.
  assert.equal(rfc3339(at), "2026-12-11T16:00:00Z");
});

test("nearestPreset: what an older host gets for a picked time", () => {
  const now = local("2026-12-10T15:12:00");
  assert.equal(nearestPreset(pickedTime(now, 1, { hours: 9, minutes: 0 }), now), "1d");
  assert.equal(nearestPreset(new Date(now.getTime() + 2 * 3_600_000), now), "1h");
  assert.equal(nearestPreset(pickedTime(now, 30, { hours: 9, minutes: 0 }), now), "1w");
});
