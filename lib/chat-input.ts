import { and, eq, lt } from "drizzle-orm";
import { getDb } from "../db";
import { tasks, chatPrompts } from "../db/schema";
import { captureText, parseChatDate } from "./bot-task-dates";
import { updateTask } from "./tasks";
import { readProgress, type Item } from "./next-task";
import { telegram } from "./chat-ui";
import { clip } from "./chat-views";

export const commands: Record<string, string> = {
  Сегодня: "today",
  "Что дальше?": "next",
  "На неделе": "week",
  "Все дела": "all",
  Виджет: "panel",
  Обзор: "panel",
  "Up next": "panel",
  "/panel": "panel",
  "/app": "app",
  "Открыть задачи": "app",
  "Open tasks": "app",
  "Ближайшие сроки": "week",
  Задачи: "all",
  Today: "today",
  "What's next?": "next",
  "This week": "week",
  "All tasks": "all",
  Widget: "panel",
  "/today": "today",
  "/next": "next",
  "/week": "week",
  "/all": "all",
  "/deadlines": "week",
  "/widget": "widget",
  "что на сегодня?": "today",
  "что у меня на неделе?": "week",
  "что мне сейчас сделать?": "next",
  "что у меня сегодня?": "today",
  "что дальше?": "next",
};
export function taskTitle(title: string) {
  // Shorten only explicit first-person requests. Preserve the unedited source separately.
  const short = title.replace(
    /^(?:мне (?:нужно|надо)|я (?:должен|должна)|i (?:need|have) to)\s+(?=\S)/iu,
    "",
  );
  const visible = short.replace(/(^|\s)дз(?=\s|[.,!?]|$)/giu, "$1ДЗ");
  return short === title
    ? visible
    : visible.charAt(0).toUpperCase() + visible.slice(1);
}
export function taskInput(chat: number) {
  const db = getDb(),
    userId = "tg:" + chat;
  const key = (message: number) => userId + ":" + message;
  const own = eq(tasks.userId, userId);
  const change = async (id: string, fields: Partial<Item>) =>
    (
      await db
        .update(tasks)
        .set(fields)
        .where(and(own, eq(tasks.id, id)))
        .returning()
    )[0];
  async function add(source: string, message: number) {
    const parsed = captureText(source);
    const captureKey = key(message);
    const [saved] = await db
      .insert(tasks)
      .values({
        ...parsed,
        title: taskTitle(parsed.title),
        id: crypto.randomUUID(),
        userId,
        captureKey,
        sourceText: source,
        createdAt: new Date().toISOString(),
      })
      .onConflictDoNothing()
      .returning();
    return (
      saved ??
      (
        await db
          .select()
          .from(tasks)
          .where(and(own, eq(tasks.captureKey, captureKey)))
      )[0]
    );
  }
  async function addSteps(t: Item, lines: string[], prefix: string) {
    if (
      t.parentId ||
      t.completed ||
      !lines.length ||
      lines.length > 20 ||
      lines.some((l) => l.length > 240)
    )
      return null;
    const base = Date.now();
    const inserts = lines.map((title, i) =>
      db
        .insert(tasks)
        .values({
          id: crypto.randomUUID(),
          userId,
          title,
          parentId: t.id,
          captureKey: prefix + ":" + i,
          createdAt: new Date(base + i).toISOString(),
        })
        .onConflictDoNothing(),
    );
    await db.batch([inserts[0], ...inserts.slice(1)]);
    return t;
  }
  async function ask(t: Item, mode: string, prompt: string) {
    const sent = await telegram("sendMessage", {
      chat_id: chat,
      text: clip(t.title, 80) + "\n" + prompt,
      reply_markup: { force_reply: true },
    });
    if (!sent?.message_id) throw new Error("Prompt failed");
    await db.insert(chatPrompts).values({
      key: key(sent.message_id),
      mode,
      taskId: t.id,
      expires: Date.now() + 86400000,
    });
    await db.delete(chatPrompts).where(lt(chatPrompts.expires, Date.now()));
    return new Response(null, { status: 200 });
  }
  const promptFor = async (reply: number) =>
    (
      await db
        .select()
        .from(chatPrompts)
        .where(eq(chatPrompts.key, key(reply)))
    )[0];
  async function answer(
    t: Item,
    mode: string,
    command: string,
    message: number,
  ) {
    if (!command) return null;
    switch (mode) {
      case "note":
        return command.length > 800
          ? null
          : change(t.id, { resumeNote: command });
      case "rename":
        return command.length > 240 ? null : change(t.id, { title: command });
      case "duration":
        return /^\d{1,4}$/.test(command) && Number(command)
          ? change(t.id, { estimateMinutes: Number(command) })
          : null;
      case "date": {
        const parsed = captureText("Срок " + command);
        const date = parseChatDate(command) ?? parsed.dueDate;
        if (!date || parsed.title !== "Срок") return null;
        return updateTask(userId, t.id, {
          dueDate: date,
          dueTime: parsed.dueTime ?? t.dueTime,
        });
      }
      case "count": {
        const progress = readProgress(command);
        return progress ? change(t.id, progress) : null;
      }
      case "steps":
        return addSteps(
          t,
          command
            .split("\n")
            .map((l) => l.trim())
            .filter(Boolean),
          key(message),
        );
      default:
        return null;
    }
  }
  return { change, add, addSteps, ask, promptFor, answer };
}
