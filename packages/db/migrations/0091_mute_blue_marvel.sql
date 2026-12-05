ALTER TABLE `notification_records` ADD `actions` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `notification_records` ADD `action_result` text;