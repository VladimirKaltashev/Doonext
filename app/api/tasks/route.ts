import { createTask, listTasks } from "../../../lib/tasks";
import { telegramError, telegramUserId } from "../../../lib/telegram-auth";
import { keyboardCookie } from "../../../lib/telegram-session";
import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { getDb } from "../../../db";
import { reminderSettings, migrationClaims } from "../../../db/schema";

export async function GET(request: Request) {
  let userId: string;
  try {
    userId = await telegramUserId(request);
  } catch (error) {
    return telegramError(error);
  }
  try {
    const [rows, claimed, [settings]] = await Promise.all([
      listTasks(userId),
      getDb()
        .select()
        .from(migrationClaims)
        .where(eq(migrationClaims.id, "initial")),
      getDb()
        .select({ scope: reminderSettings.scope })
        .from(reminderSettings)
        .where(eq(reminderSettings.userId, userId)),
    ]);
    const headers = new Headers({ "Cache-Control": "private, no-store" });
    // Only a verified Telegram launch can prepare later keyboard opens.
    if (request.headers.get("x-telegram-init-data") && env.TELEGRAM_BOT_TOKEN)
      headers.set(
        "Set-Cookie",
        await keyboardCookie(userId, env.TELEGRAM_BOT_TOKEN),
      );
    return Response.json(
      {
        tasks: rows,
        reminderScope: settings?.scope,
        canImport: Boolean(
          env.MIGRATION_PAYLOAD && env.MIGRATION_KEY && !claimed.length,
        ),
      },
      { headers },
    );
  } catch {
    return Response.json(
      { error: "Не удалось загрузить задачи" },
      { status: 500 },
    );
  }
}
export async function POST(request: Request) {
  let userId: string;
  try {
    userId = await telegramUserId(request);
  } catch (error) {
    return telegramError(error);
  }
  try {
    return Response.json(
      { task: await createTask(userId, await request.json()) },
      { status: 201 },
    );
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Ошибка" },
      { status: 400 },
    );
  }
}
