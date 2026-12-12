import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const tasks = sqliteTable(
  "tasks",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    title: text("title").notNull(),
    dueDate: text("due_date"),
    dueTime: text("due_time"),
    captureKey: text("capture_key").unique(),
    sourceText: text("source_text"),
    resumeNote: text("resume_note"),
    pausedUntil: text("paused_until"),
    unitsDone: integer("units_done"),
    unitsTotal: integer("units_total"),
    estimateMinutes: integer("estimate_minutes"),
    remindMinutes: integer("remind_minutes"),
    remindAt: text("remind_at"),
    reminderSentAt: text("reminder_sent_at"),
    priority: integer("priority").notNull().default(2),
    parentId: text("parent_id"),
    completed: integer("completed", { mode: "boolean" })
      .notNull()
      .default(false),
    completedAt: text("completed_at"),
    inProgress: integer("in_progress", { mode: "boolean" })
      .notNull()
      .default(false),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    index("tasks_active").on(table.userId, table.completed, table.parentId),
  ],
);

export const chatPrompts = sqliteTable("chat_prompts", {
  key: text("key").primaryKey(),
  taskId: text("task_id")
    .notNull()
    .references(() => tasks.id, { onDelete: "cascade" }),
  mode: text("mode").notNull(),
  expires: integer("expires").notNull(),
});

export const migrationClaims = sqliteTable("migration_claims", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull(),
  claimedAt: text("claimed_at").notNull(),
});

export const reminderSettings = sqliteTable("reminder_settings", {
  userId: text("user_id").primaryKey(),
  scope: text("scope", {
    enum: ["all", "urgent", "urgent_important", "off"],
  }).notNull(),
  leadMinutes: integer("lead_minutes").notNull(),
  dateOnlyMinutes: integer("date_only_minutes").notNull().default(900),
  updatedAt: text("updated_at").notNull(),
});

export const botTaskDrafts = sqliteTable("bot_task_drafts", {
  userId: text("user_id").primaryKey(),
  id: text("id").notNull(),
  title: text("title").notNull(),
  stage: text("stage", { enum: ["choosing_date", "custom_date"] }).notNull(),
  createdAt: text("created_at").notNull(),
});

export const chatPreferences = sqliteTable("chat_preferences", {
  userId: text("user_id").primaryKey(),
  menuVersion: integer("menu_version").notNull().default(0),
  language: text("language", { enum: ["ru", "en"] })
    .notNull()
    .default("ru"),
});
