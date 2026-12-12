import { env } from "cloudflare:workers";
import { eq, sql } from "drizzle-orm";
import { getDb } from "../db";
import { chatPreferences } from "../db/schema";

export const b = (text: string, callback_data: string) => ({
  text,
  callback_data,
});
export type Rows = ReturnType<typeof b>[][];
export function keyboard(en: boolean) {
  const rows = en
    ? [
        ["What's next?", "Today"],
        ["This week", "All tasks"],
        ["Widget", "Settings"],
      ]
    : [
        ["Что дальше?", "Сегодня"],
        ["На неделе", "Все дела"],
        ["Виджет", "Настройки"],
      ];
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

// A reply keyboard and inline controls cannot be attached to the same message.
// Send one silent, versioned introduction per chat and keep all subsequent actions inline.
export async function welcome(
  chat: number,
  force: boolean,
  lang?: "ru" | "en",
) {
  const userId = "tg:" + chat,
    db = getDb(),
    version = 1;
  const previous = (
    await db
      .select()
      .from(chatPreferences)
      .where(eq(chatPreferences.userId, userId))
  )[0];
  const language = lang || previous?.language || "ru",
    en = language === "en";
  if (!force && previous?.menuVersion === version) return en;
  const fields = { menuVersion: version, ...(lang ? { language: lang } : {}) };
  const [fresh] = await db
    .insert(chatPreferences)
    .values({ userId, language, menuVersion: version })
    .onConflictDoUpdate({
      target: chatPreferences.userId,
      set: fields,
      setWhere: force
        ? undefined
        : sql`${chatPreferences.menuVersion} < ${version}`,
    })
    .returning();
  if (fresh) {
    try {
      await telegram("sendMessage", {
        chat_id: chat,
        disable_notification: true,
        text: en
          ? "Forward a task or type “Call tomorrow at 17:00”. Pick a time budget with What’s next? to resume. Times are in Moscow.\n/menu · /widget · /ru"
          : "Перешли задание или напиши «Завтра в 17 созвон». Когда освободишься, нажми «Что дальше?». Время московское.\n/menu — кнопки · /widget — обзор · /en",
        reply_markup: keyboard(en),
      });
    } catch {
      await db
        .update(chatPreferences)
        .set({ menuVersion: 0 })
        .where(eq(chatPreferences.userId, userId));
    }
  }
  return en;
}
