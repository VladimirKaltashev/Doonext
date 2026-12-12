"use client";

import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

const key = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
const plusDays = (days: number) => {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return key(date);
};
const plusMonth = () => {
  const now = new Date();
  const last = new Date(now.getFullYear(), now.getMonth() + 2, 0).getDate();
  return key(
    new Date(
      now.getFullYear(),
      now.getMonth() + 1,
      Math.min(now.getDate(), last),
    ),
  );
};

export function DateChoice({
  en,
  value,
  onChange,
  allowNone = true,
}: {
  en: boolean;
  value: string;
  onChange: (value: string) => void;
  allowNone?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(() => new Date());
  const todayKey = plusDays(0);
  const quick = [
    [en ? "Today" : "Сегодня", todayKey],
    [en ? "Tomorrow" : "Завтра", plusDays(1)],
    [en ? "Day after tomorrow" : "Послезавтра", plusDays(2)],
    [en ? "In 3 days" : "Через 3 дня", plusDays(3)],
    [en ? "In a week" : "Неделя", plusDays(7)],
    [en ? "In a month" : "Месяц", plusMonth()],
  ];
  const monthStart = new Date(month.getFullYear(), month.getMonth(), 1);
  const offset = (monthStart.getDay() + 6) % 7;
  const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const custom = Boolean(value && !quick.some(([, date]) => date === value));
  const selectedLabel = custom
    ? new Intl.DateTimeFormat(en ? "en-US" : "ru-RU", {
        day: "numeric",
        month: "short",
      }).format(new Date(`${value}T12:00:00`))
    : en
      ? "Choose date"
      : "Выбрать дату";
  return (
    <div className="date-choice">
      <div className="date-options">
        {quick.map(([label, date]) => (
          <button
            type="button"
            key={label}
            className={!open && value === date ? "selected" : ""}
            onClick={() => {
              onChange(date);
              setOpen(false);
            }}
          >
            {label}
          </button>
        ))}
        <button
          type="button"
          className={open || custom ? "selected" : ""}
          onClick={() => {
            setMonth(new Date());
            setOpen(!open);
          }}
          aria-expanded={open}
        >
          {selectedLabel}
        </button>
        {allowNone && (
          <button
            type="button"
            className={!open && !value ? "selected" : ""}
            onClick={() => {
              onChange("");
              setOpen(false);
            }}
          >
            {en ? "No deadline" : "Без срока"}
          </button>
        )}
      </div>
      {open && (
        <div className="calendar-panel">
          <div className="calendar-top">
            <button
              type="button"
              aria-label={en ? "Previous month" : "Предыдущий месяц"}
              onClick={() =>
                setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))
              }
            >
              <ChevronLeft size={18} />
            </button>
            <strong>
              {new Intl.DateTimeFormat(en ? "en-US" : "ru-RU", {
                month: "long",
                year: "numeric",
              }).format(monthStart)}
            </strong>
            <button
              type="button"
              aria-label={en ? "Next month" : "Следующий месяц"}
              onClick={() =>
                setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))
              }
            >
              <ChevronRight size={18} />
            </button>
          </div>
          <div className="calendar-grid">
            {[
              en ? "Mo" : "Пн",
              en ? "Tu" : "Вт",
              en ? "We" : "Ср",
              en ? "Th" : "Чт",
              en ? "Fr" : "Пт",
              en ? "Sa" : "Сб",
              en ? "Su" : "Вс",
            ].map((day) => (
              <span className="weekday" key={day}>
                {day}
              </span>
            ))}
            {Array.from({ length: offset }, (_, index) => (
              <span key={`blank-${index}`} />
            ))}
            {Array.from({ length: days }, (_, index) => {
              const date = new Date(
                month.getFullYear(),
                month.getMonth(),
                index + 1,
              );
              const dayKey = key(date);
              return (
                <button
                  type="button"
                  key={dayKey}
                  className={`${dayKey === value ? "selected" : ""} ${dayKey === todayKey ? "today" : ""}`}
                  aria-current={dayKey === todayKey ? "date" : undefined}
                  onClick={() => {
                    onChange(dayKey);
                    setOpen(false);
                  }}
                  aria-label={`${dayKey === todayKey ? (en ? "Today, " : "Сегодня, ") : ""}${new Intl.DateTimeFormat(en ? "en-US" : "ru-RU", { day: "numeric", month: "long", year: "numeric" }).format(date)}`}
                >
                  {index + 1}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
