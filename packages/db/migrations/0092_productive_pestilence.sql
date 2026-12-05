ALTER TABLE `attachments` ADD `notification_id` text REFERENCES notification_records(id) ON DELETE SET NULL;--> statement-breakpoint
CREATE INDEX `idx_attachments_notification` ON `attachments` (`notification_id`);--> statement-breakpoint
ALTER TABLE `notification_records` ADD `markdown` text;