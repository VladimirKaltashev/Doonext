import { agenda, suggest, upcoming, type Item } from "./next-task";
import { quickDueDate } from "./bot-task-dates";
import { b, menuHint, removeKeyboard, type Rows } from "./chat-ui";

export const clip = (s: string, n = 40) =>
  Array.from(s).length > n
    ? Array.from(s)
        .slice(0, n - 1)
        .join("") + "…"
    : s;
export function view(chat: number, en: boolean, edit?: number) {
  const tr = (ru: string, eng: string) => (en ? eng : ru);
  const nav = [
    b(tr("Что дальше?", "What's next?"), "d:next"),
    b(tr("Все дела", "All tasks"), "d:all"),
  ];
  const render = (text: string, rows: Rows = [nav]) =>
    Response.json({
      method: edit ? "editMessageText" : "sendMessage",
      chat_id: chat,
      message_id: edit,
      text,
      link_preview_options: { is_disabled: true },
      reply_markup: { inline_keyboard: rows },
    });
  const missing = () =>
    render(tr("Этой задачи уже нет.", "This task is no longer available."));
  const todayLabel = quickDueDate("today"),
    tomorrowLabel = quickDueDate("tomorrow");
  const dayLabel = (day?: string | null) =>
    day === todayLabel
      ? tr("Сегодня", "Today")
      : day === tomorrowLabel
        ? tr("Завтра", "Tomorrow")
        : day?.split("-").reverse().join(".");
  const label = (t: Item) =>
    [
      dayLabel(t.dueDate),
      t.dueTime,
      t.estimateMinutes && t.estimateMinutes + tr(" мин", " min"),
    ]
      .filter(Boolean)
      .join(" · ");
  const prompts: Record<string, string> = {
    steps: tr(
      "Напиши этапы по одному на строку. До 20 за раз.",
      "One step per line, up to 20 at once.",
    ),
    note: tr(
      "На чём остановился? Оставь себе пару строк.",
      "Where did you stop? Leave yourself a note.",
    ),
    count: tr(
      "Сколько готово из общего объёма? Например, 12/30.",
      "How much is done? For example, 12/30.",
    ),
    date: tr(
      "Когда сдавать? Например, 18.12 или 18.12 в 16:30.",
      "When is it due? Use DD.MM or DD.MM at 16:30.",
    ),
    duration: tr(
      "Сколько минут займёт дело? Пришли число.",
      "How many minutes will this take? Send a number.",
    ),
    rename: tr("Как назвать задачу?", "What should we call it?"),
  };
  const budget = () =>
    render(tr("Сколько времени есть?", "How much time do you have?"), [
      [10, 30, 60].map((m) => b(m + tr(" мин", " min"), "d:pick:" + m + ":0")),
    ]);
  async function panel(items: Item[], today: string, home = false) {
    const tasks = upcoming(items, today).slice(0, 3);
    const lines = tasks.map((t) => {
      const date = t.due?.slice(0, 10);
      const time = t.due?.slice(11);
      return [
        [dayLabel(date), time && (time !== "23:59" || t.dueTime) ? time : null]
          .filter(Boolean)
          .join(" "),
        t.project
          ? clip(t.project, 12) + " › " + clip(t.title, 16)
          : clip(t.title, 30),
      ]
        .filter(Boolean)
        .join(" · ");
    });
    const title = tasks.length
      ? tr("Ближайшие дела", "Up next")
      : items.length
        ? tr("Дела на паузе до завтра.", "Tasks are paused until tomorrow.")
        : tr(
            "Перешли задание или напиши «Завтра в 17 созвон». Время московское.",
            "Forward a task or type “Call tomorrow at 17:00”. Times are in Moscow.",
          );
    if (home)
      return Response.json({
        method: "sendMessage",
        chat_id: chat,
        text: [title, ...lines, "", menuHint(en)].join("\n"),
        reply_markup: removeKeyboard,
      });
    const rows = tasks.map((t, i) => [b(lines[i], "d:open:" + t.id)]);
    return render(title, [
      ...rows,
      [
        ...(items.length ? [nav[1]] : []),
        b(tr("Настройки", "Settings"), "reminders:show"),
      ],
    ]);
  }
  function overview(items: Item[], today: string, mode: string, id: string) {
    // Project cards already expose their unfinished steps. Keep separately dated or
    // focused steps accessible without repeating a whole checklist for one deadline.
    const all = agenda(items, today).filter(
      (t) => !t.parentId || t.dueDate || t.inProgress,
    );
    if (mode === "all")
      all.sort(
        (a, b) =>
          Number((a.due || "9999") < today) - Number((b.due || "9999") < today),
      );
    const late = all.filter((t) => t.due && t.due.slice(0, 10) < today);
    const week = quickDueDate("week")!;
    const list =
      mode === "late"
        ? late
        : mode === "today"
          ? all.filter((t) => t.due?.startsWith(today) || t.inProgress)
          : mode === "week"
            ? all.filter(
                (t) =>
                  t.due &&
                  t.due.slice(0, 10) >= today &&
                  t.due.slice(0, 10) < week,
              )
            : all;
    const page = Math.min(
      Math.max(0, Math.ceil(list.length / 5) - 1),
      Number(id) || 0,
    );
    const rows = list.slice(page * 5, page * 5 + 5).map((t) => {
      const stamp = t.due?.slice(5, 10).split("-").reverse().join(".");
      const hour = t.due?.slice(11);
      const time = hour && hour !== "23:59" ? hour : t.dueTime;
      return [
        b(
          (t.paused ? "Ⅱ " : t.inProgress ? "● " : "") +
            (t.parentId ? "↳ " : "") +
            clip(t.title, 26) +
            (stamp
              ? " · " +
                (mode === "today" && time && t.due?.startsWith(today)
                  ? time
                  : stamp)
              : ""),
          "d:open:" + t.id,
        ),
      ];
    });
    if (list.length > 5)
      rows.push([
        ...(page ? [b("←", "d:" + mode + ":" + (page - 1))] : []),
        ...((page + 1) * 5 < list.length
          ? [b("→", "d:" + mode + ":" + (page + 1))]
          : []),
      ]);
    if (late.length && ["week", "today"].includes(mode))
      rows.push([
        b(tr("Прошёл срок · ", "Overdue · ") + late.length, "d:late"),
      ]);
    rows.push(
      mode === "all"
        ? [
            b(tr("Сегодня", "Today"), "d:today"),
            b(tr("На неделе", "This week"), "d:week"),
          ]
        : [nav[1]],
    );
    const heading =
      mode === "today"
        ? tr("Сегодня", "Today")
        : mode === "week"
          ? tr("Ближайшие семь дней", "Next seven days")
          : mode === "late"
            ? tr("Прошёл срок", "Overdue")
            : tr("Все дела", "All tasks");
    return render(
      heading +
        " · " +
        list.length +
        (list.length
          ? ""
          : tr(
              "\nПерешли сообщение или напиши новое дело.",
              "\nForward a message or type a new task.",
            )),
      rows,
    );
  }
  function choice(
    items: Item[],
    today: string,
    minutes: number,
    index: number,
  ) {
    const options = suggest(items, today, minutes);
    if (!options.length) return null;
    const n = index % options.length,
      t = options[n];
    const date = t.due?.slice(0, 10);
    const why = [
      date === today
        ? tr("Срок сегодня", "Due today")
        : date && date < today
          ? tr("Срок прошёл", "Past due")
          : "",
      t.estimateMinutes
        ? tr("Хватит " + minutes + " мин", "Fits in " + minutes + " min")
        : tr(
            "Есть " + minutes + " мин на первый шаг",
            "Take " + minutes + " min for the first step",
          ),
      t.focused ? tr("в фокусе", "in focus") : "",
    ]
      .filter(Boolean)
      .join(" · ");
    const rows =
      options.length > 1
        ? [
            [
              b(
                tr("Другое дело", "Another task"),
                "d:pick:" + minutes + ":" + (n + 1),
              ),
            ],
          ]
        : [];
    return { t, why, rows };
  }
  return {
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
  };
}
