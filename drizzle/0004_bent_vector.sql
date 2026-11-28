CREATE TABLE `bot_task_drafts` (
	`user_id` text PRIMARY KEY NOT NULL,
	`id` text NOT NULL,
	`title` text NOT NULL,
	`stage` text NOT NULL,
	`created_at` text NOT NULL
);
