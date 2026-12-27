CREATE TABLE `card_pulls` (
	`card_id` text NOT NULL,
	`repo` text NOT NULL,
	`number` integer NOT NULL,
	`title` text NOT NULL,
	`created_by` text,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`card_id`, `repo`, `number`),
	FOREIGN KEY (`card_id`) REFERENCES `cards`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `idx_card_pulls_pull` ON `card_pulls` (`repo`,`number`);--> statement-breakpoint
ALTER TABLE `worktrees` ADD `pull` text;