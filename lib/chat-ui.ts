import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { getDb } from "../db";
import { chatPreferences } from "../db/schema";

export const b = (text: string, callback_data: string) => ({
  text,
  callback_data,
});
export type Rows = ReturnType<typeof b>[][];
export function keyboard(en: boolean) {
  const rows = en ? [["Up next", "What's next?"]] : [["Обзор", "Что дальше?"]];
  return {
    keyboard: rows.map((row) => row.map((text) => ({ text }))),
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

export async function languageFor(chat: number) {
  const [prefs] = await getDb()
    .select()
    .from(chatPreferences)
    .where(eq(chatPreferences.userId, "tg:" + chat));
  return prefs?.language === "en";
}

// Only install a reply keyboard on navigation. A normal capture needs a single
// message with inline date buttons, including on the first use after an update.
export async function menuLanguage(chat: number, language?: "ru" | "en") {
  const db = getDb(),
    userId = "tg:" + chat;
  const [saved] = await db
    .insert(chatPreferences)
    .values({ userId, language: language ?? "ru", menuVersion: 3 })
    .onConflictDoUpdate({
      target: chatPreferences.userId,
      set: { menuVersion: 3, ...(language ? { language } : {}) },
    })
    .returning();
  return saved.language === "en";
}
