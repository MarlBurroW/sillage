CREATE TABLE `browser_profile_sites` (
	`id` text PRIMARY KEY NOT NULL,
	`profile_id` text NOT NULL,
	`domain` text NOT NULL,
	`url` text NOT NULL,
	`session_cookie` text,
	`session_cookie_chosen` integer DEFAULT false NOT NULL,
	`interval_hours` integer DEFAULT 24 NOT NULL,
	`status` text DEFAULT 'unknown' NOT NULL,
	`status_detail` text,
	`expires_at` integer,
	`session_only` integer DEFAULT false NOT NULL,
	`last_refresh_at` integer,
	`last_signed_in_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`profile_id`) REFERENCES `browser_profiles`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_browser_profile_sites_domain` ON `browser_profile_sites` (`profile_id`,`domain`);