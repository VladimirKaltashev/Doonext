import type { tasks } from "../db/schema";
export type Item = typeof tasks.$inferSelect;
function deadline(t?: Item) {
  return t?.dueDate ? t.dueDate + "T" + (t.dueTime || "23:59") : undefined;
}
export function agenda(items: Item[], today: string) {
  const roots = new Map(
    items.filter((t) => !t.completed && !t.parentId).map((t) => [t.id, t]),
  );
  return items
    .filter((t) => !t.completed && (!t.parentId || roots.has(t.parentId)))
    .map((task) => {
      const parent = task.parentId ? roots.get(task.parentId) : undefined;
      const own = deadline(task),
        inherited = deadline(parent);
      const due = inherited && (!own || inherited < own) ? inherited : own;
      const paused = !![task, parent].some(
        (t) => t?.pausedUntil && t.pausedUntil > today,
      );
      return {
        ...task,
        due,
        paused,
        project: parent?.title,
        context: task.resumeNote || parent?.resumeNote,
        focused: task.inProgress || parent?.inProgress,
        importance: Math.min(task.priority, parent?.priority ?? task.priority),
      };
    })
    .sort(
      (a, b) =>
        (a.due || "9999").localeCompare(b.due || "9999") ||
        a.priority - b.priority ||
        a.createdAt.localeCompare(b.createdAt) ||
        a.id.localeCompare(b.id),
    );
}

// Preserve the order of unfinished steps. A later, shorter step may depend on the first.
export function actionable(items: Item[], today: string) {
  const first = new Map<string, Item>();
  for (const task of items) {
    if (task.completed || !task.parentId) continue;
    const previous = first.get(task.parentId);
    if (!previous || task.createdAt < previous.createdAt)
      first.set(task.parentId, task);
  }
  return agenda(items, today).filter(
    (t) =>
      !t.paused &&
      (t.parentId ? first.get(t.parentId)?.id === t.id : !first.has(t.id)),
  );
}
export function upcoming(items: Item[], today: string) {
  return actionable(items, today).sort(
    (a, b) =>
      Number((a.due || "9999") < today) - Number((b.due || "9999") < today),
  );
}
export function suggest(items: Item[], today: string, minutes: number) {
  const options = actionable(items, today).filter(
    (t) => !t.estimateMinutes || t.estimateMinutes <= minutes,
  );
  // A deadline today takes precedence. Rotate old overdue items behind current work.
  const score = (t: (typeof options)[number]) => {
    const date = t.due?.slice(0, 10);
    return (
      (date === today ? 64 : date && date < today && !t.focused ? -64 : 0) +
      (t.importance === 0 ? 32 : 0) +
      (t.focused ? 16 : 0) +
      (t.context ? 8 : 0) +
      (t.estimateMinutes ? 4 : 0) +
      (3 - t.importance)
    );
  };
  return options.sort((a, b) => score(b) - score(a));
}
export function readProgress(text: string) {
  const match = /^(\d{1,7})\s*\/\s*(\d{1,7})$/.exec(text.trim());
  if (!match || !Number(match[2]) || Number(match[1]) > Number(match[2]))
    return null;
  return { unitsDone: Number(match[1]), unitsTotal: Number(match[2]) };
}

// Offer a preview for numbered assignments and checklists. Never infer arbitrary steps.
export function proposedSteps(text: string) {
  const lines = text
    .split("\n")
    .map((l) => /^\s*(?:[-•*]|\d{1,2}[.)])\s+(.+)/u.exec(l)?.[1]?.trim())
    .filter((v): v is string => !!v);
  if (
    lines.length >= 2 &&
    lines.length <= 20 &&
    lines.every((l) => l.length <= 240)
  )
    return lines;
  const range =
    /(?:задач[иу]?|упражнения|номера|problems|exercises)\s*№?\s*(\d{1,4})\s*[–—-]\s*(\d{1,4})(?!\d)/iu.exec(
      text,
    );
  if (!range) return [];
  const from = Number(range[1]),
    to = Number(range[2]);
  return to > from && to - from < 20
    ? Array.from({ length: to - from + 1 }, (_, i) => "№ " + (from + i))
    : [];
}
