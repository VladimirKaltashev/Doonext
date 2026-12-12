import test from "node:test";
import assert from "node:assert/strict";
import { captureText } from "../lib/bot-task-dates.ts";
import { agenda, suggest, readProgress } from "../lib/next-task.ts";
const now = new Date("2026-12-12T21:05:00Z");
const today = "2026-12-13";
test("Moscow rollover, estimate and exact time", () => {
  assert.deepEqual(captureText("Завтра в 17 созвон 30 мин", now), {
    title: "созвон",
    dueDate: "2026-12-14",
    dueTime: "17:00",
    estimateMinutes: 30,
  });
  assert.equal(
    captureText("В четверг до 14:05 отчёт", now).dueDate,
    "2026-12-17",
  );
  assert.equal(captureText("задача 17", now).title, "задача 17");
  assert.equal(captureText("файл 31.02", now).dueDate, null);
});
test("partial progress is bounded", () => {
  assert.deepEqual(readProgress("12 / 30"), { unitsDone: 12, unitsTotal: 30 });
  for (const v of ["4/3", "-1/1", "1/0", "12/30 страниц"])
    assert.equal(readProgress(v), null);
});
const task = { createdAt: "1", priority: 2, id: "A", dueDate: today };
const child = { ...task, id: "B", parentId: "A", dueDate: null };
test("recommend one unfinished step with inherited deadline", () => {
  assert.equal(suggest([task, child], today, 10)[0].id, "B");
  assert.equal(agenda([task, child], today)[1].due, today + "T23:59");
  assert.equal(
    suggest([task, { ...child, estimateMinutes: 30 }], today, 10).length,
    0,
  );
});
test("pause hides children until tomorrow and preserves deadlines", () => {
  const list = [{ ...task, pausedUntil: "2026-12-14" }, child];
  assert.equal(suggest(list, today, 30).length, 0);
  assert.equal(suggest(list, "2026-12-14", 30)[0].due, today + "T23:59");
});
import { proposedSteps } from "../lib/next-task.ts";
test("the next step carries the parent context and cannot skip ahead", () => {
  const project = { ...task, resumeNote: "p. 45", inProgress: true };
  const options = suggest(
    [project, child, { ...child, id: "C", createdAt: "2", estimateMinutes: 5 }],
    today,
    10,
  );
  assert.deepEqual(
    options.map((t) => t.id),
    ["B"],
  );
  assert.equal(options[0].context, "p. 45");
  assert.equal(options[0].focused, true);
  assert.equal(
    suggest([{ ...project, completed: true }, child], today, 10).length,
    0,
  );
});
test("only bounded checklists and assignment ranges get a preview", () => {
  assert.deepEqual(proposedSteps("Решить задачи 3–5 до завтра"), [
    "№ 3",
    "№ 4",
    "№ 5",
  ]);
  assert.deepEqual(proposedSteps("Проект\n1. План\n2. Выступление"), [
    "План",
    "Выступление",
  ]);
  assert.deepEqual(proposedSteps("Встреча 12-15"), []);
  assert.deepEqual(proposedSteps("Задачи 1-100"), []);
});
test("month names, standalone times, English and conflicting dates", () => {
  assert.equal(captureText("До пятницы отчёт", now).dueDate, "2026-12-18");
  assert.equal(captureText("Сдать до 5 января", now).dueDate, "2027-01-05");
  assert.equal(captureText("Tomorrow at 17:45 call", now).dueTime, "17:45");
  assert.equal(captureText("В 20:15 позвонить", now).dueDate, today);
  assert.equal(
    captureText("Завтра или в среду встретиться", now).dueDate,
    null,
  );
});

test("an old deadline cannot bury current work, but deliberate focus matters", () => {
  const old = { ...task, id: "old", dueDate: "2026-10-01", priority: 0 };
  const fresh = { ...task, dueDate: "2026-12-14" };
  assert.equal(suggest([old, fresh], today, 10)[0].id, "A");
  assert.equal(
    suggest([{ ...old, inProgress: true }, fresh], today, 10)[0].id,
    "old",
  );
});
