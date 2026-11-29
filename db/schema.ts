import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const tasks = sqliteTable("tasks", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull(),
  title: text("title").notNull(),
  dueDate: text("due_date"),
  dueTime: text("due_time"),
  estimateMinutes: integer("estimate_minutes"),
  remindMinutes: integer("remind_minutes"),
  remindAt: text("remind_at"),
  reminderSentAt: text("reminder_sent_at"),
  priority: integer("priority").notNull().default(2),
  parentId: text("parent_id"),
  completed: integer("completed", { mode: "boolean" }).notNull().default(false),
  completedAt: text("completed_at"),
  inProgress: integer("in_progress", { mode: "boolean" }).notNull().default(false),
  createdAt: text("created_at").notNull(),
});

export const migrationClaims = sqliteTable("migration_claims", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull(),
  claimedAt: text("claimed_at").notNull(),
});

export const reminderSettings = sqliteTable("reminder_settings", {
  userId: text("user_id").primaryKey(),
  scope: text("scope", { enum: ["all", "urgent", "urgent_important", "off"] }).notNull(),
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
