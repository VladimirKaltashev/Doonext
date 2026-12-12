import { and, eq, isNotNull, isNull, or } from "drizzle-orm";
import { env } from "cloudflare:workers";
import { getDb } from "../db";
import { chatPreferences, reminderSettings, tasks } from "../db/schema";
import {
  dateOnlyReminderTime,
  globalReminderTime,
  isDaytimeInMoscow,
  matchesReminderScope,
  reminderIsDue,
  reminderTime,
} from "./reminder-rules";

export type ReminderTask = typeof tasks.$inferSelect;

const escapeHtml = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        char
      ]!,
  );

function deadlineLabel(
  task: Pick<ReminderTask, "dueDate" | "dueTime">,
  now: Date,
  en: boolean,
) {
  if (!task.dueDate) return null;
  const date = new Date(`${task.dueDate}T12:00:00+03:00`);
  const formatter = new Intl.DateTimeFormat(en ? "en-GB" : "ru-RU", {
    timeZone: "Europe/Moscow",
    day: "numeric",
    month: "long",
  });
  const year =
    task.dueDate.slice(0, 4) ===
    new Intl.DateTimeFormat("en-US", {
      timeZone: "Europe/Moscow",
      year: "numeric",
    }).format(now)
      ? ""
      : ` ${task.dueDate.slice(0, 4)}`;
  return `${formatter.format(date)}${year}${task.dueTime ? `, ${task.dueTime}` : ""}`;
}

export async function processReminders(now = new Date(), userId?: string) {
  const token = env.TELEGRAM_BOT_TOKEN;
  if (!token) throw new Error("Telegram bot token is not configured");
  const db = getDb();
  const [pending, settings] = await Promise.all([
    db.query.tasks.findMany({
      columns: { sourceText: false, captureKey: false },
      where: and(
        eq(tasks.completed, false),
        isNull(tasks.reminderSentAt),
        or(isNotNull(tasks.dueDate), isNotNull(tasks.remindAt)),
        userId ? eq(tasks.userId, userId) : undefined,
      ),
    }),
    db
      .select()
      .from(reminderSettings)
      .where(userId ? eq(reminderSettings.userId, userId) : undefined),
  ]);
  const settingsByUser = new Map(
    settings.map((setting) => [setting.userId, setting]),
  );
  const tomorrow = new Date(now.getTime() + 3 * 60 * 60_000 + 24 * 60 * 60_000)
    .toISOString()
    .slice(0, 10);
  let sent = 0;
  let failed = 0;
  for (const task of pending) {
    const setting = settingsByUser.get(task.userId);
    if (!matchesReminderScope(task, setting?.scope, tomorrow)) continue;
    const useDateOnlyRule = Boolean(
      task.dueDate &&
      !task.dueTime &&
      (setting || (task.remindMinutes && !task.remindAt)),
    );
    const useDeadlineRule = Boolean(setting && task.dueDate && task.dueTime);
    const time = useDateOnlyRule
      ? dateOnlyReminderTime(task, setting?.dateOnlyMinutes ?? 900)
      : useDeadlineRule
        ? globalReminderTime(task, setting!.leadMinutes)
        : reminderTime(task);
    // A delayed scheduler should still deliver recent reminders instead of silently losing them.
    if (
      !reminderIsDue(time, now.getTime(), useDateOnlyRule || useDeadlineRule) ||
      (useDateOnlyRule && !isDaytimeInMoscow(now))
    )
      continue;
    const claimedAt = now.toISOString();
    const unchangedReminder =
      useDateOnlyRule || useDeadlineRule
        ? and(
            eq(tasks.dueDate, task.dueDate!),
            task.dueTime
              ? eq(tasks.dueTime, task.dueTime)
              : isNull(tasks.dueTime),
            eq(tasks.priority, task.priority),
            task.parentId
              ? eq(tasks.parentId, task.parentId)
              : isNull(tasks.parentId),
            !setting ? isNull(tasks.remindAt) : undefined,
          )
        : task.remindAt
          ? eq(tasks.remindAt, task.remindAt)
          : and(
              isNull(tasks.remindAt),
              eq(tasks.dueDate, task.dueDate!),
              task.dueTime
                ? eq(tasks.dueTime, task.dueTime)
                : isNull(tasks.dueTime),
              eq(tasks.remindMinutes, task.remindMinutes!),
            );
    const [claimed] = await db
      .update(tasks)
      .set({ reminderSentAt: claimedAt })
      .where(
        and(
          eq(tasks.id, task.id),
          eq(tasks.completed, false),
          isNull(tasks.reminderSentAt),
          unchangedReminder,
        ),
      )
      .returning({ id: tasks.id });
    if (!claimed) continue;
    try {
      const [[preference], [step]] = await Promise.all([
        db
          .select({ language: chatPreferences.language })
          .from(chatPreferences)
          .where(eq(chatPreferences.userId, task.userId)),
        task.parentId
          ? []
          : db
              .select({ title: tasks.title })
              .from(tasks)
              .where(
                and(
                  eq(tasks.userId, task.userId),
                  eq(tasks.parentId, task.id),
                  eq(tasks.completed, false),
                ),
              )
              .orderBy(tasks.createdAt)
              .limit(1),
      ]);
      const en = preference?.language === "en";
      const deadline = deadlineLabel(task, now, en);
      const minutes = time?.deadline
        ? Math.ceil((time.deadline - now.getTime()) / 60000)
        : null;
      const when =
        task.dueTime && minutes && minutes > 0 && minutes <= 120
          ? (en
              ? "Due in " + minutes + " min"
              : "Осталось " + minutes + " мин") +
            " · " +
            task.dueTime
          : deadline
            ? (en ? "Due " : "Срок · ") + deadline
            : en
              ? "Ready to continue?"
              : "Вернёмся к делу?";
      const text = [
        "<b>" + escapeHtml(task.title) + "</b>",
        when,
        step
          ? (en ? "Next · " : "Следующий шаг · ") + escapeHtml(step.title)
          : "",
        task.unitsTotal
          ? (en ? "Progress · " : "Готово · ") +
            task.unitsDone +
            " / " +
            task.unitsTotal
          : "",
        task.resumeNote
          ? (en ? "Resume here · " : "Остановился здесь · ") +
            escapeHtml(task.resumeNote)
          : "",
      ]
        .filter(Boolean)
        .join("\n");
      const response = await fetch(
        `https://api.telegram.org/bot${token}/sendMessage`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chat_id: task.userId.replace(/^tg:/, ""),
            text,
            parse_mode: "HTML",
            link_preview_options: { is_disabled: true },
            reply_markup: {
              inline_keyboard: [
                [
                  {
                    text: step
                      ? en
                        ? "Steps"
                        : "Этапы"
                      : en
                        ? "Done"
                        : "Готово",
                    callback_data: (step ? "d:list:" : "d:done:") + task.id,
                  },
                  {
                    text: en ? "Reschedule" : "Перенести",
                    callback_data: "d:when:" + task.id,
                  },
                ],
                [
                  {
                    text: en ? "Resume" : "Продолжить",
                    callback_data: "d:open:" + task.id,
                  },
                ],
              ],
            },
          }),
        },
      );
      const result = (await response.json()) as {
        ok?: boolean;
        description?: string;
      };
      if (!response.ok || !result.ok) {
        console.error("Reminder delivery failed", {
          taskId: task.id,
          status: response.status,
          reason: result.description,
        });
        throw new Error("Telegram delivery failed");
      }
      sent++;
    } catch {
      failed++;
      await db
        .update(tasks)
        .set({ reminderSentAt: null })
        .where(and(eq(tasks.id, task.id), eq(tasks.reminderSentAt, claimedAt)));
    }
  }
  return { sent, failed };
}
