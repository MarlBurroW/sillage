CREATE TABLE `pull_request_policies` (
	`project_id` text PRIMARY KEY NOT NULL,
	`settings` text NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `pull_request_watches` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`conversation_id` text NOT NULL,
	`user_id` text NOT NULL,
	`repo` text NOT NULL,
	`number` integer NOT NULL,
	`automatic` integer NOT NULL,
	`state` text NOT NULL,
	`issue` text,
	`created_at` integer NOT NULL,
	`checked_at` integer,
	`next_check_at` integer NOT NULL,
	`revision` integer DEFAULT 0 NOT NULL,
	`progress` text NOT NULL,
	`history` text NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`conversation_id`) REFERENCES `conversations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `pr_watch_active` ON `pull_request_watches` (`project_id`,`repo`,`number`) WHERE "pull_request_watches"."state" in ('active', 'paused');--> statement-breakpoint
CREATE INDEX `pr_watch_due` ON `pull_request_watches` (`state`,`next_check_at`);--> statement-breakpoint
CREATE INDEX `pr_watch_user` ON `pull_request_watches` (`user_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `pr_watch_conversation` ON `pull_request_watches` (`conversation_id`);