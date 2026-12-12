export type QuickDate =
  | "today"
  | "tomorrow"
  | "after"
  | "three"
  | "week"
  | "month"
  | "none";

export function moscowToday(now = new Date()) {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Moscow",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

function validDate(year: number, month: number, day: number) {
  const date = new Date(Date.UTC(year, month - 1, day, 12));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

export function quickDueDate(
  option: QuickDate,
  now = new Date(),
): string | null {
  if (option === "none") return null;
  const date = new Date(`${moscowToday(now)}T12:00:00Z`);
  if (option === "month") {
    const day = date.getUTCDate();
    date.setUTCDate(1);
    date.setUTCMonth(date.getUTCMonth() + 1);
    const lastDay = new Date(
      Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0),
    ).getUTCDate();
    date.setUTCDate(Math.min(day, lastDay));
  } else {
    date.setUTCDate(
      date.getUTCDate() +
        ({ today: 0, tomorrow: 1, after: 2, three: 3, week: 7 } as const)[
          option
        ],
    );
  }
  return date.toISOString().slice(0, 10);
}

export function parseChatDate(input: string, now = new Date()): string | null {
  const trimmed = input.trim();
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(trimmed);
  const local = /^(\d{1,2})[./](\d{1,2})(?:[./](\d{4}))?$/.exec(trimmed);
  if (!iso && !local) return null;
  const today = moscowToday(now);
  let year = iso
    ? Number(iso[1])
    : local?.[3]
      ? Number(local[3])
      : Number(today.slice(0, 4));
  const month = Number(iso ? iso[2] : local![2]);
  const day = Number(iso ? iso[3] : local![1]);
  if (
    !iso &&
    !local?.[3] &&
    validDate(year, month, day) &&
    `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}` <
      today
  )
    year++;
  if (!validDate(year, month, day)) return null;
  const date = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return date >= today ? date : null;
}

export function displayDueDate(value: string | null) {
  if (!value) return "без срока";
  return new Intl.DateTimeFormat("ru-RU", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Europe/Moscow",
  }).format(new Date(`${value}T12:00:00+03:00`));
}

const months =
  "января февраля марта апреля мая июня июля августа сентября октября ноября декабря".split(
    " ",
  );
const weekDays = [
  "воскресенье",
  "понедельник",
  "вторник",
  "среду",
  "четверг",
  "пятницу",
  "субботу",
];
const genitive = [
  "воскресенья",
  "понедельника",
  "вторника",
  "среды",
  "четверга",
  "пятницы",
  "субботы",
];
const englishDays = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
];
const tokens = new RegExp(
  String.raw`(?:^|\s)(?:(?:до|на|к|в|by|on)\s+)?(сегодня|завтра|послезавтра|today|tomorrow|${[...weekDays, ...genitive, ...englishDays].join("|")}|\d{1,2}\s+(?:${months.join("|")})(?:\s+\d{4})?|\d{1,2}[./]\d{1,2}(?:[./]\d{4})?|\d{4}-\d\d-\d\d)(?=\s|[,!;]|\.$|$)`,
  "giu",
);
function resolveDay(day: string, now: Date) {
  const weekday = Math.max(
    ...[weekDays, genitive, englishDays].map((days) => days.indexOf(day)),
  );
  if (weekday >= 0) {
    const d = new Date(moscowToday(now) + "T12:00:00Z");
    d.setUTCDate(d.getUTCDate() + ((weekday - d.getUTCDay() + 7) % 7));
    return d.toISOString().slice(0, 10);
  }
  if (["сегодня", "today"].includes(day)) return moscowToday(now);
  if (["завтра", "tomorrow", "послезавтра"].includes(day))
    return quickDueDate(day === "послезавтра" ? "after" : "tomorrow", now);
  const [date, month, year] = day.split(/\s+/);
  if (month)
    return parseChatDate(
      [date, months.indexOf(month) + 1, year].filter(Boolean).join("."),
      now,
    );
  return parseChatDate(day, now);
}

export function captureText(input: string, now = new Date()) {
  let title = input.trim();
  const estimate =
    /(?:^|\s)(\d{1,4})\s*(?:минут[ыу]?|мин|min|minutes?)(?=\s|$)/iu.exec(title);
  const estimateMinutes = Number(estimate?.[1]) || null;
  if (estimateMinutes && estimate) title = title.replace(estimate[0], " ");
  const days = Array.from(title.matchAll(tokens));
  const day = days.length === 1 ? days[0] : null;
  let dueDate = day ? resolveDay(day[1].toLowerCase(), now) : null;
  if (dueDate && day) title = title.replace(day[0], " ");
  const times = Array.from(
    title.matchAll(
      /(?:^|\s)(?:(?:в|до|at)\s+([01]?\d|2[0-3])(?::([0-5]\d))?|([01]?\d|2[0-3]):([0-5]\d))(?=\s|[,!;]|\.$|$)/giu,
    ),
  );
  const time = times.length === 1 ? times[0] : null;
  let dueTime: string | null = null;
  if (time && !days.length && (time[2] || time[4])) {
    const clock = new Date(now.getTime() + 10800000)
      .toISOString()
      .slice(11, 16);
    const target =
      (time[1] || time[3]).padStart(2, "0") + ":" + (time[2] || time[4]);
    if (target > clock) dueDate = moscowToday(now);
  }
  if (time && dueDate) {
    dueTime =
      (time[1] || time[3]).padStart(2, "0") +
      ":" +
      (time[2] || time[4] || "00");
    title = title.replace(time[0], " ");
  }
  title = title.replace(/^[\s,]+|[\s,]+$/g, "").replace(/\s+/g, " ");
  return {
    title: (title || input.trim()).slice(0, 240),
    dueDate,
    dueTime,
    estimateMinutes,
  };
}

// Only explicit reschedule intents enter the change flow. The user confirms the target.
export function moveIntent(text: string, now = new Date()) {
  const match =
    /^(?:перенеси|перенести|move|reschedule)\s+(.+?)\s+(?:на|to)\s+(.+)$/iu.exec(
      text.trim(),
    );
  if (!match) return null;
  const parsed = captureText("Срок " + match[2], now);
  return parsed.dueDate && parsed.title === "Срок"
    ? {
        query: match[1].trim().toLowerCase(),
        date: parsed.dueDate,
        time: parsed.dueTime,
      }
    : null;
}
