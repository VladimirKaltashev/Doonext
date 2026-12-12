"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PreferencesPanel, usePreferences } from "../components/preferences";
import { captureText } from "../lib/bot-task-dates";
import { TaskGestures } from "../components/task-gestures";
import {
  Settings2,
  Ellipsis,
  ArrowUp,
  ArrowLeft,
  Check,
  ChevronDown,
  History,
  LogOut,
  Plus,
  X,
} from "lucide-react";
import { DateChoice } from "../components/date-choice";
import { CompletionHeatmap } from "../components/completion-heatmap";
import { TelegramLogin } from "../components/telegram-login";

type TelegramWebApp = {
  initDataUnsafe?: { user?: { language_code?: string } };
  colorScheme?: "light" | "dark";
  onEvent?: (event: string, handler: () => void) => void;
  offEvent?: (event: string, handler: () => void) => void;
  initData: string;
  platform?: string;
  sendData?: (data: string) => void;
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
  createdAt: string;
};
const dateKey = (d: Date) =>
  [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
const addDays = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return dateKey(d);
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

export default function Home() {
  const { prefs, update, ready } = usePreferences();
  const en = prefs.language === "en";
  const [settings, setSettings] = useState(false);
  const [action, setAction] = useState<Task | null>(null);
  const [draft, setDraft] = useState("");
  const [adding, setAdding] = useState(false);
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
  const refresh = useCallback(async () => {
    if (pending.current.size) return;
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
        canImport?: boolean;
        error?: string;
      };
      if (!response.ok) throw new Error(data.error);
      if (version !== refreshVersion.current) return;
      setTasks(data.tasks);
      setCanImport(Boolean(data.canImport));
      setSignin(false);
      setError("");
    } catch (e) {
      if (version !== refreshVersion.current) return;
      setError(
        !en && e instanceof Error
          ? e.message
          : en
            ? "Could not load tasks"
            : "Не удалось загрузить задачи",
      );
    } finally {
      if (version === refreshVersion.current) setLoading(false);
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
  const openNew = (parent = "") => {
    setEditing(null);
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
  const openEdit = (task: Task) => {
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
  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!title.trim()) return;
    setSaving(true);
    try {
      const response = await fetch(
        editing ? `/api/tasks/${editing.id}` : "/api/tasks",
        {
          method: editing ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json", ...telegramHeaders() },
          body: JSON.stringify({
            title,
            dueDate: dueDate || null,
            dueTime: dueDate && dueTime ? dueTime : null,
            priority: manualUrgent && importance === 1 ? 0 : importance,
            ...(editing ? {} : { parentId: parentId || null }),
          }),
        },
      );
      const data = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(data.error);
      if (!editing && !parentId && title === draft) setDraft("");
      setDialog(false);
      await refresh();
    } catch (e) {
      setError(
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
    pending.current.add(task.id);
    refreshVersion.current++;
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
  const active = roots.filter((t) => !t.completed);
  const [clock, setClock] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setClock(new Date()), 60000);
    return () => clearInterval(timer);
  }, []);
  const current = dateKey(clock);
  const recentStart = new Date(clock);
  recentStart.setDate(recentStart.getDate() - 2);
  recentStart.setHours(0, 0, 0, 0);
  const recentlyCompleted = tasks
    .filter(
      (task) =>
        task.completed &&
        task.completedAt &&
        new Date(task.completedAt).getTime() >= recentStart.getTime(),
    )
    .sort(
      (a, b) =>
        (b.completedAt ?? "").localeCompare(a.completedAt ?? "") ||
        a.title.localeCompare(b.title),
    );
  const tomorrow = addDays(1);
  const currentTime = `${String(clock.getHours()).padStart(2, "0")}:${String(clock.getMinutes()).padStart(2, "0")}`;
  const isOverdue = (task: Task) => {
    const key = effectiveKey(task);
    if (!key) return false;
    const date = key.slice(0, 10);
    const time = key.slice(11);
    return (
      date < current ||
      (date === current && time !== "99:99" && time < currentTime)
    );
  };
  const effectiveDate = (task: Task) =>
    effectiveKey(task)?.slice(0, 10) ?? null;
  const paused = active.filter((t) => t.pausedUntil && t.pausedUntil > current);
  const visible = active.filter(
    (t) => !t.pausedUntil || t.pausedUntil <= current,
  );
  const overdue = visible.filter(isOverdue);
  const urgent = visible.filter((t) => isUrgent(t, tomorrow) && !isOverdue(t));
  const buckets = [
    { name: en ? "Urgent" : "Срочно", items: urgent, tone: "urgent" },
    {
      name: en ? "Today" : "Сегодня",
      items: visible.filter(
        (t) =>
          effectiveDate(t) === current &&
          !isOverdue(t) &&
          !isUrgent(t, tomorrow),
      ),
      tone: "today",
    },
    { name: en ? "Overdue" : "Прошёл срок", items: overdue, tone: "late" },
    {
      name: en ? "Next 7 days" : "Ближайшие дни",
      items: visible.filter((t) => {
        const d = effectiveDate(t);
        return d && d > current && d <= addDays(7) && !isUrgent(t, tomorrow);
      }),
      tone: "soon",
    },
    {
      name: en ? "Later" : "Позже",
      items: visible.filter((t) => {
        const d = effectiveDate(t);
        return d && d > addDays(7) && !isUrgent(t, tomorrow);
      }),
      tone: "later",
    },
    {
      name: en ? "No deadline" : "Без срока",
      items: visible.filter((t) => !effectiveDate(t) && !isUrgent(t, tomorrow)),
      tone: "none",
    },
    { name: en ? "Paused" : "На паузе", items: paused, tone: "paused" },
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
  async function capture(event: React.FormEvent) {
    event.preventDefault();
    if (!draft.trim() || adding) return;
    setAdding(true);
    try {
      const response = await fetch("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...telegramHeaders() },
        body: JSON.stringify(captureText(draft)),
      });
      if (!response.ok) throw new Error();
      const { task } = (await response.json()) as { task: Task };
      setTasks((items) => [
        ...items.filter((item) => item.id !== task.id),
        task,
      ]);
      setDraft((value) => (value === draft ? "" : value));
    } catch {
      setError(en ? "Could not add task" : "Не удалось добавить задачу");
    } finally {
      setAdding(false);
    }
  }
  const row = (task: Task, child = false, footer = false) => {
    const allSub = child ? [] : children(task.id);
    const sub = allSub.filter((t) => !t.completed);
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
              {task.dueDate && (
                <span
                  className={
                    isOverdue(task) && !task.completed ? "overdue" : ""
                  }
                >
                  {niceDate(task.dueDate)}
                  {task.dueTime ? ` · ${en ? "by" : "до"} ${task.dueTime}` : ""}
                </span>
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
              {footer && task.parentId && (
                <span>
                  {en ? "from" : "из"}{" "}
                  {tasks.find((parent) => parent.id === task.parentId)?.title ??
                    (en ? "parent task" : "главной задачи")}
                </span>
              )}
              {allSub.length > 0 && (
                <span>
                  {allSub.length - sub.length}/{allSub.length}{" "}
                  {en ? "subtasks" : "подзадач"}
                </span>
              )}
            </span>
          </button>
          <button
            className="more"
            aria-label={en ? "Task actions" : "Действия с задачей"}
            onClick={() => setAction(task)}
          >
            <Ellipsis size={19} />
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
    <div className="app-shell">
      <main className="content">
        <header className="page-header">
          <h1>Doonext</h1>
          <div className="header-actions">
            <button
              className="secondary-button icon-button"
              aria-label={en ? "Settings" : "Настройки"}
              onClick={() => setSettings(true)}
            >
              <Settings2 size={19} />
            </button>
            {!signin && ready && (
              <>
                <button
                  className="secondary-button icon-button history-button"
                  aria-label={
                    view === "tasks"
                      ? en
                        ? "History"
                        : "История"
                      : en
                        ? "Back to tasks"
                        : "Назад к задачам"
                  }
                  title={
                    view === "tasks"
                      ? en
                        ? "History"
                        : "История"
                      : en
                        ? "Back to tasks"
                        : "Назад к задачам"
                  }
                  onClick={() =>
                    setView(view === "tasks" ? "history" : "tasks")
                  }
                >
                  {view === "tasks" ? (
                    <History size={19} />
                  ) : (
                    <ArrowLeft size={19} />
                  )}
                </button>
                {typeof window !== "undefined" &&
                  !window.Telegram?.WebApp?.initData && (
                    <button
                      className="secondary-button icon-button"
                      aria-label={en ? "Sign out" : "Выйти"}
                      title={en ? "Sign out" : "Выйти"}
                      onClick={async () => {
                        await fetch("/api/auth/telegram/logout", {
                          method: "POST",
                        });
                        void refresh();
                      }}
                    >
                      <LogOut size={19} />
                    </button>
                  )}
              </>
            )}
          </div>
        </header>
        {ready &&
          !prefs.seen &&
          !signin &&
          !loading &&
          !settings &&
          view === "tasks" && (
            <aside className="hint">
              <span>
                {en
                  ? "Hold a task to change its deadline. Choose your theme and language in "
                  : "Удерживай задачу, чтобы сменить срок. Тема и язык — в "}
                <button onClick={() => setSettings(true)}>
                  {en ? "Settings" : "настройках"}
                </button>
                .
              </span>
              <button
                aria-label={en ? "Dismiss" : "Скрыть"}
                onClick={() => update({ seen: true })}
              >
                <X size={16} />
              </button>
            </aside>
          )}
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
                <section className="bucket" key={bucket.name}>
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
                    <h2 className={bucket.tone}>{bucket.name}</h2>
                  )}
                  {(bucket.tone !== "late" || showOverdue) && (
                    <div className="bucket-body">
                      {bucket.items.map((t) => row(t))}
                    </div>
                  )}
                </section>
              ))}
            {!active.length && !recentlyCompleted.length && (
              <div className="empty">{en ? "No tasks" : "Нет задач"}</div>
            )}
            {recentlyCompleted.length > 0 && (
              <section className="bucket completed-bucket">
                <h2>
                  {en
                    ? "Completed · last 3 days"
                    : "Выполнено · последние 3 дня"}
                </h2>
                <div className="bucket-body">
                  {recentlyCompleted.map((t) =>
                    row(t, Boolean(t.parentId), true),
                  )}
                </div>
              </section>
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
          <form className="capture" onSubmit={capture}>
            <button
              type="button"
              aria-label={en ? "Add with details" : "Добавить с параметрами"}
              onClick={() => {
                openNew();
                setTitle(draft);
              }}
            >
              <Plus size={19} />
            </button>
            <input
              aria-label={en ? "Quick task" : "Быстрая задача"}
              placeholder={en ? "What needs doing?" : "Что нужно сделать?"}
              maxLength={240}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
            />
            <button
              disabled={adding || !draft.trim()}
              aria-label={en ? "Add" : "Добавить"}
              onMouseDown={(e) => e.preventDefault()}
            >
              <ArrowUp size={20} />
            </button>
          </form>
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
          <form className="modal" onSubmit={save}>
            <div className="modal-head">
              <h2>
                {editing
                  ? en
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
            <label>
              {en ? "Title" : "Название"}
              <input
                autoFocus
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={240}
                required
              />
            </label>
            <div className="date-field">
              <div className="field-label">{en ? "Deadline" : "Срок"}</div>
              <DateChoice
                en={en}
                key={editing?.id ?? "new"}
                value={dueDate}
                onChange={(value) => {
                  setDueDate(value);
                  if (!value) setDueTime("");
                }}
              />
            </div>
            {dueDate && (
              <label>
                {en ? "Due time" : "До какого времени"}
                <input
                  type="time"
                  value={dueTime}
                  onChange={(e) => setDueTime(e.target.value)}
                />
              </label>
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
