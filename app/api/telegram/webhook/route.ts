import { env } from "cloudflare:workers";
import { and, eq, like } from "drizzle-orm";
import { getDb } from "../../../../db";
import {
  botTaskDrafts,
  chatPrompts,
  reminderSettings,
} from "../../../../db/schema";
import {
  displayDueDate,
  parseChatDate,
  quickDueDate,
  type QuickDate,
} from "../../../../lib/bot-task-dates";
import {
  languageFor,
  removeKeyboard,
  menuLanguage,
  navigationFor,
  telegram,
} from "../../../../lib/chat-ui";
import { tasksMenu } from "../../../../lib/telegram-webhook";
import { board } from "../../../../lib/chat-board";
import { createTask } from "../../../../lib/tasks";

function sameSecret(received: string, expected: string) {
  let mismatch = received.length ^ expected.length;
  for (
    let index = 0;
    index < Math.max(received.length, expected.length);
    index++
  )
    mismatch |=
      (received.charCodeAt(index) || 0) ^ (expected.charCodeAt(index) || 0);
  return mismatch === 0;
}

type Chat = { id?: number; type?: string };
type Update = {
  widget_query?: {
    id: string;
    from: { id: number };
    chat?: Chat;
    data: string;
  };
  message?: {
    message_id?: number;
    caption?: string;
    web_app_data?: { data?: string };
    photo?: unknown[];
    voice?: unknown;
    document?: { file_name?: string };
    audio?: { title?: string };
    video?: unknown;
    forward_origin?: unknown;
    reply_to_message?: {
      message_id: number;
      from?: { id?: number };
      reply_markup?: { inline_keyboard?: { callback_data?: string }[][] };
    };
    text?: string;
    from?: { id?: number };
    chat?: Chat;
  };
  callback_query?: {
    id?: string;
    data?: string;
    from?: { id?: number };
    message?: { message_id?: number; chat?: Chat; widget?: unknown };
  };
};
type Setting = typeof reminderSettings.$inferSelect;
type Scope = Setting["scope"];
type ActiveScope = Exclude<Scope, "off">;

const leadOptions = [
  [5, "5 мин"],
  [15, "15 мин"],
  [30, "30 мин"],
  [60, "1 час"],
  [180, "3 часа"],
  [1440, "1 день"],
] as const;
const dateOnlyOptions = [
  [720, "12:00"],
  [840, "14:00"],
  [900, "15:00"],
  [1080, "18:00"],
] as const;
const scopeLabels: Record<Scope, string> = {
  all: "Все",
  urgent: "Срочные",
  urgent_important: "Срочные + важные",
  off: "Выключить напоминания",
};
const quickDates = [
  ["today", "Сегодня"],
  ["tomorrow", "Завтра"],
  ["after", "Послезавтра"],
  ["week", "Через неделю"],
  ["month", "Через месяц"],
  ["custom", "Другая дата"],
  ["none", "Без срока"],
] as const;

async function send(chatId: number, text: string, replyMarkup?: object) {
  return Response.json({
    method: "sendMessage",
    chat_id: chatId,
    text,
    reply_markup: replyMarkup ?? removeKeyboard,
  });
}

function edit(
  chatId: number,
  messageId: number,
  text: string,
  replyMarkup?: object,
) {
  return Response.json({
    method: "editMessageText",
    chat_id: chatId,
    message_id: messageId,
    text,
    ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
  });
}

function dateMarkup(draftId: string) {
  const button = ([code, label]: (typeof quickDates)[number]) => ({
    text: label,
    callback_data: `task:${code}:${draftId}`,
  });
  return {
    inline_keyboard: [
      quickDates.slice(0, 2).map(button),
      quickDates.slice(2, 4).map(button),
      quickDates.slice(4, 6).map(button),
      quickDates.slice(6).map(button),
    ],
  };
}

async function getDraft(userId: string) {
  const [draft] = await getDb()
    .select()
    .from(botTaskDrafts)
    .where(eq(botTaskDrafts.userId, userId));
  return draft;
}

async function getSetting(userId: string) {
  const [setting] = await getDb()
    .select()
    .from(reminderSettings)
    .where(eq(reminderSettings.userId, userId));
  return setting;
}

function settingsResponse(
  chatId: number,
  text: string,
  replyMarkup: object,
  messageId?: number,
) {
  return Response.json({
    method: messageId ? "editMessageText" : "sendMessage",
    chat_id: chatId,
    ...(messageId ? { message_id: messageId } : {}),
    text,
    reply_markup: replyMarkup,
  });
}

function scopeText(scope: Scope, en: boolean) {
  return en
    ? {
        all: "All tasks",
        urgent: "Urgent",
        urgent_important: "Urgent and important",
        off: "Off",
      }[scope]
    : scopeLabels[scope];
}
function leadText(minutes: number, en: boolean) {
  if (en)
    return minutes < 60
      ? minutes + " min"
      : minutes === 1440
        ? "1 day"
        : minutes / 60 + " h";
  return leadOptions.find(([value]) => value === minutes)?.[1] ?? "1 час";
}
async function settingsMessage(
  chatId: number,
  userId: string,
  messageId?: number,
  en = false,
) {
  const setting = await getSetting(userId);
  const current = setting
    ? scopeText(setting.scope, en)
    : en
      ? "Not set"
      : "Не настроены";
  return settingsResponse(
    chatId,
    (en ? "Reminders · " : "Напоминания · ") + current,
    {
      inline_keyboard: [
        [
          {
            text: en ? "Reminders" : "Напоминания",
            callback_data: "reminders:choose",
          },
          {
            text: en ? "Русский" : "English",
            callback_data: en ? "lang:ru" : "lang:en",
          },
        ],
        [{ text: en ? "Up next" : "Обзор", callback_data: "d:panel" }],
      ],
    },
    messageId,
  );
}

async function reminderChoices(
  chatId: number,
  userId: string,
  messageId?: number,
  en = false,
) {
  const setting = await getSetting(userId);
  const current = setting
    ? scopeText(setting.scope, en)
    : en
      ? "Not set"
      : "Не настроены";
  const scopes: Scope[] = ["all", "urgent", "urgent_important", "off"];
  return settingsResponse(
    chatId,
    (en
      ? "Which tasks should I remind you about?\n"
      : "О каких делах напоминать?\n") + current,
    {
      inline_keyboard: [
        ...scopes.map((scope) => [
          {
            text: (setting?.scope === scope ? "✓ " : "") + scopeText(scope, en),
            callback_data: "reminders:scope:" + scope,
          },
        ]),
        ...(setting && setting.scope !== "off"
          ? [
              [
                {
                  text:
                    (en ? "Day before · " : "Накануне · ") +
                    dateOnlyLabel(setting.dateOnlyMinutes),
                  callback_data: "reminders:dateonly",
                },
              ],
            ]
          : []),
        [{ text: en ? "Back" : "Назад", callback_data: "reminders:show" }],
      ],
    },
    messageId,
  );
}
async function leadMessage(
  chatId: number,
  userId: string,
  scope: ActiveScope,
  messageId: number,
  en: boolean,
) {
  const setting = await getSetting(userId);
  return settingsResponse(
    chatId,
    scopeText(scope, en) +
      (en
        ? " · How early for a timed task?"
        : " · За сколько до точного срока напомнить?"),
    {
      inline_keyboard: [
        ...leadOptions.map(([minutes]) => [
          {
            text:
              (setting?.leadMinutes === minutes ? "✓ " : "") +
              leadText(minutes, en),
            callback_data: "reminders:lead:" + scope + ":" + minutes,
          },
        ]),
        [{ text: en ? "Back" : "Назад", callback_data: "reminders:show" }],
      ],
    },
    messageId,
  );
}
function dateOnlyLabel(minutes: number) {
  return (
    String(Math.floor(minutes / 60)).padStart(2, "0") +
    ":" +
    String(minutes % 60).padStart(2, "0")
  );
}
async function dateOnlyMessage(
  chatId: number,
  userId: string,
  messageId: number,
  en: boolean,
) {
  const setting = await getSetting(userId);
  if (!setting || setting.scope === "off")
    return settingsMessage(chatId, userId, messageId, en);
  return settingsResponse(
    chatId,
    en
      ? "For dates without a time, remind me the day before at… (Moscow)"
      : "Если указан только день, напомнить накануне во сколько? (МСК)",
    {
      inline_keyboard: [
        ...dateOnlyOptions.map(([minutes, label]) => [
          {
            text: (setting.dateOnlyMinutes === minutes ? "✓ " : "") + label,
            callback_data: "reminders:dateonly:" + minutes,
          },
        ]),
        [{ text: en ? "Back" : "Назад", callback_data: "reminders:show" }],
      ],
    },
    messageId,
  );
}
async function saveSetting(userId: string, scope: Scope, leadMinutes: number) {
  const updatedAt = new Date().toISOString();
  await getDb()
    .insert(reminderSettings)
    .values({ userId, scope, leadMinutes, updatedAt })
    .onConflictDoUpdate({
      target: reminderSettings.userId,
      set: { scope, leadMinutes, updatedAt },
    });
}

async function savedMessage(
  chatId: number,
  userId: string,
  messageId: number,
  en: boolean,
) {
  const setting = await getSetting(userId);
  if (!setting) return settingsMessage(chatId, userId, messageId, en);
  const text =
    setting.scope === "off"
      ? en
        ? "Reminders off"
        : "Напоминания выключены"
      : [
          scopeText(setting.scope, en),
          (en ? "Timed tasks · " : "До срока · ") +
            leadText(setting.leadMinutes, en),
          (en ? "Date only · day before at " : "Без времени · накануне в ") +
            dateOnlyLabel(setting.dateOnlyMinutes) +
            (en ? " MSK" : " МСК"),
        ].join("\n");
  return settingsResponse(
    chatId,
    text,
    {
      inline_keyboard: [
        ...(setting.scope === "off"
          ? []
          : [
              [
                {
                  text: en ? "Change time" : "Изменить время накануне",
                  callback_data: "reminders:dateonly",
                },
              ],
            ]),
        [
          {
            text: en ? "Settings" : "Настройки",
            callback_data: "reminders:show",
          },
          { text: en ? "All tasks" : "Все дела", callback_data: "d:all" },
        ],
      ],
    },
    messageId,
  );
}

async function answerCallback(id: string, text?: string) {
  const token = env.TELEGRAM_BOT_TOKEN;
  if (!token) return;
  try {
    await fetch(`https://api.telegram.org/bot${token}/answerCallbackQuery`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(1300),
      body: JSON.stringify({
        callback_query_id: id,
        ...(text ? { text } : {}),
      }),
    });
  } catch {
    /* The edited message still shows the saved setting. */
  }
}

export async function POST(request: Request) {
  const expected = env.TELEGRAM_WEBHOOK_SECRET;
  const received = request.headers.get("x-telegram-bot-api-secret-token") ?? "";
  if (!expected || !sameSecret(received, expected))
    return new Response(null, { status: 403 });
  const update = (await request.json().catch(() => ({}))) as Update;
  const w = update.widget_query;
  if (
    w?.id &&
    w.chat?.type === "private" &&
    w.chat.id &&
    w.chat.id === w.from?.id
  ) {
    return board({
      chat: w.chat.id,
      widget: w.id,
      action: w.data,
      en: await languageFor(w.chat.id),
    });
  }
  const callback = update.callback_query;
  if (
    callback?.id &&
    callback.from?.id &&
    callback.message?.chat?.type === "private" &&
    callback.message.chat.id === callback.from.id &&
    callback.message.message_id
  ) {
    const userId = `tg:${callback.from.id}`;
    const data = callback.data ?? "";
    if (data.startsWith("d:")) {
      const ack = answerCallback(callback.id);
      try {
        const response = await board({
          chat: callback.from.id,
          edit: callback.message.widget
            ? undefined
            : callback.message.message_id,
          action: data,
          en: await languageFor(callback.from.id),
        });
        await ack;
        return response;
      } catch {
        await ack;
        return send(
          callback.from.id,
          "Не получилось выполнить действие. Открой список заново через /all.",
        );
      }
    }
    const taskMatch =
      /^task:(today|tomorrow|after|week|month|custom|none|back|cancel):([0-9a-f-]{36})$/.exec(
        data,
      );
    if (taskMatch) {
      const [, action, draftId] = taskMatch;
      const chatId = callback.message.chat.id;
      const messageId = callback.message.message_id;
      try {
        const draft = await getDraft(userId);
        if (!draft || draft.id !== draftId) {
          await answerCallback(
            callback.id,
            "Это старый выбор. Отправьте задачу ещё раз.",
          );
          return new Response(null, { status: 200 });
        }
        if (action === "cancel") {
          await getDb()
            .delete(botTaskDrafts)
            .where(
              and(
                eq(botTaskDrafts.userId, userId),
                eq(botTaskDrafts.id, draftId),
              ),
            );
          await answerCallback(callback.id);
          return edit(chatId, messageId, "Добавление отменено.");
        }
        if (action === "custom") {
          await getDb()
            .update(botTaskDrafts)
            .set({ stage: "custom_date" })
            .where(
              and(
                eq(botTaskDrafts.userId, userId),
                eq(botTaskDrafts.id, draftId),
              ),
            );
          await answerCallback(callback.id);
          return edit(
            chatId,
            messageId,
            `«${draft.title}»\n\nНапишите дату сообщением: 14.12 или 14.12.2026`,
            {
              inline_keyboard: [
                [
                  { text: "← Назад", callback_data: `task:back:${draftId}` },
                  { text: "Отмена", callback_data: `task:cancel:${draftId}` },
                ],
              ],
            },
          );
        }
        if (action === "back") {
          await getDb()
            .update(botTaskDrafts)
            .set({ stage: "choosing_date" })
            .where(
              and(
                eq(botTaskDrafts.userId, userId),
                eq(botTaskDrafts.id, draftId),
              ),
            );
          await answerCallback(callback.id);
          return edit(
            chatId,
            messageId,
            `Когда выполнить «${draft.title}»?`,
            dateMarkup(draftId),
          );
        }
        const [claimed] = await getDb()
          .delete(botTaskDrafts)
          .where(
            and(
              eq(botTaskDrafts.userId, userId),
              eq(botTaskDrafts.id, draftId),
              eq(botTaskDrafts.stage, "choosing_date"),
            ),
          )
          .returning();
        if (!claimed) {
          await answerCallback(
            callback.id,
            "Сначала выберите дату или вернитесь назад.",
          );
          return new Response(null, { status: 200 });
        }
        const dueDate = quickDueDate(action as QuickDate);
        try {
          await createTask(userId, { title: claimed.title, dueDate });
        } catch (error) {
          await getDb()
            .insert(botTaskDrafts)
            .values(claimed)
            .onConflictDoNothing();
          throw error;
        }
        await answerCallback(callback.id);
        return edit(
          chatId,
          messageId,
          `Добавлено: ${claimed.title}\nСрок: ${displayDueDate(dueDate)}`,
        );
      } catch {
        await answerCallback(
          callback.id,
          "Не удалось добавить задачу. Попробуйте ещё раз.",
        );
        return new Response(null, { status: 200 });
      }
    }
    if (data === "lang:en" || data === "lang:ru") {
      await answerCallback(callback.id);
      const en = await menuLanguage(
        callback.from.id,
        data === "lang:en" ? "en" : "ru",
      );
      await telegram("sendMessage", {
        chat_id: callback.from.id,
        text: en ? "Language changed to English." : "Выбран русский язык.",
        disable_notification: true,
        reply_markup: removeKeyboard,
      }).catch(() => {});
      return settingsMessage(
        callback.from.id,
        userId,
        callback.message.message_id,
        en,
      );
    }
    const scopeMatch =
      /^reminders:scope:(all|urgent|urgent_important|off)$/.exec(data);
    const leadMatch =
      /^reminders:lead:(all|urgent|urgent_important):(5|15|30|60|180|1440)$/.exec(
        data,
      );
    const dateOnlyMatch = /^reminders:dateonly:(720|840|900|1080)$/.exec(data);
    if (
      data === "reminders:show" ||
      data === "reminders:choose" ||
      data === "reminders:dateonly" ||
      scopeMatch ||
      leadMatch ||
      dateOnlyMatch ||
      /^reminders:lead:(5|15|30|60|180|1440)$/.test(data)
    ) {
      try {
        const chatId = callback.message.chat.id;
        const messageId = callback.message.message_id;
        const en = await languageFor(chatId);
        if (data === "reminders:choose") {
          await answerCallback(callback.id);
          return reminderChoices(chatId, userId, messageId, en);
        }
        if (scopeMatch) {
          const scope = scopeMatch[1] as Scope;
          if (scope === "off") {
            const old = await getSetting(userId);
            await saveSetting(userId, "off", old?.leadMinutes ?? 60);
            await answerCallback(callback.id);
            return savedMessage(chatId, userId, messageId, en);
          }
          await answerCallback(callback.id);
          return leadMessage(chatId, userId, scope, messageId, en);
        }
        if (leadMatch) {
          const scope = leadMatch[1] as ActiveScope;
          const leadMinutes = Number(leadMatch[2]);
          await saveSetting(userId, scope, leadMinutes);
          await answerCallback(callback.id);
          return savedMessage(chatId, userId, messageId, en);
        }
        if (dateOnlyMatch) {
          const setting = await getSetting(userId);
          if (setting && setting.scope !== "off")
            await getDb()
              .update(reminderSettings)
              .set({
                dateOnlyMinutes: Number(dateOnlyMatch[1]),
                updatedAt: new Date().toISOString(),
              })
              .where(eq(reminderSettings.userId, userId));
          await answerCallback(callback.id);
          return savedMessage(chatId, userId, messageId, en);
        }
        if (data === "reminders:dateonly") {
          await answerCallback(callback.id);
          return dateOnlyMessage(chatId, userId, messageId, en);
        }
        await answerCallback(callback.id);
        return settingsMessage(chatId, userId, messageId, en);
      } catch {
        await answerCallback(
          callback.id,
          "Не удалось сохранить. Попробуйте ещё раз.",
        );
        return new Response(null, { status: 200 });
      }
    }
    await answerCallback(callback.id);
    return new Response(null, { status: 200 });
  }
  const message = update.message;
  if (
    message?.chat?.type !== "private" ||
    !message.chat.id ||
    !message.from?.id
  )
    return new Response(null, { status: 200 });
  const command = (message.text ?? message.caption ?? "").trim();
  const chat = message.chat.id,
    userId = "tg:" + message.from.id;
  if (chat !== message.from.id) return new Response(null, { status: 200 });
  try {
    // A keyboard WebView without a session can request a signed inline launch.
    // Treat the payload solely as navigation, never as identity or a task.
    if (message.web_app_data) {
      if (
        message.web_app_data.data !== "doonext:open" ||
        message.forward_origin
      )
        return new Response(null, { status: 200 });
      return await board({
        chat,
        en: await languageFor(chat),
        action: "d:app",
      });
    }
    const start =
      !!message.text &&
      !message.forward_origin &&
      /^\/(start|menu|help|en|ru)(?:@\w+)?(?:\s|$)/.exec(command)?.[1];
    if (start === "menu" || start === "start" ||
        (!message.forward_origin && /^\/app(?:@\w+)?(?:\s|$)/.test(message.text ?? ""))) {
      // Install the shared button before dropping a potentially working override.
      try {
        await telegram("setChatMenuButton", { menu_button: tasksMenu });
        await telegram("setChatMenuButton", {
          chat_id: chat, menu_button: { type: "default" },
        });
      } catch {
        console.warn("Could not restore Telegram tasks menu");
      }
    }
    if (start) {
      const en = await menuLanguage(
        chat,
        start === "en" || start === "ru" ? start : undefined,
      );
      if (start === "ru" || start === "en")
        return send(
          chat,
          en ? "Language changed to English." : "Выбран русский язык.",
          removeKeyboard,
        );
      if (start === "help")
        return send(
          chat,
          en
            ? "Forward a message or type “Call tomorrow at 17:00”. Times are in Moscow."
            : "Перешли сообщение или напиши «Завтра в 17 созвон». Время московское.",
          removeKeyboard,
        );
      return await board({ chat, en, action: "d:home" });
    }
    const { en, upgrade } = await navigationFor(
      chat,
      message.text && !message.forward_origin && !message.reply_to_message
        ? command
        : "",
    );
    if (upgrade) return await board({ chat, en, action: "d:home" });
    if (!message.forward_origin && message.text) {
      if (["Настроить", "Настройки", "Settings", "/settings"].includes(command))
        return await settingsMessage(chat, userId, undefined, en);
      if (command === "/cancel") {
        const db = getDb();
        await db.batch([
          db.delete(botTaskDrafts).where(eq(botTaskDrafts.userId, userId)),
          db
            .update(chatPrompts)
            .set({ expires: 0 })
            .where(like(chatPrompts.key, userId + ":%")),
        ]);
        return send(
          chat,
          en
            ? "Cancelled. Your tasks are unchanged."
            : "Ввод отменён. Дела остались на месте.",
          removeKeyboard,
        );
      }
      if (!message.reply_to_message && parseChatDate(command)) {
        const [draft] = await getDb()
          .delete(botTaskDrafts)
          .where(
            and(
              eq(botTaskDrafts.userId, userId),
              eq(botTaskDrafts.stage, "custom_date"),
            ),
          )
          .returning();
        if (draft) {
          try {
            await createTask(userId, {
              title: draft.title,
              dueDate: parseChatDate(command),
            });
          } catch (error) {
            await getDb()
              .insert(botTaskDrafts)
              .values(draft)
              .onConflictDoNothing();
            throw error;
          }
          return send(chat, "Добавлено · " + draft.title);
        }
      }
    }
    const media = message.photo?.length
      ? en
        ? "Photo"
        : "Фото"
      : message.voice
        ? en
          ? "Voice note"
          : "Голосовая заметка"
        : message.document
          ? message.document.file_name || (en ? "Document" : "Документ")
          : message.audio
            ? message.audio.title || (en ? "Audio" : "Аудио")
            : message.video
              ? en
                ? "Video"
                : "Видео"
              : "";
    if (!command && !media) return new Response(null, { status: 200 });
    const reply = message.reply_to_message;
    const cardId =
      reply?.from?.id && String(reply.from.id) === env.TELEGRAM_BOT_ID
        ? reply.reply_markup?.inline_keyboard
            ?.flat()
            .map(
              (btn) =>
                /^d:(?:progress|more|details|when|todayDue|tomorrow|date|preview|editTask):([a-f0-9-]{36})$/.exec(
                  btn.callback_data || "",
                )?.[1],
            )
            .find(Boolean)
        : undefined;
    return await board({
      chat,
      en,
      cardId,
      command: command || media,
      message: message.message_id,
      reply: message.reply_to_message?.message_id,
      forward: !!message.forward_origin || !!media,
    });
  } catch {
    return send(
      chat,
      "Не получилось сохранить изменения. Проверь /all перед повтором.",
    );
  }
}
