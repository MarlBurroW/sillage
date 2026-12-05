CREATE TABLE `browser_profile_history` (
	`id` text PRIMARY KEY NOT NULL,
	`profile_id` text NOT NULL,
	`url` text NOT NULL,
	`host` text NOT NULL,
	`title` text DEFAULT '' NOT NULL,
	`visit_count` integer DEFAULT 1 NOT NULL,
	`last_visit_at` integer NOT NULL,
	FOREIGN KEY (`profile_id`) REFERENCES `browser_profiles`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_browser_profile_history_url` ON `browser_profile_history` (`profile_id`,`url`);--> statement-breakpoint
CREATE INDEX `idx_browser_profile_history_recent` ON `browser_profile_history` (`profile_id`,`last_visit_at`);--> statement-breakpoint
ALTER TABLE `browser_profiles` ADD `ignored_sites` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `browser_profiles` ADD `home_url` text DEFAULT 'https://www.google.com/' NOT NULL;