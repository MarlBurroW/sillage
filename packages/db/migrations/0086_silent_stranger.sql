CREATE TABLE `message_deliveries` (
	`position` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`conversation_id` text NOT NULL,
	`client_message_id` text NOT NULL,
	`queue_id` text NOT NULL,
	`fingerprint` text NOT NULL,
	`state` text NOT NULL,
	`visible` integer NOT NULL,
	`payload` text,
	FOREIGN KEY (`conversation_id`) REFERENCES `conversations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `message_deliveries_queue_id_unique` ON `message_deliveries` (`queue_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `idx_message_delivery_client` ON `message_deliveries` (`conversation_id`,`client_message_id`);--> statement-breakpoint
CREATE INDEX `idx_message_delivery_pending` ON `message_deliveries` (`state`,`conversation_id`,`position`) WHERE "message_deliveries"."payload" IS NOT NULL;