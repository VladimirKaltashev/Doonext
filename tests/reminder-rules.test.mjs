import test from "node:test";
import assert from "node:assert/strict";
import { dateOnlyReminderTime, globalReminderTime, isDaytimeInMoscow, isUrgent, matchesReminderScope, reminderIsDue, reminderTime } from "../lib/reminder-rules.ts";

const task = { dueDate: "2026-11-29", dueTime: "20:00", remindMinutes: null, remindAt: null, priority: 2, parentId: null };

test("global reminders use the selected lead time in Moscow", () => {
  assert.deepEqual(globalReminderTime(task, 60), {
    deadline: Date.parse("2026-11-29T17:00:00Z"),
    sendAt: Date.parse("2026-11-29T16:00:00Z"),
  });
  assert.deepEqual(globalReminderTime({ dueDate: "2026-11-29", dueTime: null }, 1440), {
    deadline: Date.parse("2026-11-29T20:59:00Z"),
    sendAt: Date.parse("2026-11-28T20:59:00Z"),
  });
  assert.equal(globalReminderTime({ dueDate: null, dueTime: null }, 60), null);
});

test("date-only tasks remind the previous afternoon in Moscow", () => {
  const dateOnly = { dueDate: "2026-11-29" };
  assert.deepEqual(dateOnlyReminderTime(dateOnly), {
    deadline: Date.parse("2026-11-29T20:59:00Z"),
    sendAt: Date.parse("2026-11-28T12:00:00Z"),
  });
  assert.equal(dateOnlyReminderTime(dateOnly, 840)?.sendAt, Date.parse("2026-11-28T11:00:00Z"));
  assert.equal(dateOnlyReminderTime({ dueDate: null }), null);
  assert.equal(dateOnlyReminderTime(dateOnly, 1440), null);
});

test("date-only catch-up avoids Moscow night hours", () => {
  assert.equal(isDaytimeInMoscow(new Date("2026-11-28T05:59:00Z")), false);
  assert.equal(isDaytimeInMoscow(new Date("2026-11-28T06:00:00Z")), true);
  assert.equal(isDaytimeInMoscow(new Date("2026-11-28T16:59:00Z")), true);
  assert.equal(isDaytimeInMoscow(new Date("2026-11-28T17:00:00Z")), false);
  const window = dateOnlyReminderTime({ dueDate: "2026-11-29" });
  assert.equal(reminderIsDue(window, Date.parse("2026-11-29T06:00:00Z"), true), true);
});

test("legacy exact reminders take precedence over a task lead time", () => {
  const exact = "2026-11-28T12:30:00.000Z";
  assert.deepEqual(reminderTime({ ...task, remindAt: exact, remindMinutes: 60 }), { deadline: null, sendAt: Date.parse(exact) });
  assert.deepEqual(reminderTime({ ...task, remindMinutes: 15 }), {
    deadline: Date.parse("2026-11-29T17:00:00Z"),
    sendAt: Date.parse("2026-11-29T16:45:00Z"),
  });
});

test("urgent means manually urgent or important child due by tomorrow", () => {
  assert.equal(isUrgent({ priority: 0, parentId: null, dueDate: null }, "2026-11-29"), true);
  assert.equal(isUrgent({ priority: 1, parentId: "parent", dueDate: "2026-11-29" }, "2026-11-29"), true);
  assert.equal(isUrgent({ priority: 1, parentId: "parent", dueDate: "2026-11-30" }, "2026-11-29"), false);
  assert.equal(isUrgent({ priority: 1, parentId: null, dueDate: "2026-11-29" }, "2026-11-29"), false);
});

test("scope filters tasks without changing their saved priority", () => {
  const important = { priority: 1, parentId: null, dueDate: "2026-12-01" };
  const ordinary = { priority: 2, parentId: null, dueDate: "2026-11-29" };
  assert.equal(matchesReminderScope(important, "urgent", "2026-11-29"), false);
  assert.equal(matchesReminderScope(important, "urgent_important", "2026-11-29"), true);
  assert.equal(matchesReminderScope(ordinary, "urgent_important", "2026-11-29"), false);
  assert.equal(matchesReminderScope(ordinary, "all", "2026-11-29"), true);
  assert.equal(matchesReminderScope(important, "off", "2026-11-29"), false);
});

test("scheduler sends within its catch-up window but not after a global deadline", () => {
  const sendAt = Date.parse("2026-11-29T16:00:00Z");
  const time = { sendAt, deadline: Date.parse("2026-11-29T17:00:00Z") };
  assert.equal(reminderIsDue(time, sendAt - 1, true), false);
  assert.equal(reminderIsDue(time, sendAt, true), true);
  assert.equal(reminderIsDue(time, time.deadline, true), false);
  assert.equal(reminderIsDue(time, time.deadline, false), true);
  assert.equal(reminderIsDue({ sendAt, deadline: null }, sendAt + 24 * 60 * 60_000 + 1, false), false);
  assert.equal(reminderIsDue(null, sendAt, true), false);
});

test("Mini App reminder choices respect global mute and override automatic timing",async()=>{
 const {reminderMode}=await import("../lib/reminder-rules.ts");
 const mode=(minutes,scope="all")=>reminderMode({...task,remindMinutes:minutes},scope,"2026-11-30");
 assert.equal(mode(null),"deadline");
 assert.equal(mode(-1),"off");
 assert.equal(mode(0),"individual");
 assert.equal(mode(30,"off"),"off");
 assert.equal(mode(30,"urgent"),"individual");
 assert.equal(reminderTime({...task,remindMinutes:-1}),null);
 const instant=reminderTime({...task,remindMinutes:0});
 assert.equal(instant.sendAt,instant.deadline);
 assert.equal(reminderMode({...task,remindAt:"2026-11-28T10:00:00.000Z"},"all","2026-11-30"),"individual");
});
