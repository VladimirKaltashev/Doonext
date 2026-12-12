import { env } from "cloudflare:workers";

export const siteUrl =
  "https://telegram-zadachi-vlad-2026.vladongold.chatgpt.site/";
const webhookUrl = siteUrl + "api/telegram/webhook";
let lastChecked = 0;

type TelegramResult<T> = { ok: boolean; result?: T; description?: string };
type WebhookInfo = { allowed_updates?: string[] };

export async function ensureCallbackUpdates() {
  if (Date.now() - lastChecked < 60 * 60_000) return;
  const token = env.TELEGRAM_BOT_TOKEN;
  const secret = env.TELEGRAM_WEBHOOK_SECRET;
  if (!token || !secret) return;

  const infoResponse = await fetch(
    `https://api.telegram.org/bot${token}/getWebhookInfo`,
  );
  const info = (await infoResponse.json()) as TelegramResult<WebhookInfo>;
  if (!infoResponse.ok || !info.ok || !info.result)
    throw new Error("Could not inspect Telegram webhook");
  const allowed = info.result.allowed_updates;
  if (
    allowed?.length &&
    (!allowed.includes("callback_query") ||
      !allowed.includes("widget_query") ||
      !allowed.includes("message"))
  ) {
    const response = await fetch(
      `https://api.telegram.org/bot${token}/setWebhook`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: webhookUrl,
          secret_token: secret,
          allowed_updates: [
            ...new Set([
              ...allowed,
              "message",
              "callback_query",
              "widget_query",
            ]),
          ],
        }),
      },
    );
    const result = (await response.json()) as TelegramResult<boolean>;
    if (!response.ok || !result.ok)
      throw new Error(
        `Could not enable Telegram callback updates: ${result.description ?? response.status}`,
      );
  }
  lastChecked = Date.now();
  await setupMenu(token);
}

// Fill missing entries without replacing owner-defined commands or descriptions.
async function setupMenu(token: string) {
  async function call<T>(method: string, payload: object = {}) {
    const response = await fetch(
      "https://api.telegram.org/bot" + token + "/" + method,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(2400),
      },
    );
    const data = (await response.json()) as TelegramResult<T>;
    if (!data.ok || !data.result) throw new Error("Menu configuration failed");
    return data.result;
  }
  const [old, about, menu] = await Promise.all([
    call<{ command: string; description: string }[]>("getMyCommands"),
    call<{ description: string }>("getMyDescription"),
    call<{ type: string; web_app?: { url: string } }>("getChatMenuButton"),
  ]);
  const additions = [
    ["panel", "Ближайшие дела"],
    ["menu", "Показать клавиатуру"],
    ["en", "English"],
    ["ru", "Русский"],
    ["today", "Сегодня"],
    ["next", "Выбрать дело по времени"],
    ["week", "Ближайшие семь дней"],
    ["all", "Все дела"],
    ["app", "Календарь и история в Mini App"],
    ["settings", "Настроить напоминания"],
  ]
    .filter(([name]) => !old.some((c) => c.command === name))
    .map(([command, description]) => ({ command, description }));
  if (additions.length && old.length + additions.length <= 100)
    await call("setMyCommands", { commands: [...old, ...additions] });
  // Replace only our own Mini App shortcut, keeping it available via /app.
  if (
    menu.type === "web_app" &&
    menu.web_app?.url.replace(/\/?$/, "/") === siteUrl &&
    (old.some((c) => c.command === "app") ||
      old.length + additions.length <= 100)
  )
    await call("setChatMenuButton", { menu_button: { type: "commands" } });
  if (!about.description)
    await call("setMyDescription", {
      description:
        "Перешли задание или напиши «Завтра в 17 созвон». Когда освободишься, выбери 10, 30 или 60 минут. Doonext предложит дело и покажет, где ты остановился.",
    });
}
