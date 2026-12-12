CREATE TABLE `chat_preferences` (
	`user_id` text PRIMARY KEY NOT NULL,
	`menu_version` integer DEFAULT 0 NOT NULL,
	`language` text DEFAULT 'ru' NOT NULL
);
