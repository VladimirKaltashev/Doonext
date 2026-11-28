export type QuickDate = "today" | "tomorrow" | "after" | "three" | "week" | "month" | "none";

export function moscowToday(now = new Date()) {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Moscow", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

function validDate(year: number, month: number, day: number) {
  const date = new Date(Date.UTC(year, month - 1, day, 12));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

export function quickDueDate(option: QuickDate, now = new Date()): string | null {
  if (option === "none") return null;
  const date = new Date(`${moscowToday(now)}T12:00:00Z`);
  if (option === "month") {
    const day = date.getUTCDate();
    date.setUTCDate(1);
    date.setUTCMonth(date.getUTCMonth() + 1);
    const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
    date.setUTCDate(Math.min(day, lastDay));
  } else {
    date.setUTCDate(date.getUTCDate() + ({ today: 0, tomorrow: 1, after: 2, three: 3, week: 7 } as const)[option]);
  }
  return date.toISOString().slice(0, 10);
}

export function parseChatDate(input: string, now = new Date()): string | null {
  const trimmed = input.trim();
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(trimmed);
  const local = /^(\d{1,2})[./](\d{1,2})(?:[./](\d{4}))?$/.exec(trimmed);
  if (!iso && !local) return null;
  const today = moscowToday(now);
  let year = iso ? Number(iso[1]) : local?.[3] ? Number(local[3]) : Number(today.slice(0, 4));
  const month = Number(iso ? iso[2] : local![2]);
  const day = Number(iso ? iso[3] : local![1]);
  if (!iso && !local?.[3] && validDate(year, month, day) && `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}` < today) year++;
  if (!validDate(year, month, day)) return null;
  const date = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return date >= today ? date : null;
}

export function displayDueDate(value: string | null) {
  if (!value) return "без срока";
  return new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Moscow" }).format(new Date(`${value}T12:00:00+03:00`));
}
