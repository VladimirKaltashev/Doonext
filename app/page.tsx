"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PreferencesPanel, usePreferences } from "../components/preferences";
import { captureText } from "../lib/bot-task-dates";
import { TaskGestures } from "../components/task-gestures";
import {
  Bell,
  CalendarDays,
  RotateCcw,
  ArrowLeft,
  Check,
  ChevronDown,
  History,
  LogOut,
  Plus,
  X,
} from "lucide-react";
import {
  matchesReminderScope,
  type ReminderScope,
} from "../lib/reminder-rules";
import { DateChoice } from "../components/date-choice";
import { CompletionHeatmap } from "../components/completion-heatmap";
import { TelegramLogin } from "../components/telegram-login";

const themes = [
  { id: "light", ru: "Светлая", en: "Light" },
  { id: "dark", ru: "Тёмная", en: "Dark" },
  { id: "glass", ru: "Glass", en: "Glass" },
  { id: "auto", ru: "Как в Telegram или на устройстве", en: "Match Telegram or device" },
] as const;

type TelegramWebApp = {
  initDataUnsafe?: { user?: { language_code?: string } };
  colorScheme?: "light" | "dark";
  onEvent?: (event: string, handler: () => void) => void;
  offEvent?: (event: string, handler: () => void) => void;
  initData: string;
  platform?: string;
  sendData?: (data: string) => void;
  isVersionAtLeast?: (version: string) => boolean;
  setBackgroundColor?: (color: string) => void;
  setHeaderColor?: (color: string) => void;
  setBottomBarColor?: (color: string) => void;
  ready: () => void;
  expand: () => void;
};
declare global {
  interface Window {
    Telegram?: { WebApp: TelegramWebApp };
  }
}
const keyboardLaunch = () =>
  new URLSearchParams(location.search).get("keyboard");
function telegramHeaders(): Record<string, string> {
  const tag = keyboardLaunch();
  const headers: Record<string, string> = {
    "x-telegram-init-data": window.Telegram?.WebApp?.initData ?? "",
  };
  if (tag !== null) headers["x-doonext-keyboard"] = tag;
  return headers;
}

function KeyboardLogin({ en }: { en: boolean }) {
  const tg = window.Telegram?.WebApp;
  const [failed, setFailed] = useState(false);
  const canSend =
    tg?.sendData && tg.platform && tg.platform !== "unknown" && !failed;
  return (
    <div className="login-box">
      <p>
        {en
          ? "Open Tasks next to the message field once to sign in on this device."
          : "Для входа на этом устройстве один раз нажми «Задачи» рядом с полем ввода."}
      </p>
      {canSend && (
        <button
          className="primary-button"
          onClick={() => {
            try {
              tg.sendData?.("doonext:open");
            } catch {
              setFailed(true);
            }
          }}
        >
          {en ? "Get a sign-in button in chat" : "Получить кнопку входа в чате"}
        </button>
      )}
    </div>
  );
}

type Task = {
  id: string;
  title: string;
  dueDate: string | null;
  dueTime: string | null;
  priority: number;
  parentId: string | null;
  completed: boolean;
  completedAt: string | null;
  inProgress: boolean;
  unitsTotal?: number | null;
  unitsDone?: number | null;
  pausedUntil?: string | null;
  resumeNote?: string | null;
  remindMinutes: number | null;
  remindAt: string | null;
  reminderSentAt: string | null;
  createdAt: string;
};
const dateKey = (d: Date) =>
  [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
const addDays = (n: number) => {
  const d = new Date(Date.now() + 10800000);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

const deadlineKey = (task: Task) =>
  task.dueDate ? `${task.dueDate}T${task.dueTime ?? "99:99"}` : null;
const sortTasks = (a: Task, b: Task) =>
  (deadlineKey(a) ?? "9999").localeCompare(deadlineKey(b) ?? "9999") ||
  a.priority - b.priority ||
  a.createdAt.localeCompare(b.createdAt);
const importanceOf = (task: Task) => (task.priority === 0 ? 1 : task.priority);
const isUrgent = (task: Task, tomorrowKey: string) =>
  task.priority === 0 ||
  Boolean(
    task.parentId &&
      task.priority === 1 &&
      task.dueDate &&
      task.dueDate <= tomorrowKey,
  );

function useTelegramBackground(ready: boolean) {
  useEffect(() => {
    const tg = window.Telegram?.WebApp;
    if (!ready || !tg?.isVersionAtLeast?.("6.1")) return;
    const root = document.documentElement;
    function sync() {
      const color = getComputedStyle(root).getPropertyValue("--paper").trim();
      if (!/^#[a-f0-9]{3}([a-f0-9]{3})?$/i.test(color)) return;
      const hex = color.length === 4
        ? color.replace(/[a-f0-9]/gi, "$&$&")
        : color;
      tg?.setBackgroundColor?.(hex);
      if (tg?.isVersionAtLeast?.("6.9")) tg.setHeaderColor?.(hex);
      if (tg?.isVersionAtLeast?.("7.10")) tg.setBottomBarColor?.(hex);
    }
    // Observe the resolved theme, including automatic Telegram and OS changes.
    const observer = new MutationObserver(sync);
    observer.observe(root, { attributeFilter: ["data-theme"] });
    sync();
    return () => observer.disconnect();
  }, [ready]);
}

export default function Home() {
  const { prefs, update, ready } = usePreferences();
  useTelegramBackground(ready);
  const en = prefs.language === "en";
  const [settings, setSettings] = useState(false);
  const [action, setAction] = useState<Task | null>(null);
  const [menu, setMenu] = useState(false);
  const [doneHere, setDoneHere] = useState<string[]>([]);
  const [rule, setRule] = useState<ReminderScope>();
  const [alarm, setAlarm] = useState("auto");
  const [custom, setCustom] = useState("");
  const [picked, setPicked] = useState(false);
  const [formError, setFormError] = useState("");
  const [timing, setTiming] = useState(false);
  const [moving, setMoving] = useState(false);
  const niceDate = (value: string) =>
    new Intl.DateTimeFormat(en ? "en-US" : "ru-RU", {
      day: "numeric",
      month: "long",
    }).format(new Date(value + "T12:00:00"));
  const [tasks, setTasks] = useState<Task[]>([]);
  const pending = useRef(new Set<string>());
  const refreshVersion = useRef(0);
  const [showOverdue, setShowOverdue] = useState(false);
  const [loading, setLoading] = useState(true);
  const [signin, setSignin] = useState(false);
  const [canImport, setCanImport] = useState(false);
  const [importDialog, setImportDialog] = useState(false);
  const [importCode, setImportCode] = useState("");
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState("");
  const [view, setView] = useState<"tasks" | "history">("tasks");
  const [selectedHistoryDay, setSelectedHistoryDay] = useState<string | null>(
    null,
  );
  const [dialog, setDialog] = useState(false);
  const [editing, setEditing] = useState<Task | null>(null);
  const [title, setTitle] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [dueTime, setDueTime] = useState("");
  const [importance, setImportance] = useState(2);
  const [manualUrgent, setManualUrgent] = useState(false);
  const [parentId, setParentId] = useState("");
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const refreshing = useRef(false);
  const refresh = useCallback(async (background = false) => {
    if (background && refreshing.current) return;
    if (pending.current.size) return;
    refreshing.current = true;
    const version = ++refreshVersion.current;
    try {
      const response = await fetch("/api/tasks", {
        cache: "no-store",
        headers: telegramHeaders(),
      });
      if (version !== refreshVersion.current) return;
      if (response.status === 401) {
        setSignin(true);
        return;
      }
      const data = (await response.json()) as {
        tasks: Task[];
        reminderScope?: ReminderScope;
        canImport?: boolean;
        error?: string;
      };
      if (!response.ok) throw new Error(data.error);
      if (version !== refreshVersion.current) return;
      setTasks(data.tasks);
      setRule(data.reminderScope);
      setCanImport(Boolean(data.canImport));
      setSignin(false);
      if (!background) setError("");
    } catch (e) {
      if (background || version !== refreshVersion.current) return;
      setError(
        !en && e instanceof Error
          ? e.message
          : en
            ? "Could not load tasks"
            : "Не удалось загрузить задачи",
      );
    } finally {
      if (version === refreshVersion.current) {
        refreshing.current = false;
        setLoading(false);
      }
    }
  }, [en]);
  useEffect(() => {
    if (!ready) return;
    window.Telegram?.WebApp?.ready();
    // Leave the initial height to Telegram so the chat can stay visible.
    // refresh waits for the network response before updating state.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
    let checking = false;
    const checkReminders = async () => {
      if (checking || document.visibilityState === "hidden") return;
      checking = true;
      try {
        const response = await fetch("/api/reminders/check", {
          method: "POST",
          headers: telegramHeaders(),
        });
        if (
          response.ok &&
          ((await response.json()) as { sent: number }).sent > 0
        )
          await refresh();
      } catch {
        /* Retry when the page is opened or checked again. */
      } finally {
        checking = false;
      }
    };
    const initial = window.setTimeout(() => void checkReminders(), 3000);
    const interval = window.setInterval(() => void checkReminders(), 60_000);
    const onVisible = () => {
      if (document.visibilityState === "visible") {
        void refresh();
        void checkReminders();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refresh, ready]);
  useEffect(() => {
    if (!ready || signin || saving || loading) return;
    const sync = () => {
      if (document.visibilityState === "visible") void refresh(true);
    };
    const timer = window.setInterval(sync, 15_000);
    window.addEventListener("focus", sync);
    window.addEventListener("online", sync);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", sync);
      window.removeEventListener("online", sync);
    };
  }, [ready, signin, saving, loading, refresh]);
  const openNew = (parent = "") => {
    setEditing(null);
    setAlarm("auto");
    setCustom("");
    setPicked(false);
    setTiming(false);
    setFormError("");
    setConfirmDelete(false);
    setShowAdvanced(false);
    setTitle("");
    setDueDate("");
    setDueTime("");
    setImportance(2);
    setManualUrgent(false);
    setParentId(parent);
    setDialog(true);
  };
  const openEdit = (task: Task, timeOnly = false) => {
    setPicked(true);
    setTiming(timeOnly);
    setFormError("");
    setAlarm(
      task.remindAt
        ? "custom"
        : task.remindMinutes == null
          ? "auto"
          : String(task.remindMinutes),
    );
    setCustom(
      task.remindAt
        ? new Date(Date.parse(task.remindAt) + 10800000)
            .toISOString()
            .slice(0, 16)
        : "",
    );
    setEditing(task);
    setConfirmDelete(false);
    setShowAdvanced(task.priority !== 2);
    setTitle(task.title);
    setDueDate(task.dueDate ?? "");
    setDueTime(task.dueTime ?? "");
    setImportance(importanceOf(task));
    setManualUrgent(task.priority === 0);
    setParentId(task.parentId ?? "");
    setDialog(true);
  };
  const parsed = editing ? null : captureText(title);
  const date = picked ? dueDate : parsed?.dueDate || dueDate;
  const time = dueTime || (!picked ? parsed?.dueTime : null) || "";
  const automatic =
    !!date &&
    !!rule &&
    matchesReminderScope(
      {
        priority: manualUrgent ? 0 : importance,
        parentId: parentId || null,
        dueDate: date,
      },
      rule,
      addDays(1),
    );
  const enabled = alarm === "auto" ? automatic : alarm !== "-1";
  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!title.trim() || saving) return;
    const explicit = alarm !== "auto" && alarm !== "-1";
    if (explicit && alarm !== "custom" && !date)
      return setFormError(en ? "Pick a date" : "Выбери дату");
    const at =
      alarm === "custom"
        ? Date.parse(custom + ":00+03:00")
        : Date.parse(date + "T" + (time || "23:59") + ":00+03:00") -
          Number(alarm) * 60000;
    const unchanged =
      editing &&
      (alarm === "custom"
        ? editing.remindAt && Date.parse(editing.remindAt) === at
        : editing.remindMinutes === Number(alarm) &&
          editing.dueDate === date &&
          editing.dueTime === (time || null));
    if (explicit && !unchanged && !(at > new Date().getTime()))
      return setFormError(
        en
          ? "Choose a future reminder time"
          : "Выбери будущее время напоминания",
      );
    setFormError("");
    setSaving(true);
    try {
      const response = await fetch(
        editing ? `/api/tasks/${editing.id}` : "/api/tasks",
        {
          method: editing ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json", ...telegramHeaders() },
          body: JSON.stringify({
            title: parsed?.title || title,
            dueDate: date || null,
            dueTime: date && time ? time : null,
            ...(parsed?.estimateMinutes
              ? { estimateMinutes: parsed.estimateMinutes }
              : {}),
            remindMinutes:
              alarm === "auto" || alarm === "custom" ? null : Number(alarm),
            remindAt:
              alarm === "custom"
                ? editing?.remindAt && unchanged
                  ? editing.remindAt
                  : new Date(at).toISOString()
                : null,
            priority: manualUrgent && importance === 1 ? 0 : importance,
            ...(editing ? {} : { parentId: parentId || null }),
          }),
        },
      );
      const data = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(data.error);

      setDialog(false);
      await refresh();
    } catch (e) {
      setFormError(
        !en && e instanceof Error
          ? e.message
          : en
            ? "Could not save task"
            : "Не удалось сохранить",
      );
    } finally {
      setSaving(false);
    }
  };
  const remove = async () => {
    if (!editing) return;
    setDeleting(true);
    try {
      const response = await fetch(`/api/tasks/${editing.id}`, {
        method: "DELETE",
        headers: telegramHeaders(),
      });
      const data = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(data.error);
      setDialog(false);
      await refresh();
    } catch (e) {
      setError(
        !en && e instanceof Error
          ? e.message
          : en
            ? "Could not delete task"
            : "Не удалось удалить задачу",
      );
    } finally {
      setDeleting(false);
    }
  };
  const toggle = async (task: Task, field: "completed" | "inProgress") => {
    if (
      field === "completed" &&
      !task.completed &&
      children(task.id).some((c) => !c.completed)
    ) {
      setError(
        en
          ? "Finish the remaining steps first."
          : "Сначала заверши оставшиеся этапы.",
      );
      return;
    }
    if (pending.current.has(task.id)) return;
    if (field === "completed" && !task.completed)
      setDoneHere((ids) => [...ids, task.id]);
    pending.current.add(task.id);
    refreshVersion.current++;
    refreshing.current = false;
    setTasks((current) =>
      current.map((item) =>
        item.id === task.id
          ? {
              ...item,
              [field]: !task[field],
              ...(field === "completed"
                ? {
                    completedAt: task.completed
                      ? null
                      : new Date().toISOString(),
                  }
                : {}),
            }
          : item,
      ),
    );
    try {
      const response = await fetch(`/api/tasks/${task.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...telegramHeaders() },
        body: JSON.stringify({ [field]: !task[field] }),
      });
      if (!response.ok) throw new Error();
      const { task: updated } = (await response.json()) as { task: Task };
      setTasks((current) =>
        current.map((item) => (item.id === task.id ? updated : item)),
      );
    } catch {
      setTasks((current) =>
        current.map((item) => (item.id === task.id ? task : item)),
      );
      setError(en ? "Could not update task" : "Не удалось обновить задачу");
    } finally {
      pending.current.delete(task.id);
    }
  };
  const claimImport = async (event: React.FormEvent) => {
    event.preventDefault();
    setImporting(true);
    try {
      const response = await fetch("/api/migration/claim", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...telegramHeaders() },
        body: JSON.stringify({ code: importCode }),
      });
      const data = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(data.error);
      setImportDialog(false);
      setImportCode("");
      await refresh();
    } catch (e) {
      setError(
        !en && e instanceof Error
          ? e.message
          : en
            ? "Could not import tasks"
            : "Не удалось перенести задачи",
      );
    } finally {
      setImporting(false);
    }
  };
  const byParent = useMemo(() => {
    const groups = new Map<string, Task[]>();
    for (const task of tasks) {
      if (!task.parentId) continue;
      if (!groups.has(task.parentId)) groups.set(task.parentId, []);
      groups.get(task.parentId)!.push(task);
    }
    for (const group of groups.values())
      group.sort(
        (a, b) => Number(a.completed) - Number(b.completed) || sortTasks(a, b),
      );
    return groups;
  }, [tasks]);
  const children = (id: string) => byParent.get(id) ?? [];
  const effectiveKey = useCallback(
    (task: Task) => {
      const own = deadlineKey(task);
      const first = byParent.get(task.id)?.[0];
      const child = first && !first.completed ? deadlineKey(first) : null;
      return child && (!own || child < own) ? child : own;
    },
    [byParent],
  );
  const roots = useMemo(
    () =>
      tasks
        .filter((t) => !t.parentId)
        .sort(
          (a, b) =>
            (effectiveKey(a) ?? "9999").localeCompare(
              effectiveKey(b) ?? "9999",
            ) ||
            a.priority - b.priority ||
            a.createdAt.localeCompare(b.createdAt),
        ),
    [tasks, effectiveKey],
  );
  const active = roots.filter((t) => !t.completed || doneHere.includes(t.id));
  const [clock, setClock] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setClock(new Date()), 60000);
    return () => clearInterval(timer);
  }, []);
  const current = new Date(clock.getTime() + 10800000)
    .toISOString()
    .slice(0, 10);
  const tomorrow = addDays(1);
  const effectiveDate = (task: Task) =>
    effectiveKey(task)?.slice(0, 10) ?? null;
  const paused = active.filter((t) => t.pausedUntil && t.pausedUntil > current);
  const visible = active.filter(
    (t) => !t.pausedUntil || t.pausedUntil <= current,
  );
  const buckets = [
    {
      name: en ? "Today" : "Сегодня",
      tone: "today",
      items: visible.filter((t) => effectiveDate(t) === current),
    },
    {
      name: en ? "Tomorrow" : "Завтра",
      tone: "soon",
      items: visible.filter((t) => effectiveDate(t) === tomorrow),
    },
    {
      name: en ? "Later" : "Позже",
      tone: "later",
      items: visible.filter((t) => (effectiveDate(t) || "") > tomorrow),
    },
    {
      name: en ? "No deadline" : "Без срока",
      tone: "none",
      items: visible.filter((t) => !effectiveDate(t)),
    },
    {
      name: en ? "Overdue" : "Срок прошёл",
      tone: "late",
      items: visible.filter(
        (t) => effectiveDate(t) && effectiveDate(t)! < current,
      ),
    },
    { name: en ? "Paused" : "На паузе", tone: "paused", items: paused },
  ];
  const historyDays = useMemo(() => {
    if (view !== "history") return [];
    const groups = new Map<string, Task[]>();
    for (const task of tasks.filter((t) => t.completed)) {
      const day = task.completedAt
        ? dateKey(new Date(task.completedAt))
        : "unknown";
      if (!groups.has(day)) groups.set(day, []);
      groups.get(day)!.push(task);
    }
    return [...groups.entries()]
      .sort(([a], [b]) =>
        a === "unknown" ? 1 : b === "unknown" ? -1 : b.localeCompare(a),
      )
      .map(([day, items]) => ({
        day,
        label:
          day === "unknown"
            ? en
              ? "Date unknown"
              : "Дата не записана"
            : new Intl.DateTimeFormat(en ? "en-US" : "ru-RU", {
                day: "numeric",
                month: "long",
                year: "numeric",
              }).format(new Date(day + "T12:00:00")),
        items: items.sort(
          (a, b) =>
            (b.completedAt ?? "").localeCompare(a.completedAt ?? "") ||
            a.title.localeCompare(b.title),
        ),
      }));
  }, [tasks, en, view]);
  const shownHistory = selectedHistoryDay
    ? historyDays.filter((group) => group.day === selectedHistoryDay)
    : historyDays;
  const earlierChild = (task: Task) =>
    children(task.id).find(
      (item) =>
        !item.completed &&
        item.dueDate &&
        (!task.dueDate || deadlineKey(item)! < deadlineKey(task)!),
    );
  const childDue = action && earlierChild(action);
  async function move(task: Task, date: string) {
    if (moving) return;
    setMoving(true);
    try {
      const response = await fetch("/api/tasks/" + task.id, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...telegramHeaders() },
        body: JSON.stringify({ dueDate: date || null }),
      });
      if (!response.ok) throw new Error();
      const { task: changed } = (await response.json()) as { task: Task };
      setTasks((items) =>
        items.map((item) => (item.id === task.id ? changed : item)),
      );
      setAction(null);
    } catch {
      setAction(null);
      setError(
        en ? "Could not change the deadline" : "Не удалось изменить срок",
      );
    } finally {
      setMoving(false);
    }
  }
  const row = (task: Task, child = false) => {
    const allSub = child ? [] : children(task.id);
    const sub = allSub.filter((t) => !t.completed || doneHere.includes(t.id));
    const showDate =
      task.dueDate &&
      (child || (task.dueDate !== current && task.dueDate !== tomorrow));
    const alarmOn =
      !task.completed &&
      !task.reminderSentAt &&
      rule !== "off" &&
      (task.remindAt ||
        (task.remindMinutes !== null && task.remindMinutes >= 0) ||
        (task.remindMinutes === null &&
          rule &&
          task.dueDate &&
          matchesReminderScope(task, rule, tomorrow)));
    return (
      <div
        className={`task-block ${task.completed ? "is-done" : ""}`}
        key={task.id}
      >
        <TaskGestures
          en={en}
          menu={() => setAction(task)}
          mark={
            task.completed ? undefined : () => void toggle(task, "inProgress")
          }
          marked={task.inProgress}
          className={`task-row ${child ? "sub-row" : ""}`}
        >
          <button
            className={`check-button ${task.completed ? "checked" : ""}`}
            aria-label={
              task.completed
                ? en
                  ? "Reopen task"
                  : "Вернуть задачу"
                : en
                  ? "Complete task"
                  : "Выполнить задачу"
            }
            onClick={() => void toggle(task, "completed")}
          >
            {task.completed && <Check size={15} strokeWidth={3} />}
          </button>
          <button className="task-main" onClick={() => openEdit(task)}>
            <span className="task-title">{task.title}</span>
            <span className="task-meta">
              {!!task.unitsTotal && (
                <span>
                  {task.unitsDone} / {task.unitsTotal}
                </span>
              )}
              {!task.completed &&
                task.pausedUntil &&
                task.pausedUntil > current && (
                  <span>
                    {en ? "Paused until tomorrow" : "Пауза до завтра"}
                  </span>
                )}
              {!task.completed && task.inProgress && (
                <strong>{en ? "In focus" : "В фокусе"}</strong>
              )}
              {!child && earlierChild(task) && effectiveKey(task) && (
                <span>
                  {en ? "Subtask" : "Подзадача"} ·{" "}
                  {niceDate(effectiveKey(task)!.slice(0, 10))}
                  {effectiveKey(task)!.slice(11) !== "99:99"
                    ? ` · ${en ? "by" : "до"} ${effectiveKey(task)!.slice(11)}`
                    : ""}
                </span>
              )}
              {!task.completed && importanceOf(task) === 1 && (
                <span className="high">{en ? "High" : "Важная"}</span>
              )}
              {!task.completed && importanceOf(task) === 3 && (
                <span className="low">{en ? "Low" : "Низкая"}</span>
              )}
              {!task.completed && isUrgent(task, tomorrow) && (
                <span className="urgent-label">{en ? "Urgent" : "Срочно"}</span>
              )}
              {allSub.length > 0 && (
                <span>
                  {allSub.filter((t) => t.completed).length}/{allSub.length}{" "}
                  {en ? "subtasks" : "подзадач"}
                </span>
              )}
            </span>
          </button>
          <button
            className="timeButton"
            aria-label={
              (en ? "Deadline and reminder" : "Срок и напоминание") +
              " · " +
              task.title
            }
            onClick={() => openEdit(task, true)}
          >
            {alarmOn && <Bell size={15} />}
            {showDate ? (
              <span>
                {niceDate(task.dueDate!)}
                {task.dueTime && <small>{task.dueTime}</small>}
              </span>
            ) : (
              task.dueTime || <CalendarDays size={17} />
            )}
          </button>
        </TaskGestures>
        {sub.length > 0 && (
          <div className="subtasks">{sub.map((t) => row(t, true))}</div>
        )}
        {!child && !task.completed && allSub.length > 0 && (
          <button className="add-sub" onClick={() => openNew(task.id)}>
            <Plus size={14} /> {en ? "Subtask" : "Подзадача"}
          </button>
        )}
      </div>
    );
  };
  return (
    <div className={prefs.compact ? "app-shell compact" : "app-shell"}>
      <style>{`
        [data-theme=dark] .dock::before {
          inset: -28px calc(50% - 50vw) -65px;
          background: linear-gradient(transparent, var(--paper) 28px);
        }
        [data-theme=dark] .timeButton { align-items: center; }
        .quick .auto { background: linear-gradient(110deg, #fff 50%, #17181a 50%); }
      `}</style>
      <div className="aurora" aria-hidden="true" />
      <main className="content">
        <header className="page-header">
          {view === "history" ? (
            <button
              className="back"
              onClick={() => {
                setView("tasks");
                setSelectedHistoryDay(null);
              }}
            >
              <ArrowLeft />
              {en ? "Completed" : "Выполненные"}
            </button>
          ) : (
            <h1>
              <button
                className="headingMenu"
                aria-expanded={menu}
                onClick={() => setMenu(!menu)}
              >
                {en ? "Tasks" : "Задачи"}
                <ChevronDown size={20} />
              </button>
            </h1>
          )}
          {menu && (
            <>
              <button
                className="dismiss"
                aria-label={en ? "Close" : "Закрыть"}
                onClick={() => setMenu(false)}
              />
              <div
                className="quick"
                onKeyDown={(e) => {
                  if (e.key === "Escape") setMenu(false);
                }}
              >
                <div role="group" aria-label={en ? "Theme" : "Тема"}>
                  {themes.map(({ id, ...label }) => (
                    <button
                      key={id}
                      autoFocus={prefs.theme === id}
                      aria-pressed={prefs.theme === id}
                      style={id === "auto" ? { gridColumn: "1 / -1" } : undefined}
                      onClick={() => {
                        update({ theme: id, seen: true });
                        setMenu(false);
                      }}
                    >
                      <i className={id} aria-hidden="true" />
                      {label[prefs.language]}
                    </button>
                  ))}
                </div>
                <button
                  onClick={() => {
                    setMenu(false);
                    setSettings(true);
                  }}
                >
                  {en ? "Settings" : "Настройки"}
                  <ChevronDown size={16} />
                </button>
              </div>
            </>
          )}
        </header>
        {error && (
          <div className="error">
            {error}
            <button onClick={() => void refresh()}>
              {en ? "Refresh" : "Обновить"}
            </button>
            <button
              aria-label={en ? "Close" : "Закрыть"}
              onClick={() => setError("")}
            >
              <X size={14} />
            </button>
          </div>
        )}
        {signin ? (
          keyboardLaunch() !== null ? (
            <KeyboardLogin en={en} />
          ) : (
            <TelegramLogin en={en} />
          )
        ) : loading ? (
          <div className="empty">{en ? "Loading…" : "Загрузка…"}</div>
        ) : view === "history" ? (
          <div className="task-list">
            <CompletionHeatmap
              en={en}
              dates={tasks.filter((t) => t.completed).map((t) => t.completedAt)}
              selected={selectedHistoryDay}
              onSelect={setSelectedHistoryDay}
              now={clock}
            />
            {shownHistory.map((group) => (
              <section className="bucket history-bucket" key={group.day}>
                <h2>
                  {group.label} · {group.items.length}
                </h2>
                <div className="bucket-body">
                  {group.items.map((task) => (
                    <div className="history-row" key={task.id}>
                      <span>{task.title}</span>
                      <button
                        className="restore"
                        aria-label={en ? "Restore" : "Вернуть"}
                        disabled={
                          !!task.parentId &&
                          tasks.some(
                            (p) => p.id === task.parentId && p.completed,
                          )
                        }
                        onClick={() => void toggle(task, "completed")}
                      >
                        <RotateCcw size={17} />
                      </button>
                      {task.parentId && (
                        <span className="history-parent">
                          {
                            tasks.find((parent) => parent.id === task.parentId)
                              ?.title
                          }
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            ))}
            {!shownHistory.length && (
              <div className="empty">
                {selectedHistoryDay
                  ? en
                    ? "No tasks on this day"
                    : "В этот день задач нет"
                  : en
                    ? "No completed tasks yet"
                    : "Пока нет выполненных задач"}
              </div>
            )}
          </div>
        ) : (
          <div className="task-list">
            {buckets
              .filter((b) => b.items.length)
              .map((bucket) => (
                <section className={"bucket " + bucket.tone} key={bucket.name}>
                  {bucket.tone === "late" ? (
                    <h2>
                      <button
                        type="button"
                        className="overdue-toggle"
                        aria-expanded={showOverdue}
                        onClick={() => setShowOverdue((open) => !open)}
                      >
                        {bucket.name} · {bucket.items.length}{" "}
                        <ChevronDown size={14} />
                      </button>
                    </h2>
                  ) : (
                    <h2 className={bucket.tone}>
                      {bucket.tone === "today" && (
                        <i
                          style={{
                            background:
                              "conic-gradient(var(--accent) " +
                              (100 *
                                bucket.items.filter((t) => t.completed)
                                  .length) /
                                bucket.items.length +
                              "%,var(--line) 0)",
                          }}
                        />
                      )}
                      {bucket.name}
                    </h2>
                  )}
                  {(bucket.tone !== "late" || showOverdue) && (
                    <div className="bucket-body">
                      {bucket.items.map((t) => row(t))}
                    </div>
                  )}
                </section>
              ))}
            {!active.length && (
              <div className="empty">
                {en ? "Tap + to add a task" : "Добавь дело кнопкой «+»"}
              </div>
            )}
            {canImport && (
              <button
                className="secondary-button import-button"
                onClick={() => setImportDialog(true)}
              >
                {en ? "Import" : "Перенести"}
              </button>
            )}
          </div>
        )}
        {!signin && !loading && view === "tasks" && (
          <div className="dock">
            <button className="history" onClick={() => setView("history")}>
              <History size={18} />
              {en ? "Completed" : "Выполненные"}
              <small>{tasks.filter((t) => t.completed).length || ""}</small>
            </button>
            <button
              className="plus"
              aria-label={en ? "Add task" : "Добавить задачу"}
              onClick={() => openNew()}
            >
              <Plus size={29} />
            </button>
          </div>
        )}
      </main>
      {settings && (
        <div
          className="modal-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setSettings(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            className="modal"
            onKeyDown={(e) => {
              if (e.key === "Escape") setSettings(false);
            }}
          >
            <div className="modal-head">
              <h2>{en ? "Settings" : "Настройки"}</h2>
              <button
                autoFocus
                className="close"
                aria-label={en ? "Close" : "Закрыть"}
                onClick={() => setSettings(false)}
              >
                <X />
              </button>
            </div>
            <PreferencesPanel prefs={prefs} update={update} />
            {!signin && !window.Telegram?.WebApp?.initData && (
              <button
                className="switchRow"
                onClick={async () => {
                  await fetch("/api/auth/telegram/logout", { method: "POST" });
                  setSettings(false);
                  void refresh();
                }}
              >
                <LogOut size={16} />
                {en ? "Sign out" : "Выйти"}
              </button>
            )}
          </div>
        </div>
      )}
      {action && (
        <div
          className="modal-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setAction(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            className="modal actions"
            onKeyDown={(e) => {
              if (e.key === "Escape") setAction(null);
            }}
          >
            <div className="modal-head">
              <h2>{action.title}</h2>
              <button
                autoFocus
                aria-label={en ? "Close" : "Закрыть"}
                className="close"
                onClick={() => setAction(null)}
              >
                <X />
              </button>
            </div>
            {action.resumeNote && (
              <p className="resume-note">{action.resumeNote}</p>
            )}
            {childDue && (
              <button className="child-due" onClick={() => setAction(childDue)}>
                {en ? "Earlier subtask" : "Раньше срок у подзадачи"} ·{" "}
                {childDue.title} · {niceDate(childDue.dueDate!)} →
              </button>
            )}
            <fieldset disabled={moving}>
              {!action.completed && (
                <>
                  <div className="field-label">
                    {en ? "Deadline" : "Срок"} {action.dueTime}
                  </div>
                  <DateChoice
                    key={action.id}
                    en={en}
                    value={action.dueDate ?? ""}
                    onChange={(date) => void move(action, date)}
                  />
                  <button
                    onClick={() => {
                      void toggle(action, "inProgress");
                      setAction(null);
                    }}
                  >
                    {action.inProgress
                      ? en
                        ? "Remove from focus"
                        : "Убрать из фокуса"
                      : en
                        ? "Focus on this"
                        : "В фокус"}
                  </button>
                  {!action.parentId && (
                    <button
                      onClick={() => {
                        openNew(action.id);
                        setAction(null);
                      }}
                    >
                      {en ? "Add subtask" : "Добавить подзадачу"}
                    </button>
                  )}
                </>
              )}
              <button
                onClick={() => {
                  openEdit(action);
                  setAction(null);
                }}
              >
                {en ? "Edit" : "Изменить"}
              </button>
              <button
                className="danger"
                onClick={() => {
                  openEdit(action);
                  setConfirmDelete(true);
                  setAction(null);
                }}
              >
                {en ? "Delete…" : "Удалить…"}
              </button>
            </fieldset>
          </div>
        </div>
      )}
      {dialog && (
        <div
          className="modal-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setDialog(false);
          }}
        >
          <form className="modal editor" onSubmit={save} role="dialog">
            <div className="modal-head">
              <h2>
                {editing
                  ? timing
                    ? en
                      ? "Deadline and reminder"
                      : "Срок и напоминание"
                    : en
                      ? "Edit task"
                      : "Изменить задачу"
                  : parentId
                    ? en
                      ? "New subtask"
                      : "Новая подзадача"
                    : en
                      ? "New task"
                      : "Новая задача"}
              </h2>
              <button
                type="button"
                className="close"
                aria-label={en ? "Close" : "Закрыть"}
                onClick={() => setDialog(false)}
              >
                <X size={28} strokeWidth={2.4} />
              </button>
            </div>
            {timing ? (
              <p>{title}</p>
            ) : (
              <input
                className="entry"
                aria-label={en ? "Title" : "Название"}
                placeholder={en ? "What needs doing?" : "Что нужно сделать?"}
                autoFocus={!editing}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={240}
                required
              />
            )}
            <div className="dates">
              <button
                type="button"
                aria-pressed={date === current}
                onClick={() => {
                  setPicked(true);
                  setDueTime(time);
                  setDueDate(current);
                }}
              >
                {en ? "Today" : "Сегодня"}
              </button>
              <button
                type="button"
                aria-pressed={date === tomorrow}
                onClick={() => {
                  setPicked(true);
                  setDueTime(time);
                  setDueDate(tomorrow);
                }}
              >
                {en ? "Tomorrow" : "Завтра"}
              </button>
              <label>
                <CalendarDays size={15} />
                {date && date !== current && date !== tomorrow
                  ? niceDate(date)
                  : en
                    ? "Date"
                    : "Срок"}
                <input
                  type="date"
                  aria-label={en ? "Date" : "Дата"}
                  value={date}
                  onChange={(e) => {
                    setPicked(true);
                    setDueDate(e.target.value);
                    setDueTime(e.target.value ? time : "");
                  }}
                />
              </label>
            </div>
            {date && (
              <div className="timeLine">
                <button
                  type="button"
                  onClick={() => {
                    setPicked(true);
                    setDueDate("");
                    if (alarm !== "custom") setAlarm("auto");
                    setDueTime("");
                  }}
                >
                  {en ? "No deadline" : "Без срока"}
                </button>
                <input
                  type="time"
                  aria-label={en ? "Time" : "Время"}
                  value={time}
                  onChange={(e) => {
                    setPicked(true);
                    setDueDate(date);
                    setDueTime(e.target.value);
                  }}
                />
              </div>
            )}
            <button
              className="switchRow"
              type="button"
              role="switch"
              aria-checked={enabled}
              onClick={() => setAlarm(enabled ? "-1" : date ? "15" : "custom")}
            >
              <Bell size={18} />
              {en ? "Remind me" : "Напомнить"}
              <i />
            </button>
            {enabled && date && (
              <div className="intervals">
                {[
                  [0, "В срок", "On time"],
                  [5, "За 5 мин", "5 min"],
                  [15, "За 15 мин", "15 min"],
                  [30, "За 30 мин", "30 min"],
                  [60, "За час", "1 hour"],
                  [1440, "За сутки", "1 day"],
                  ["custom", "Своя дата и время", "Custom date and time"],
                ].map(([v, ru, eng]) => (
                  <button
                    key={v}
                    type="button"
                    aria-pressed={alarm === String(v)}
                    onClick={() => setAlarm(String(v))}
                  >
                    {en ? eng : ru}
                  </button>
                ))}
              </div>
            )}
            {alarm === "custom" && (
              <input
                type="datetime-local"
                aria-label={en ? "Reminder time" : "Когда напомнить"}
                value={custom}
                onChange={(e) => setCustom(e.target.value)}
                required
              />
            )}
            {enabled && (
              <p className="alarmHint">
                {rule === "off"
                  ? en
                    ? "Telegram reminders disabled. Enable via /settings."
                    : "В Telegram уведомления отключены. Включи через /settings."
                  : alarm === "auto"
                    ? en
                      ? "Telegram · bot settings"
                      : "Telegram · по настройкам бота"
                    : alarm !== "custom" && !date
                      ? en
                        ? "Pick a date"
                        : "Выбери дату"
                      : en
                        ? "Telegram · Moscow time" +
                          (!time && alarm !== "custom" ? " · by 23:59" : "")
                        : "Telegram · МСК" +
                          (!time && alarm !== "custom"
                            ? " · срок в 23:59"
                            : "")}
              </p>
            )}
            {formError && (
              <p className="error" role="alert">
                {formError}
              </p>
            )}
            {editing && !editing.parentId && !editing.completed && (
              <button
                className="stepLink"
                type="button"
                onClick={() => {
                  setDialog(false);
                  setAction(editing);
                }}
              >
                {en ? "Steps and actions" : "Этапы и действия"} ›
              </button>
            )}
            <button
              type="button"
              className="mobile-advanced-toggle"
              aria-expanded={showAdvanced}
              onClick={() => setShowAdvanced(!showAdvanced)}
            >
              {en ? "Priority" : "Важность"} ·{" "}
              {importance === 1
                ? en
                  ? "High"
                  : "Важная"
                : importance === 3
                  ? en
                    ? "Low"
                    : "Низкая"
                  : en
                    ? "Normal"
                    : "Обычная"}
              {manualUrgent && (en ? " · Urgent" : " · Срочно")}{" "}
              <ChevronDown size={17} />
            </button>
            <div className="advanced-fields" data-open={showAdvanced}>
              <div className="importance-field">
                <div className="field-label">
                  {en ? "Priority" : "Важность"}
                </div>
                <div className="importance-options">
                  {[
                    [en ? "Low" : "Низкая", 3],
                    [en ? "Normal" : "Обычная", 2],
                    [en ? "High" : "Важная", 1],
                  ].map(([label, value]) => (
                    <button
                      type="button"
                      key={label}
                      className={importance === value ? "selected" : ""}
                      onClick={() => {
                        setImportance(Number(value));
                        if (value !== 1) setManualUrgent(false);
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {importance === 1 && (
                  <label className="urgent-control">
                    <input
                      type="checkbox"
                      checked={manualUrgent}
                      onChange={(e) => setManualUrgent(e.target.checked)}
                    />{" "}
                    {en ? "Mark as urgent" : "Срочно вручную"}
                  </label>
                )}
                {importance === 1 &&
                  parentId &&
                  dueDate &&
                  dueDate <= tomorrow && (
                    <div className="urgency-note">
                      {en
                        ? "Urgent because this subtask is due soon"
                        : "Срочно из-за близкого срока подзадачи"}
                    </div>
                  )}
              </div>
              {!editing && !parentId && roots.length > 0 && (
                <label>
                  {en ? "Parent task" : "Главная задача"}
                  <select
                    value={parentId}
                    onChange={(e) => setParentId(e.target.value)}
                  >
                    <option value="">
                      {en ? "None — standalone task" : "Нет — отдельная задача"}
                    </option>
                    {roots
                      .filter((t) => !t.completed)
                      .map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.title}
                        </option>
                      ))}
                  </select>
                </label>
              )}
            </div>
            <button className="primary-button submit" disabled={saving}>
              {saving
                ? en
                  ? "Saving…"
                  : "Сохраняем…"
                : editing
                  ? en
                    ? "Save"
                    : "Сохранить"
                  : en
                    ? "Add task"
                    : "Добавить задачу"}
            </button>
            {editing &&
              (confirmDelete ? (
                <div className="delete-confirm">
                  <span>
                    {tasks.some((task) => task.parentId === editing.id)
                      ? en
                        ? "Delete this task and all subtasks?"
                        : "Удалить задачу вместе с подзадачами?"
                      : en
                        ? "Permanently delete this task?"
                        : "Удалить задачу навсегда?"}
                  </span>
                  <div className="delete-confirm-actions">
                    <button
                      type="button"
                      className="secondary-button"
                      disabled={deleting}
                      onClick={() => setConfirmDelete(false)}
                    >
                      {en ? "Cancel" : "Отмена"}
                    </button>
                    <button
                      type="button"
                      className="delete-confirm-button"
                      disabled={deleting}
                      onClick={() => void remove()}
                    >
                      {deleting
                        ? en
                          ? "Deleting…"
                          : "Удаляем…"
                        : en
                          ? "Delete"
                          : "Удалить"}
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  className="delete-button"
                  onClick={() => setConfirmDelete(true)}
                >
                  {en ? "Delete task" : "Удалить задачу"}
                </button>
              ))}
          </form>
        </div>
      )}
      {importDialog && (
        <div
          className="modal-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setImportDialog(false);
          }}
        >
          <form className="modal" onSubmit={claimImport}>
            <div className="modal-head">
              <h2>{en ? "Import tasks" : "Перенести задачи"}</h2>
              <button
                type="button"
                className="close"
                onClick={() => setImportDialog(false)}
              >
                <X size={20} />
              </button>
            </div>
            <label>
              {en ? "Import code" : "Код переноса"}
              <input
                autoFocus
                value={importCode}
                onChange={(e) => setImportCode(e.target.value)}
                required
              />
            </label>
            <button className="primary-button submit" disabled={importing}>
              {importing
                ? en
                  ? "Importing…"
                  : "Переносим…"
                : en
                  ? "Import"
                  : "Перенести"}
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
