CREATE TABLE `topics` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`name` text NOT NULL,
	`name_key` text NOT NULL,
	`color` text NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	`created_by` text,
	`created_by_conversation_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_topics_project_key` ON `topics` (`project_id`,`name_key`);--> statement-breakpoint
CREATE INDEX `idx_topics_project` ON `topics` (`project_id`,`position`);--> statement-breakpoint
ALTER TABLE `cards` ADD `topic_id` text;--> statement-breakpoint
ALTER TABLE `conversations` ADD `topic_id` text;