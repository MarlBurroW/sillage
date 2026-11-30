CREATE TABLE `journal_media` (
	`conversation_id` text NOT NULL,
	`hash` text NOT NULL,
	PRIMARY KEY(`conversation_id`, `hash`),
	FOREIGN KEY (`conversation_id`) REFERENCES `conversations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_journal_media_hash` ON `journal_media` (`hash`);--> statement-breakpoint
ALTER TABLE `conversations` ADD `journal_media_moved` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `conversations` ADD `journal_lightened_at` integer;