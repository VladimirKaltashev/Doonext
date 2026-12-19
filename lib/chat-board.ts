import { and, eq } from "drizzle-orm";
import { getDb } from "../db";
import { tasks } from "../db/schema";
import {
  moscowToday,
  quickDueDate,
  moveIntent,
  parseChatDate,
} from "./bot-task-dates";
import { proposedSteps, type Item } from "./next-task";
import { deleteTask, updateTask } from "./tasks";
import { widgetHtml, widgetData } from "./chat-widget";
import { b, removeKeyboard, telegram, type Rows } from "./chat-ui";
import { clip, view } from "./chat-views";
import { siteUrl } from "./telegram-webhook";
import { commands, taskInput } from "./chat-input";

type Input = {
  chat: number;
  en?: boolean;
  message?: number;
  reply?: number;
  cardId?: string;
  edit?: number;
  command?: string;
  action?: string;
  forward?: boolean;
  widget?: string;
};
export async function board(input: Input) {
  const { chat, edit, command = "", widget, en = false } = input,
    userId = "tg:" + chat;
  const {
    tr,
    nav,
    render,
    missing,
    label,
    prompts,
    budget,
    overview,
    choice,
    panel,
  } = view(chat, en, edit);
  const { change, add, addSteps, ask, promptFor, answer } = taskInput(chat);
  const db = getDb();
  const own = eq(tasks.userId, userId);
  const one = async (id: string) =>
    (
      await db
        .select()
        .from(tasks)
        .where(and(own, eq(tasks.id, id)))
    )[0];
  const active = () =>
    db.query.tasks
      .findMany({
        columns: { sourceText: false, captureKey: false },
        where: and(own, eq(tasks.completed, false)),
      })
      .then((rows) =>
        rows.map((row) => ({ ...row, sourceText: null, captureKey: null })),
      );
  const today = moscowToday();
  const home = async (text: string) =>
    Response.json({
      method: "sendMessage",
      chat_id: chat,
      text,
      reply_markup: removeKeyboard,
    });
  const children = (id: string) =>
    db
      .select({ id: tasks.id, title: tasks.title, completed: tasks.completed })
      .from(tasks)
      .where(and(own, eq(tasks.parentId, id)))
      .orderBy(tasks.createdAt);
  const pause = (id: string) =>
    change(id, { inProgress: false, pausedUntil: quickDueDate("tomorrow") });
  const done = (id: string) =>
    updateTask(userId, id, { completed: true, inProgress: false });
  // Capture is complete before any buttons appear. No extra Telegram message or
  // project/notification queries are required for an ordinary new task.
  const openApp = {
    text: tr("Открыть задачи", "Open tasks"),
    web_app: { url: siteUrl },
  };
  function saved(t: Item) {
    if (t.completed) return card(t);
    return render(
      [tr("✅ Задача сохранена", "✅ Task saved"), t.title,
       t.dueDate ? label(t) : tr("Без срока", "No deadline")].join("\n"),
      [[b(tr("Изменить", "Edit"), "d:details:" + t.id), openApp]],
    );
  }

  function receipt(t: Item) {
    if (t.completed) return card(t);
    const act = (name: string, key: string) => b(name, "d:" + key + ":" + t.id);
    const steps = proposedSteps(t.sourceText || t.title);
    const when = label(t);
    const summary = [tr("✅ Задача добавлена", "✅ Task added"), t.title, when].filter(Boolean).join("\n");
    if (steps.length)
      return render(summary, [
        [
          act(tr("Предложить этапы", "Suggest steps"), "preview"),
          act(tr("Срок", "Deadline"), "when"),
        ],
      ]);
    if (t.dueDate) return saved(t);
    const question =
      /(?:^|\s)(?:сдать|сдача|дз|дедлайн|отчёт|отчет)(?:\s|$)/iu.test(t.title)
        ? tr("Когда сдавать?", "When is it due?")
        : tr("На когда?", "When?");
    return render(summary + "\n" + question, [
      [
        act(tr("Сегодня", "Today"), "todayDue"),
        act(tr("Завтра", "Tomorrow"), "tomorrow"),
      ],
      [
        act(tr("Другая дата", "Other date"), "date"),
        act(tr("Без срока", "No deadline"), "keep"),
      ],
    ]);
  }

  async function card(
    t: Item,
    notice = "",
    extra: Rows = [],
  ): Promise<Response> {
    if (!t) return missing();
    const act = (name: string, key: string) => b(name, "d:" + key + ":" + t.id);
    if (t.completed) {
      const next = t.parentId
        ? (await children(t.parentId)).find((s) => !s.completed)
        : null;
      const summary = next
        ? tr("\nДальше · ", "\nNext · ") + next.title
        : t.parentId
          ? tr("\nВсе этапы готовы.", "\nAll steps done.")
          : "";
      return render(tr("Выполнено · ", "Completed · ") + t.title + summary, [
        [
          act(tr("Вернуть", "Undo"), "undo"),
          next
            ? b(tr("Продолжить", "Continue"), "d:open:" + next.id)
            : t.parentId
              ? b(tr("К проекту", "Project"), "d:open:" + t.parentId)
              : b(tr("Обзор", "Up next"), "d:panel"),
        ],
      ]);
    }
    const [steps, parent] = await Promise.all([
      t.parentId ? [] : children(t.id),
      t.parentId ? one(t.parentId) : null,
    ]);
    const pending = steps.filter((s) => !s.completed);
    const paused = t.pausedUntil && t.pausedUntil > today;
    const note = t.resumeNote || parent?.resumeNote;
    const parts = [
      notice,
      parent?.title,
      t.title,
      label(t),
      parent?.dueDate &&
        tr("Срок проекта · ", "Project due · ") + label(parent),
      t.unitsTotal
        ? tr("Прогресс · ", "Progress · ") + t.unitsDone + " / " + t.unitsTotal
        : "",
      paused
        ? tr("Пауза до завтра", "Paused until tomorrow")
        : t.inProgress
          ? tr("В фокусе", "In focus")
          : "",
      note ? tr("Остановился здесь · ", "Resume here · ") + note : "",
      steps.length
        ? tr("Этапы · ", "Steps · ") +
          (steps.length - pending.length) +
          tr(" из ", " of ") +
          steps.length
        : "",
      pending.length ? tr("Дальше · ", "Next · ") + pending[0].title : "",
    ];
    const primary = pending.length
      ? b(tr("Открыть этап", "Open step"), "d:open:" + pending[0].id)
      : act(tr("Отметить выполненной", "Mark complete"), "done");
    const secondary = paused
      ? act(tr("Продолжить", "Resume"), "go")
      : t.inProgress
        ? act(tr("На паузу", "Pause"), "pause")
        : act(tr("Срок", "Deadline"), "when");
    const rows: Rows = [
      [
        primary,
      ],
      [
        ...(extra.length ? [] : [secondary]),
        act(tr("Ещё", "More"), "more"),
      ],
      ...extra,
    ];
    return render(parts.filter(Boolean).join("\n"), rows);
  }
  if (widget) {
    const answerWidget = (data: string) =>
      Response.json({
        method: "answerWidgetQuery",
        widget_query_id: widget,
        data,
      });
    try {
      const matches = /^pick:(10|30|60)$/.exec(input.action || "");
      const action = /^(open|done|pause):([a-zA-Z0-9_-]{1,48})$/.exec(
        input.action || "",
      );
      let notice = "";
      if (action) {
        const [, what, id] = action;
        const t = await one(id);
        if (!t || t.completed) notice = tr("Список обновлён", "List updated");
        else if (what === "open") {
          const payload = (await (await card(t)).json()) as Record<
            string,
            unknown
          >;
          delete payload.method;
          await telegram("sendMessage", {
            ...payload,
            disable_notification: true,
          });
          notice = tr("Карточка в чате", "Opened in chat");
        } else if (what === "done") {
          if ((await children(id)).some((c) => !c.completed))
            notice = tr("Ещё есть этапы", "Steps remaining");
          else {
            await done(id);
            notice = tr("Готово", "Done");
          }
        } else {
          await pause(id);
          notice = tr("До завтра", "Paused for today");
        }
      }
      return answerWidget(
        widgetData(
          await active(),
          today,
          matches ? Number(matches[1]) : 0,
          en,
          notice,
        ),
      );
    } catch {
      return answerWidget(
        JSON.stringify({
          rows: [],
          en,
          minutes: 0,
          notice: tr("Проверь список через /all", "Check /all"),
        }),
      );
    }
  }
  if (
    input.reply &&
    input.message &&
    !input.forward &&
    !command.startsWith("/")
  ) {
    const prompt = await promptFor(input.reply);
    if (prompt) {
      const t = await one(prompt.taskId);
      if (!t) return missing();
      if (prompt.expires < Date.now() || t.completed)
        return card(
          t,
          tr("Открой действие заново.", "Start the action again."),
        );
      const updated = await answer(t, prompt.mode, command, input.message);
      if (!updated)
        return render(prompts[prompt.mode], [
          [b(tr("Повторить", "Try again"), "d:" + prompt.mode + ":" + t.id)],
        ]);
      return prompt.mode === "date" ? saved(updated) : card(updated);
    }
  }
  // An explicit reply to a signed-in bot card keeps its task context.
  if (
    input.cardId &&
    input.message &&
    !input.forward &&
    command &&
    !command.startsWith("/")
  ) {
    const t = await one(input.cardId);
    if (!t || t.completed) return card(t);
    const note =
      /^(?:остановился|остановилась|продолжить с|resume at|note|заметка)\s*[:—-]?\s+([\s\S]+)/iu.exec(
        command,
      );
    if (note || /^\d+\s*\/\s*\d+$/.test(command)) {
      const mode = note ? "note" : "count";
      const updated = await answer(
        t,
        mode,
        note?.[1] || command,
        input.message,
      );
      return card(
        updated || t,
        updated ? tr("Сохранил", "Saved") : prompts[mode],
      );
    }
    if (
      !t.dueDate &&
      !/^(?:на|перенеси на|move to)\s/iu.test(command) &&
      moveIntent("move task to " + command)
    ) {
      const updated = await answer(t, "date", command, input.message);
      if (updated) return saved(updated);
    }
    const shift = /^(?:на|перенеси на|move to)\s+(.+)$/iu.exec(command);
    if (shift) {
      const date = moveIntent("move task to " + shift[1]);
      if (!date) return card(t, prompts.date);
      return render(
        t.title +
          "\n" +
          tr("Перенести на ", "Move to ") +
          date.date.split("-").reverse().join(".") +
          (date.time || t.dueTime ? " " + (date.time || t.dueTime) : "") +
          "?",
        [
          [
            b(
              tr("Перенести", "Move"),
              "d:set:" +
                t.id +
                ":" +
                date.date.replaceAll("-", "") +
                (date.time?.replace(":", "") || ""),
            ),
            b(tr("Отмена", "Cancel"), "d:open:" + t.id),
          ],
        ],
      );
    }
    if (
      !Object.hasOwn(commands, command) &&
      !Object.hasOwn(commands, command.toLowerCase())
    )
      return card(
        t,
        tr(
          "Ответь «12/30», «на пятницу» или «заметка …». Новое дело отправь отдельно.",
          "Reply with “12/30”, “move to Friday” or “note …”. Send new tasks separately.",
        ),
      );
  }
  if (!input.forward && command) {
    const free =
      /^(?:есть|у меня есть|i have) (10|30|60) (?:мин|минут|minutes|min)[.!]?$/iu.exec(
        command,
      );
    if (free) input.action = "d:pick:" + free[1] + ":0";
    const move = moveIntent(command);
    if (move) {
      const choices = (await active()).filter((t) =>
        t.title.toLowerCase().includes(move.query),
      );
      if (!choices.length)
        return render(
          tr(
            "Не нашёл такое дело. Проверь название.",
            "No matching task. Check the title.",
          ),
        );
      const date = move.date.replaceAll("-", ""),
        hour = move.time?.replace(":", "") || "";
      const rows = choices
        .slice(0, 5)
        .map((t) => [b(clip(t.title), "d:set:" + t.id + ":" + date + hour)]);
      return render(
        tr("Перенести на ", "Move to ") +
          move.date.split("-").reverse().join(".") +
          " " +
          (move.time || "") +
          "?",
        [...rows, [b(tr("Отмена", "Cancel"), "d:all")]],
      );
    }
  }
  const lookup = input.forward
    ? undefined
    : [command, command.toLowerCase()].find((k) => Object.hasOwn(commands, k));
  const action = input.action?.slice(2) || (lookup ? commands[lookup] : "");
  if (!action) {
    if (!input.forward && command.startsWith("/"))
      return home(
        tr(
          "Нажми «Задачи» рядом с полем ввода или пришли новое дело.",
          "Tap Задачи or send a task.",
        ),
      );
    if (!input.message || !command)
      return home(
        tr(
          "Пришли текст или добавь подпись к файлу.",
          "Send text or add a caption to your file.",
        ),
      );
    return receipt(await add(command, input.message));
  }
  const [mode, id, arg] = action.split(":");
  if (mode === "next") return budget();
  if (mode === "app")
    return Response.json({
      method: "sendMessage",
      chat_id: chat,
      text: tr("Doonext · Мои задачи", "Doonext · My tasks"),
      reply_markup: {
        inline_keyboard: [
          [
            {
              text: tr("Открыть задачи", "Open tasks"),
              web_app: { url: siteUrl },
            },
          ],
        ],
      },
    });
  if (
    [
      "today",
      "week",
      "all",
      "pick",
      "widget",
      "panel",
      "home",
      "late",
    ].includes(mode)
  ) {
    const items = await active();
    if (mode === "widget") {
      try {
        await telegram("sendWidget", {
          chat_id: chat,
          html: widgetHtml,
          allow_queries: true,
          protect_content: true,
          disable_notification: true,
          chat_data: widgetData(items, today, 0, en),
          reply_markup: { inline_keyboard: [nav] },
        });
        return new Response(null, { status: 200 });
      } catch (error) {
        const tag =
          error instanceof Error &&
          /^Telegram [0-9]{3}( [A-Za-z_ ]+)?$/.test(error.message)
            ? error.message
            : "transport";
        console.warn("Doonext widget fallback · " + tag);
        return panel(items, today);
      }
    }
    if (mode === "panel" || mode === "home")
      return panel(items, today, mode === "home");
    if (mode === "pick") {
      const selected = choice(items, today, Number(id), Number(arg) || 0);
      if (!selected)
        return render(
          tr(
            "Подходящих дел нет. Выбери другое время или вернись к отложенным.",
            "Nothing fits. Try a different time budget or review paused tasks.",
          ),
        );
      return card(await one(selected.t.id), selected.why, selected.rows);
    }
    return overview(items, today, mode, id);
  }
  const t = await one(id);
  if (!t) return missing();
  const btn = (name: string, key: string) => b(name, "d:" + key + ":" + id);
  const back = [btn(tr("Назад", "Back"), "open")];
  if (mode === "undo") {
    if (t.parentId && (await one(t.parentId))?.completed)
      return render(tr("Сначала верни проект.", "Reopen the project first."), [
        [b(tr("К проекту", "Project"), "d:open:" + t.parentId)],
      ]);
    return card(await updateTask(userId, id, { completed: false }));
  }
  if (t.completed) return card(t);
  if (Object.hasOwn(prompts, mode)) {
    if (mode === "steps" && t.parentId) return card(t);
    return ask(t, mode, prompts[mode]);
  }
  switch (mode) {
    case "details":
    case "open":
      return card(t);
    case "unfocus":
      return card(await change(id, { inProgress: false }));
    case "go": {
      if (t.parentId) await change(t.parentId, { pausedUntil: null });
      return card(await change(id, { inProgress: true, pausedUntil: null }));
    }
    case "pause":
      return card(
        await pause(id),
        tr("Срок остался прежним.", "Deadline unchanged."),
        [
          [
            btn(
              tr("Запомнить, где остановился", "Save a note for later"),
              "note",
            ),
          ],
        ],
      );
    case "done": {
      if ((await children(id)).some((c) => !c.completed))
        return card(
          t,
          tr(
            "Остались незавершённые этапы.",
            "Finish the remaining steps first.",
          ),
        );
      return card(await done(id));
    }
    case "preview":
    case "accept": {
      const proposal = proposedSteps(t.sourceText || t.title);
      if (!proposal.length || t.parentId || (await children(t.id)).length)
        return card(t);
      if (mode === "preview")
        return render(
          [
            clip(t.title, 100),
            ...proposal.map((s) => "○ " + clip(s, 105)),
          ].join("\n"),
          [[btn(tr("Создать этапы", "Create steps"), "accept")], back],
        );
      await addSteps(t, proposal, "auto:" + t.id);
      return card(t);
    }
    case "progress":
      return render(t.title, [
        [
          btn(tr("Оставить заметку", "Note"), "note"),
          btn(tr("Указать объём", "Set progress"), "count"),
        ],
        ...(!t.parentId
          ? [
              [
                btn(tr("Добавить этапы", "Add steps"), "steps"),
                btn(tr("Все этапы", "All steps"), "list"),
              ],
            ]
          : []),
        ...(t.parentId
          ? [[b(tr("К проекту", "Project"), "d:open:" + t.parentId)]]
          : []),
        back,
      ]);
    case "list": {
      const steps = await children(id);
      const page = Math.min(
        Number(arg) || 0,
        Math.max(0, Math.ceil(steps.length / 8) - 1),
      );
      const rows = steps
        .slice(page * 8, page * 8 + 8)
        .map((s) => [
          b((s.completed ? "✓ " : "○ ") + clip(s.title), "d:open:" + s.id),
        ]);
      if (page) rows.push([b("←", "d:list:" + id + ":" + (page - 1))]);
      if (steps.length > (page + 1) * 8)
        rows.push([b("→", "d:list:" + id + ":" + (page + 1))]);
      return render(t.title + " · " + steps.length, [
        ...rows,
        [btn(tr("Добавить этапы", "Add steps"), "steps")],
        back,
      ]);
    }
    case "when":
      return render(
        t.title + tr("\nНовый срок · МСК", "\nNew deadline · Moscow time"),
        [
          [
            btn(tr("Сегодня", "Today"), "todayDue"),
            btn(tr("Завтра", "Tomorrow"), "tomorrow"),
          ],
          [
            btn(tr("Другая дата", "Custom date"), "date"),
            ...(t.dueDate
              ? [btn(tr("Снять срок", "No deadline"), "clear")]
              : []),
          ],
          back,
        ],
      );
    case "set": {
      if (!/^\d{8}(?:([01]\d|2[0-3])[0-5]\d)?$/.test(arg)) return card(t);
      const date = parseChatDate(
        arg.slice(0, 4) + "-" + arg.slice(4, 6) + "-" + arg.slice(6, 8),
      );
      if (!date)
        return card(t, tr("Дата уже прошла.", "This date has passed."));
      return saved(
        await updateTask(userId, id, {
          dueDate: date,
          dueTime:
            arg.length === 12
              ? arg.slice(8, 10) + ":" + arg.slice(10)
              : t.dueTime,
        }),
      );
    }
    case "keep":
      return saved(t);
    case "todayDue":
    case "tomorrow":
    case "clear":
      return saved(
        await updateTask(userId, id, {
          dueDate:
            mode === "clear"
              ? null
              : mode === "tomorrow"
                ? quickDueDate("tomorrow")
                : today,
        }),
      );
    case "more": {
      const focus = t.inProgress
        ? btn(tr("Убрать из фокуса", "Remove focus"), "unfocus")
        : btn(tr("В фокус", "Focus"), "go");
      const paused = t.pausedUntil && t.pausedUntil > today;
      return render(t.title, [
        [
          btn(tr("Прогресс", "Progress"), "progress"),
          ...(paused || t.inProgress
            ? [btn(tr("Срок", "Deadline"), "when")]
            : []),
        ],
        [
          focus,
          ...(!paused && !t.inProgress
            ? [btn(tr("Пауза до завтра", "Pause for today"), "pause")]
            : []),
        ],
        [btn(tr("Изменить", "Edit"), "editTask"), ...back],
      ]);
    }
    case "editTask": {
      const parent = t.parentId ? await one(t.parentId) : null;
      const original = parent?.captureKey ? parent : t;
      return render(t.title, [
        [
          btn(tr("Название", "Title"), "rename"),
          btn(tr("Длительность", "Duration"), "duration"),
        ],
        ...(original.sourceText || original.captureKey?.split(":").length === 3
          ? [[b(tr("Исходник", "Original"), "d:source:" + original.id)]]
          : []),
        [
          btn(tr("Удалить…", "Delete…"), "confirm"),
          btn(tr("Назад", "Back"), "more"),
        ],
      ]);
    }
    case "confirm":
      return render(
        tr(
          "Удалить задачу и все её этапы?",
          "Delete this task and its steps?",
        ) +
          "\n" +
          t.title,
        [[btn(tr("Удалить навсегда", "Delete permanently"), "remove")], back],
      );
    case "remove":
      await deleteTask(userId, id);
      return render(tr("Задача удалена.", "Deleted."));
    case "source":
      return render((t.sourceText || t.title).slice(0, 4096), [
        ...(t.captureKey?.split(":").length === 3
          ? [[btn(tr("Открыть исходник", "Show original"), "original")]]
          : []),
        back,
      ]);
    case "original": {
      const messageId = t.captureKey?.startsWith(userId + ":")
        ? Number(t.captureKey.slice(userId.length + 1))
        : 0;
      if (messageId && Number.isSafeInteger(messageId)) {
        try {
          await telegram("copyMessage", {
            chat_id: chat,
            from_chat_id: chat,
            message_id: messageId,
            disable_notification: true,
            protect_content: true,
          });
          return new Response(null, { status: 200 });
        } catch {
          /* Deleted or protected media may be unavailable. */
        }
      }
      return render(
        tr(
          "Исходник недоступен. Сохранился текст.",
          "Original unavailable. Saved text follows.",
        ) +
          "\n" +
          (t.sourceText || t.title).slice(0, 3980),
        [back],
      );
    }
    default:
      return card(t);
  }
}
