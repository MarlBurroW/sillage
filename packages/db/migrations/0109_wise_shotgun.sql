PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_conversation_project_moves` (
	`id` text PRIMARY KEY NOT NULL,
	`conversation_id` text NOT NULL,
	`from_project_id` text,
	`allow_shared` integer DEFAULT false NOT NULL,
	`next_prompt` text,
	`to_project_id` text NOT NULL,
	`from_cwd` text NOT NULL,
	`through_seq` integer,
	`created_at` integer NOT NULL,
	`completed_at` integer,
	`error` text,
	FOREIGN KEY (`conversation_id`) REFERENCES `conversations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_conversation_project_moves`("id", "conversation_id", "from_project_id", "allow_shared", "next_prompt", "to_project_id", "from_cwd", "through_seq", "created_at", "completed_at", "error") SELECT "id", "conversation_id", "from_project_id", 0, NULL, "to_project_id", "from_cwd", "through_seq", "created_at", "completed_at", "error" FROM `conversation_project_moves`;--> statement-breakpoint
DROP TABLE `conversation_project_moves`;--> statement-breakpoint
ALTER TABLE `__new_conversation_project_moves` RENAME TO `conversation_project_moves`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `idx_conversation_project_moves_history` ON `conversation_project_moves` (`conversation_id`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `idx_conversation_project_moves_pending` ON `conversation_project_moves` (`conversation_id`) WHERE "conversation_project_moves"."completed_at" IS NULL;