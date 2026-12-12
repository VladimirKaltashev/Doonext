CREATE TABLE `chat_prompts` (
	`key` text PRIMARY KEY NOT NULL,
	`task_id` text NOT NULL,
	`mode` text NOT NULL,
	`expires` integer NOT NULL,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `tasks` ADD `capture_key` text;--> statement-breakpoint
ALTER TABLE `tasks` ADD `source_text` text;--> statement-breakpoint
ALTER TABLE `tasks` ADD `resume_note` text;--> statement-breakpoint
ALTER TABLE `tasks` ADD `paused_until` text;--> statement-breakpoint
ALTER TABLE `tasks` ADD `units_done` integer;--> statement-breakpoint
ALTER TABLE `tasks` ADD `units_total` integer;--> statement-breakpoint
CREATE UNIQUE INDEX `tasks_capture_key_unique` ON `tasks` (`capture_key`);--> statement-breakpoint
CREATE INDEX `tasks_active` ON `tasks` (`user_id`,`completed`,`parent_id`);