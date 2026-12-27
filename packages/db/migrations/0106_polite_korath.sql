CREATE TABLE `acp_agents` (
	`key` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`source` text NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`launch` text NOT NULL,
	`install` text,
	`handshake` text,
	`failure` text,
	`vendor` text,
	`description` text,
	`website` text,
	`mark` text,
	`revision` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`removed_at` integer
);
--> statement-breakpoint
ALTER TABLE `conversations` ADD `instructions_sent` text;