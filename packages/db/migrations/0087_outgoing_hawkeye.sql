-- Devices of the removed first extension have no secret and could never connect again.
DELETE FROM `browser_devices`;--> statement-breakpoint
ALTER TABLE `browser_devices` ADD `secret` text;--> statement-breakpoint
ALTER TABLE `browser_devices` ADD `last_seen_at` integer;