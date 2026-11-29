import { env } from "cloudflare:workers";
import { and, eq } from "drizzle-orm";
import { getDb } from "../../../../db";
import { botTaskDrafts, reminderSettings } from "../../../../db/schema";
import { displayDueDate, parseChatDate, quickDueDate, type QuickDate } from "../../../../lib/bot-task-dates";
import { createTask, listTasks } from "../../../../lib/tasks";

const appUrl = "https://telegram-zadachi-vlad-2026.vladongold.chatgpt.site";

function sameSecret(received: string, expected: string) {
  let mismatch = received.length ^ expected.length;
  for (let index = 0; index < Math.max(received.length, expected.length); index++) mismatch |= (received.charCodeAt(index) || 0) ^ (expected.charCodeAt(index) || 0);
  return mismatch === 0;
}

type Chat = { id?: number; type?: string };
type Update = {
  message?: { text?: string; from?: { id?: number }; chat?: Chat };
  callback_query?: { id?: string; data?: string; from?: { id?: number }; message?: { message_id?: number; chat?: Chat } };
};
type Setting = typeof reminderSettings.$inferSelect;
type Scope = Setting["scope"];
type ActiveScope = Exclude<Scope, "off">;
const keyboard = { keyboard: [[{ text: "Открыть задачи", web_app: { url: appUrl } }, { text: "Настроить" }], [{ text: "Ближайшие сроки" }]], resize_keyboard: true, is_persistent: true };
const leadOptions = [[5, "5 мин"], [15, "15 мин"], [30, "30 мин"], [60, "1 час"], [180, "3 часа"], [1440, "1 день"]] as const;
const dateOnlyOptions = [[720, "12:00"], [840, "14:00"], [900, "15:00"], [1080, "18:00"]] as const;
const scopeLabels: Record<Scope, string> = { all: "Все", urgent: "Срочные", urgent_important: "Срочные + важные", off: "Выключить напоминания" };
const quickDates = [["today", "Сегодня"], ["tomorrow", "Завтра"], ["after", "Послезавтра"], ["week", "Через неделю"], ["month", "Через месяц"], ["custom", "Другая дата"], ["none", "Без срока"]] as const;

function send(chatId: number, text: string, replyMarkup: object = keyboard) {
  return Response.json({ method: "sendMessage", chat_id: chatId, text, reply_markup: replyMarkup });
}

function edit(chatId: number, messageId: number, text: string, replyMarkup?: object) {
  return Response.json({ method: "editMessageText", chat_id: chatId, message_id: messageId, text, ...(replyMarkup ? { reply_markup: replyMarkup } : {}) });
}

function dateMarkup(draftId: string) {
  const button = ([code, label]: typeof quickDates[number]) => ({ text: label, callback_data: `task:${code}:${draftId}` });
  return { inline_keyboard: [quickDates.slice(0, 2).map(button), quickDates.slice(2, 4).map(button), quickDates.slice(4, 6).map(button), quickDates.slice(6).map(button)] };
}

async function getDraft(userId: string) {
  const [draft] = await getDb().select().from(botTaskDrafts).where(eq(botTaskDrafts.userId, userId));
  return draft;
}

async function startDraft(chatId: number, userId: string, title: string) {
  const draft = { userId, id: crypto.randomUUID(), title, stage: "choosing_date" as const, createdAt: new Date().toISOString() };
  await getDb().insert(botTaskDrafts).values(draft).onConflictDoUpdate({ target: botTaskDrafts.userId, set: draft });
  return send(chatId, `Когда выполнить «${title}»?`, dateMarkup(draft.id));
}

async function getSetting(userId: string) {
  const [setting] = await getDb().select().from(reminderSettings).where(eq(reminderSettings.userId, userId));
  return setting;
}

function settingsResponse(chatId: number, text: string, replyMarkup: object, messageId?: number) {
  return Response.json({ method: messageId ? "editMessageText" : "sendMessage", chat_id: chatId, ...(messageId ? { message_id: messageId } : {}), text, reply_markup: replyMarkup });
}

async function settingsMessage(chatId: number, userId: string, messageId?: number) {
  const setting = await getSetting(userId);
  const current = setting?.scope === "off" ? "выключены" : setting ? `${scopeLabels[setting.scope]} · накануне в ${dateOnlyLabel(setting.dateOnlyMinutes)}` : "прежние настройки задач";
  const scopes: Scope[] = ["all", "urgent", "urgent_important", "off"];
  return settingsResponse(chatId, `Напоминания\n\nШаг 1 из 2 · Какие задачи напоминать?\n\nСейчас: ${current}`, {
    inline_keyboard: [...scopes.map(scope => [{ text: `${setting?.scope === scope ? "✓ " : ""}${scopeLabels[scope]}`, callback_data: `reminders:scope:${scope}` }]), ...(setting && setting.scope !== "off" ? [[{ text: `Время для задач без часа · ${dateOnlyLabel(setting.dateOnlyMinutes)}`, callback_data: "reminders:dateonly" }]] : [])],
  }, messageId);
}

async function leadMessage(chatId: number, userId: string, scope: ActiveScope, messageId: number) {
  const setting = await getSetting(userId);
  return settingsResponse(chatId, `Напоминания\n\nВыбрано: ${scopeLabels[scope]}\nШаг 2 из 2 · Для задач с точным временем: за сколько до срока напомнить?`, {
    inline_keyboard: [
      ...leadOptions.map(([minutes, label]) => [{ text: `${setting?.scope === scope && setting.leadMinutes === minutes ? "✓ " : ""}За ${label}`, callback_data: `reminders:lead:${scope}:${minutes}` }]),
      [{ text: "← Назад", callback_data: "reminders:show" }],
    ],
  }, messageId);
}

function dateOnlyLabel(minutes: number) {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

async function dateOnlyMessage(chatId: number, userId: string, messageId: number) {
  const setting = await getSetting(userId);
  if (!setting || setting.scope === "off") return settingsMessage(chatId, userId, messageId);
  return settingsResponse(chatId, `Задачи без точного времени\n\nНапомнить накануне в:`, {
    inline_keyboard: [
      ...dateOnlyOptions.map(([minutes, label]) => [{ text: `${setting.dateOnlyMinutes === minutes ? "✓ " : ""}${label}`, callback_data: `reminders:dateonly:${minutes}` }]),
      [{ text: "← Назад", callback_data: "reminders:show" }],
    ],
  }, messageId);
}

async function saveSetting(userId: string, scope: Scope, leadMinutes: number) {
  const updatedAt = new Date().toISOString();
  await getDb().insert(reminderSettings).values({ userId, scope, leadMinutes, updatedAt })
    .onConflictDoUpdate({ target: reminderSettings.userId, set: { scope, leadMinutes, updatedAt } });
}

async function savedMessage(chatId: number, userId: string, messageId: number) {
  const setting = await getSetting(userId);
  if (!setting) return settingsMessage(chatId, userId, messageId);
  const lead = leadOptions.find(([minutes]) => minutes === setting.leadMinutes)?.[1] ?? "1 час";
  const text = setting.scope === "off" ? "Напоминания выключены." : `Напоминания настроены\n\nЗадачи: ${scopeLabels[setting.scope]}\nС точным временем: за ${lead} до срока\nБез точного времени: накануне в ${dateOnlyLabel(setting.dateOnlyMinutes)}`;
  return settingsResponse(chatId, text, { inline_keyboard: [...(setting.scope === "off" ? [] : [[{ text: "Изменить время для задач без часа", callback_data: "reminders:dateonly" }]]), [{ text: "Изменить настройки", callback_data: "reminders:show" }]] }, messageId);
}

async function answerCallback(id: string, text?: string) {
  const token = env.TELEGRAM_BOT_TOKEN;
  if (!token) return;
  try {
    await fetch(`https://api.telegram.org/bot${token}/answerCallbackQuery`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ callback_query_id: id, ...(text ? { text } : {}) }) });
  } catch { /* The edited message still shows the saved setting. */ }
}

export async function POST(request: Request) {
  const expected = env.TELEGRAM_WEBHOOK_SECRET;
  const received = request.headers.get("x-telegram-bot-api-secret-token") ?? "";
  if (!expected || !sameSecret(received, expected)) return new Response(null, { status: 403 });
  const update = await request.json().catch(() => ({})) as Update;
  const callback = update.callback_query;
  if (callback?.id && callback.from?.id && callback.message?.chat?.type === "private" && callback.message.chat.id === callback.from.id && callback.message.message_id) {
    const userId = `tg:${callback.from.id}`;
    const data = callback.data ?? "";
    const taskMatch = /^task:(today|tomorrow|after|week|month|custom|none|back|cancel):([0-9a-f-]{36})$/.exec(data);
    if (taskMatch) {
      const [, action, draftId] = taskMatch;
      const chatId = callback.message.chat.id;
      const messageId = callback.message.message_id;
      try {
        const draft = await getDraft(userId);
        if (!draft || draft.id !== draftId) {
          await answerCallback(callback.id, "Это старый выбор. Отправьте задачу ещё раз.");
          return new Response(null, { status: 200 });
        }
        if (action === "cancel") {
          await getDb().delete(botTaskDrafts).where(and(eq(botTaskDrafts.userId, userId), eq(botTaskDrafts.id, draftId)));
          await answerCallback(callback.id);
          return edit(chatId, messageId, "Добавление отменено.");
        }
        if (action === "custom") {
          await getDb().update(botTaskDrafts).set({ stage: "custom_date" }).where(and(eq(botTaskDrafts.userId, userId), eq(botTaskDrafts.id, draftId)));
          await answerCallback(callback.id);
          return edit(chatId, messageId, `«${draft.title}»\n\nНапишите дату сообщением: 14.12 или 14.12.2026`, { inline_keyboard: [[{ text: "← Назад", callback_data: `task:back:${draftId}` }, { text: "Отмена", callback_data: `task:cancel:${draftId}` }]] });
        }
        if (action === "back") {
          await getDb().update(botTaskDrafts).set({ stage: "choosing_date" }).where(and(eq(botTaskDrafts.userId, userId), eq(botTaskDrafts.id, draftId)));
          await answerCallback(callback.id);
          return edit(chatId, messageId, `Когда выполнить «${draft.title}»?`, dateMarkup(draftId));
        }
        const [claimed] = await getDb().delete(botTaskDrafts).where(and(eq(botTaskDrafts.userId, userId), eq(botTaskDrafts.id, draftId), eq(botTaskDrafts.stage, "choosing_date"))).returning();
        if (!claimed) {
          await answerCallback(callback.id, "Сначала выберите дату или вернитесь назад.");
          return new Response(null, { status: 200 });
        }
        const dueDate = quickDueDate(action as QuickDate);
        try { await createTask(userId, { title: claimed.title, dueDate }); }
        catch (error) {
          await getDb().insert(botTaskDrafts).values(claimed).onConflictDoNothing();
          throw error;
        }
        await answerCallback(callback.id);
        return edit(chatId, messageId, `Добавлено: ${claimed.title}\nСрок: ${displayDueDate(dueDate)}`);
      } catch {
        await answerCallback(callback.id, "Не удалось добавить задачу. Попробуйте ещё раз.");
        return new Response(null, { status: 200 });
      }
    }
    const scopeMatch = /^reminders:scope:(all|urgent|urgent_important|off)$/.exec(data);
    const leadMatch = /^reminders:lead:(all|urgent|urgent_important):(5|15|30|60|180|1440)$/.exec(data);
    const dateOnlyMatch = /^reminders:dateonly:(720|840|900|1080)$/.exec(data);
    if (data === "reminders:show" || data === "reminders:dateonly" || scopeMatch || leadMatch || dateOnlyMatch || /^reminders:lead:(5|15|30|60|180|1440)$/.test(data)) {
      try {
        const chatId = callback.message.chat.id;
        const messageId = callback.message.message_id;
        if (scopeMatch) {
          const scope = scopeMatch[1] as Scope;
          if (scope === "off") {
            const old = await getSetting(userId);
            await saveSetting(userId, "off", old?.leadMinutes ?? 60);
            await answerCallback(callback.id);
            return savedMessage(chatId, userId, messageId);
          }
          await answerCallback(callback.id);
          return leadMessage(chatId, userId, scope, messageId);
        }
        if (leadMatch) {
          const scope = leadMatch[1] as ActiveScope;
          const leadMinutes = Number(leadMatch[2]);
          await saveSetting(userId, scope, leadMinutes);
          await answerCallback(callback.id);
          return savedMessage(chatId, userId, messageId);
        }
        if (dateOnlyMatch) {
          const setting = await getSetting(userId);
          if (setting && setting.scope !== "off") await getDb().update(reminderSettings).set({ dateOnlyMinutes: Number(dateOnlyMatch[1]), updatedAt: new Date().toISOString() }).where(eq(reminderSettings.userId, userId));
          await answerCallback(callback.id);
          return savedMessage(chatId, userId, messageId);
        }
        if (data === "reminders:dateonly") {
          await answerCallback(callback.id);
          return dateOnlyMessage(chatId, userId, messageId);
        }
        await answerCallback(callback.id);
        return settingsMessage(chatId, userId, messageId);
      } catch {
        await answerCallback(callback.id, "Не удалось сохранить. Попробуйте ещё раз.");
        return new Response(null, { status: 200 });
      }
    }
    await answerCallback(callback.id);
    return new Response(null, { status: 200 });
  }
  const message = update.message;
  if (message?.chat?.type !== "private" || !message.chat.id || !message.from?.id) return new Response(null, { status: 200 });
  const command = message.text?.trim() ?? "";
  if (/^\/(start|help)(?:@\w+)?(?:\s|$)/.test(command)) return send(message.chat.id, "Напишите задачу сообщением — я спрошу срок. Открыть список и настроить напоминания можно кнопками ниже.");
  if (command === "Настроить" || /^\/settings(?:@\w+)?(?:\s|$)/.test(command)) {
    try { return await settingsMessage(message.chat.id, `tg:${message.from.id}`); }
    catch { return send(message.chat.id, "Не удалось открыть настройки. Попробуйте ещё раз."); }
  }
  if (command === "Ближайшие сроки" || /^\/deadlines(?:@\w+)?(?:\s|$)/.test(command)) {
    try {
      const tasks = (await listTasks(`tg:${message.from.id}`)).filter(task => !task.completed && task.dueDate)
        .sort((a, b) => `${a.dueDate}T${a.dueTime ?? "99:99"}`.localeCompare(`${b.dueDate}T${b.dueTime ?? "99:99"}`) || a.priority - b.priority)
        .slice(0, 8);
      if (!tasks.length) return send(message.chat.id, "Задач со сроком нет.");
      const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Moscow", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
      const lines = tasks.map(task => {
        const date = task.dueDate!;
        const label = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "short" }).format(new Date(`${date}T12:00:00`));
        return `${date < today ? "Просрочено · " : ""}${label}${task.dueTime ? `, ${task.dueTime}` : ""} — ${task.title}`;
      });
      return send(message.chat.id, `Ближайшие сроки:\n\n${lines.join("\n")}`);
    } catch { return send(message.chat.id, "Не удалось загрузить сроки. Попробуйте ещё раз."); }
  }
  if (command === "Задачи") return send(message.chat.id, "Задачи", { inline_keyboard: [[{ text: "Открыть задачи", web_app: { url: appUrl } }, { text: "Настроить", callback_data: "reminders:show" }]] });
  const userId = `tg:${message.from.id}`;
  if (/^\/cancel(?:@\w+)?(?:\s|$)/.test(command)) {
    try { await getDb().delete(botTaskDrafts).where(eq(botTaskDrafts.userId, userId)); return send(message.chat.id, "Добавление отменено."); }
    catch { return send(message.chat.id, "Не удалось отменить. Попробуйте ещё раз."); }
  }
  if (!command || command.startsWith("/")) return new Response(null, { status: 200 });
  try {
    const draft = await getDraft(userId);
    if (draft?.stage === "custom_date") {
      const dueDate = parseChatDate(command);
      if (!dueDate) return send(message.chat.id, "Не понял дату. Напишите, например, 14.12 или 14.12.2026. Для отмены — /cancel.");
      const [claimed] = await getDb().delete(botTaskDrafts).where(and(eq(botTaskDrafts.userId, userId), eq(botTaskDrafts.id, draft.id), eq(botTaskDrafts.stage, "custom_date"))).returning();
      if (!claimed) return send(message.chat.id, "Отправьте название задачи ещё раз.");
      try { await createTask(userId, { title: claimed.title, dueDate }); }
      catch (error) {
        await getDb().insert(botTaskDrafts).values(claimed).onConflictDoNothing();
        throw error;
      }
      return send(message.chat.id, `Добавлено: ${claimed.title}\nСрок: ${displayDueDate(dueDate)}`);
    }
    if (command.length > 240) return send(message.chat.id, "Название слишком длинное. Сократите его до 240 символов.");
    return await startDraft(message.chat.id, userId, command);
  } catch { return send(message.chat.id, "Не удалось добавить задачу. Попробуйте ещё раз."); }
}
