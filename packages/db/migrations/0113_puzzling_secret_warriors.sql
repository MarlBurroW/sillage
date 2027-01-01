CREATE TABLE `machine_grants` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`project_ids` text,
	`label` text NOT NULL,
	`local` integer NOT NULL,
	`writable` integer DEFAULT false NOT NULL,
	`files` integer DEFAULT false NOT NULL,
	`access` text DEFAULT '[]' NOT NULL,
	`access_version` integer DEFAULT 0 NOT NULL,
	`token_hash` text NOT NULL,
	`expires_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `machine_grants_token_hash_unique` ON `machine_grants` (`token_hash`);--> statement-breakpoint
CREATE TABLE `machine_links` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`origin` text NOT NULL,
	`name` text NOT NULL,
	`writable` integer NOT NULL,
	`files` integer DEFAULT false NOT NULL,
	`access` text DEFAULT '[]' NOT NULL,
	`access_version` integer DEFAULT 0 NOT NULL,
	`project` text,
	`project_count` integer,
	`pins` text,
	`ciphertext` text NOT NULL,
	`iv` text NOT NULL,
	`auth_tag` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
