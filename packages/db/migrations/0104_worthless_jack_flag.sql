CREATE TABLE `review_guides` (
	`id` text PRIMARY KEY NOT NULL,
	`conversation_id` text NOT NULL,
	`writer_id` text NOT NULL,
	`target` text NOT NULL,
	`branch` text,
	`base` text,
	`agent` text NOT NULL,
	`model` text NOT NULL,
	`state` text NOT NULL,
	`error` text,
	`before_tree` text NOT NULL,
	`after_tree` text NOT NULL,
	`files` text NOT NULL,
	`steps` text NOT NULL,
	`read` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`conversation_id`) REFERENCES `conversations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `review_guides_conversation` ON `review_guides` (`conversation_id`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `review_guides_writer` ON `review_guides` (`writer_id`);