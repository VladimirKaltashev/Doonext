import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { getDb } from "../db";
import { chatPreferences } from "../db/schema";


const menuVersion = 5;

export const b = (text: string, callback_data: string) => ({
  text,
  callback_data,
});
export type Rows = (ReturnType<typeof b> | { text: string; web_app: { url: string } })[][];
export const removeKeyboard = { remove_keyboard: true };
export const menuHint = (en: boolean) => en
  ? "Tap Задачи beside the message field to open your tasks. Shortcut: /app"
  : "Открывай задачи кнопкой «Задачи» рядом с полем ввода или через /app.";
export async function telegram(method: string, payload: object) {
  const res = await fetch(
    "https://api.telegram.org/bot" + env.TELEGRAM_BOT_TOKEN + "/" + method,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(4000),
    },
  );
  const body = (await res.json()) as {
    ok: boolean;
    description?: string;
    result?: { message_id: number };
  };
  if (!body.ok) {
    // Only permit short static error labels. Never log payloads, URLs, or chat IDs.
    const label = body.description?.match(
      /^(?:Bad Request: |Forbidden: )?([A-Za-z_ ]{1,72})$/,
    )?.[1];
    throw new Error("Telegram " + res.status + (label ? " " + label : ""));
  }
  return body.result;
}

async function preferencesFor(chat: number) {
  const [prefs] = await getDb()
    .select()
    .from(chatPreferences)
    .where(eq(chatPreferences.userId, "tg:" + chat));
  return prefs;
}

export async function languageFor(chat: number) {
  return (await preferencesFor(chat))?.language === "en";
}

export async function navigationFor(chat: number, text: string) {
  const prefs = await preferencesFor(chat);
  const upgrade =
    (prefs?.menuVersion ?? 0) < menuVersion &&
    ["Обзор", "Что дальше?", "Up next", "What's next?"].includes(text);
  if (upgrade) await menuLanguage(chat);
  // v4 used a persistent Web App keyboard. Remove it once, separately
  // from the task receipt so inline date controls remain available.
  if (!upgrade && prefs?.menuVersion === 4) {
    try {
      await telegram("sendMessage", {
        chat_id: chat, text: menuHint(prefs.language === "en"),
        disable_notification: true, reply_markup: removeKeyboard,
      });
      await menuLanguage(chat);
    } catch {
      // Retry on the next message without losing the current task.
    }
  }
  return { en: prefs?.language === "en", upgrade };
}

export async function menuLanguage(chat: number, language?: "ru" | "en") {
  const db = getDb(),
    userId = "tg:" + chat;
  const [saved] = await db
    .insert(chatPreferences)
    .values({ userId, language: language ?? "ru", menuVersion })
    .onConflictDoUpdate({
      target: chatPreferences.userId,
      set: { menuVersion, ...(language ? { language } : {}) },
    })
    .returning();
  return saved.language === "en";
}
