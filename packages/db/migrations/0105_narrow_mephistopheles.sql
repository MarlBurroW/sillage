CREATE TABLE `restart_resumes` (
	`id` text PRIMARY KEY NOT NULL,
	`conversation_id` text NOT NULL,
	`status` text NOT NULL,
	`reason` text,
	`awaiting` integer DEFAULT false NOT NULL,
	`undelivered` integer DEFAULT false NOT NULL,
	`after_crash` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	`resolved_at` integer,
	`superseded_at` integer,
	FOREIGN KEY (`conversation_id`) REFERENCES `conversations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_restart_resumes_status` ON `restart_resumes` (`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_restart_resumes_conversation` ON `restart_resumes` (`conversation_id`,`created_at`);