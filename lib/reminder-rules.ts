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
  if (!task.dueDate || task.remindMinutes === null || task.remindMinutes < 0) return null;
  const deadline = Date.parse(`${task.dueDate}T${task.dueTime ?? "23:59"}:00+03:00`);
  return Number.isFinite(deadline) ? { deadline, sendAt: deadline - task.remindMinutes * 60_000 } : null;
}

export function globalReminderTime(task: Pick<ReminderFields, "dueDate" | "dueTime">, leadMinutes: number): ReminderWindow | null {
  if (!task.dueDate) return null;
  const deadline = Date.parse(`${task.dueDate}T${task.dueTime ?? "23:59"}:00+03:00`);
  return Number.isFinite(deadline) ? { deadline, sendAt: deadline - leadMinutes * 60_000 } : null;
}

export function dateOnlyReminderTime(task: Pick<ReminderFields, "dueDate">, minutesBeforeMidnight = 900): ReminderWindow | null {
  if (!task.dueDate || !Number.isInteger(minutesBeforeMidnight) || minutesBeforeMidnight < 0 || minutesBeforeMidnight >= 1440) return null;
  const deadline = Date.parse(`${task.dueDate}T23:59:00+03:00`);
  const dueDayStart = Date.parse(`${task.dueDate}T00:00:00+03:00`);
  return Number.isFinite(deadline) && Number.isFinite(dueDayStart)
    ? { deadline, sendAt: dueDayStart - 24 * 60 * 60_000 + minutesBeforeMidnight * 60_000 }
    : null;
}

export function isDaytimeInMoscow(now: Date) {
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Moscow", hour: "2-digit", hourCycle: "h23" }).format(now));
  return hour >= 9 && hour < 20;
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

// The global off switch always wins. Individual choices override automatic timing.
export function reminderMode(task:ReminderFields,scope:ReminderScope|undefined,tomorrow:string){
  if(scope==="off"||task.remindMinutes===-1)return "off";
  if(task.remindAt||task.remindMinutes!==null)return "individual";
  if(!scope||!matchesReminderScope(task,scope,tomorrow))return "off";
  return task.dueTime?"deadline":"date";
}
