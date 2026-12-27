PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_review_guides` (
	`id` text PRIMARY KEY NOT NULL,
	`conversation_id` text,
	`user_id` text,
	`project_id` text,
	`writer_id` text NOT NULL,
	`target` text NOT NULL,
	`branch` text,
	`base` text,
	`head` text,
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
	FOREIGN KEY (`conversation_id`) REFERENCES `conversations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_review_guides`("id", "conversation_id", "writer_id", "target", "branch", "base", "agent", "model", "state", "error", "before_tree", "after_tree", "files", "steps", "read", "created_at") SELECT "id", "conversation_id", "writer_id", "target", "branch", "base", "agent", "model", "state", "error", "before_tree", "after_tree", "files", "steps", "read", "created_at" FROM `review_guides`;--> statement-breakpoint
DROP TABLE `review_guides`;--> statement-breakpoint
ALTER TABLE `__new_review_guides` RENAME TO `review_guides`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `review_guides_conversation` ON `review_guides` (`conversation_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `review_guides_user` ON `review_guides` (`user_id`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `review_guides_writer` ON `review_guides` (`writer_id`);