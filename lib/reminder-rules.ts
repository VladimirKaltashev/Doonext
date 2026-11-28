export type ReminderFields = {
  dueDate: string | null;
  dueTime: string | null;
  remindMinutes: number | null;
  remindAt: string | null;
  priority: number;
  parentId: string | null;
};

export type ReminderScope = "all" | "urgent" | "urgent_important" | "off";
export type ReminderWindow = { deadline: number | null; sendAt: number };

export function reminderTime(task: Pick<ReminderFields, "dueDate" | "dueTime" | "remindMinutes" | "remindAt">): ReminderWindow | null {
  if (task.remindAt) {
    const sendAt = Date.parse(task.remindAt);
    return Number.isFinite(sendAt) ? { deadline: null, sendAt } : null;
  }
  if (!task.dueDate || !task.remindMinutes) return null;
  const deadline = Date.parse(`${task.dueDate}T${task.dueTime ?? "23:59"}:00+03:00`);
  return Number.isFinite(deadline) ? { deadline, sendAt: deadline - task.remindMinutes * 60_000 } : null;
}

export function globalReminderTime(task: Pick<ReminderFields, "dueDate" | "dueTime">, leadMinutes: number): ReminderWindow | null {
  if (!task.dueDate) return null;
  const deadline = Date.parse(`${task.dueDate}T${task.dueTime ?? "23:59"}:00+03:00`);
  return Number.isFinite(deadline) ? { deadline, sendAt: deadline - leadMinutes * 60_000 } : null;
}

export function isUrgent(task: Pick<ReminderFields, "priority" | "parentId" | "dueDate">, tomorrow: string) {
  return task.priority === 0 || Boolean(task.parentId && task.priority === 1 && task.dueDate && task.dueDate <= tomorrow);
}

export function matchesReminderScope(task: Pick<ReminderFields, "priority" | "parentId" | "dueDate">, scope: ReminderScope | undefined, tomorrow: string) {
  if (scope === "off") return false;
  if (scope === "urgent") return isUrgent(task, tomorrow);
  if (scope === "urgent_important") return isUrgent(task, tomorrow) || task.priority === 1;
  return true;
}

export function reminderIsDue(time: ReminderWindow | null, now: number, hasGlobalDeadlineRule: boolean) {
  if (!time || now < time.sendAt || now - time.sendAt > 24 * 60 * 60_000) return false;
  return !hasGlobalDeadlineRule || time.deadline === null || now < time.deadline;
}
