import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { getDb } from "../db";
import { chatPreferences } from "../db/schema";
import { keyboardTag } from "./telegram-session";
import { siteUrl } from "./telegram-webhook";

const menuVersion = 4;

export const b = (text: string, callback_data: string) => ({
  text,
  callback_data,
});
export type Rows = ReturnType<typeof b>[][];
export async function keyboard(chat: number, en: boolean) {
  const token = env.TELEGRAM_BOT_TOKEN;
  const tag = token ? await keyboardTag("tg:" + chat, token) : "";
  const launch = {
    text: en ? "Open tasks" : "Открыть задачи",
    web_app: { url: siteUrl + "?keyboard=" + tag },
  };
  return {
    keyboard: [[launch]],
    one_time_keyboard: false,
    resize_keyboard: true,
    is_persistent: true,
    input_field_placeholder: en
      ? "Call tomorrow at 17:00"
      : "Например, завтра в 17 созвон",
  };
}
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

// Replace a stale keyboard when its owner uses it. Do not send a second
// message on ordinary captures or reinterpret forwarded task titles.
export async function navigationFor(chat: number, text: string) {
  const prefs = await preferencesFor(chat);
  const upgrade =
    (prefs?.menuVersion ?? 0) < menuVersion &&
    ["Обзор", "Что дальше?", "Up next", "What's next?"].includes(text);
  if (upgrade) await menuLanguage(chat);
  return { en: prefs?.language === "en", upgrade };
}

// Only install a reply keyboard on navigation. A normal capture needs a single
// message with inline date buttons, including on the first use after an update.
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
