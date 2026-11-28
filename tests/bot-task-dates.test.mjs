import test from "node:test";
import assert from "node:assert/strict";
import { displayDueDate, moscowToday, parseChatDate, quickDueDate } from "../lib/bot-task-dates.ts";

test("Moscow day changes at 21:00 UTC", () => {
  assert.equal(moscowToday(new Date("2026-11-28T20:59:00Z")), "2026-11-28");
  assert.equal(moscowToday(new Date("2026-11-28T21:00:00Z")), "2026-11-29");
});

test("chat date shortcuts use the Moscow calendar", () => {
  const now = new Date("2026-11-28T21:30:00Z");
  assert.equal(quickDueDate("today", now), "2026-11-29");
  assert.equal(quickDueDate("tomorrow", now), "2026-11-30");
  assert.equal(quickDueDate("after", now), "2026-12-01");
  assert.equal(quickDueDate("week", now), "2026-12-06");
  assert.equal(quickDueDate("none", now), null);
});

test("month shortcut clamps the day to the last day of the next month", () => {
  assert.equal(quickDueDate("month", new Date("2027-01-31T12:00:00Z")), "2027-02-28");
  assert.equal(quickDueDate("month", new Date("2028-01-31T12:00:00Z")), "2028-02-29");
});

test("typed dates accept valid formats and roll an omitted year forward", () => {
  const now = new Date("2026-11-28T12:00:00Z");
  assert.equal(parseChatDate("14.12", now), "2026-12-14");
  assert.equal(parseChatDate("1/1", now), "2027-01-01");
  assert.equal(parseChatDate("2027-03-01", now), "2027-03-01");
  assert.equal(parseChatDate("01.03.2027", now), "2027-03-01");
});

test("typed dates reject impossible and explicitly past dates", () => {
  const now = new Date("2026-11-28T12:00:00Z");
  for (const input of ["31.11", "29.02.2027", "2026-02-30", "01.01.2026", "завтра", "", "99.99"]) {
    assert.equal(parseChatDate(input, now), null, input);
  }
});

test("confirmation displays the chosen date or no deadline", () => {
  assert.equal(displayDueDate("2026-12-14"), "14 декабря 2026 г.");
  assert.equal(displayDueDate(null), "без срока");
});
