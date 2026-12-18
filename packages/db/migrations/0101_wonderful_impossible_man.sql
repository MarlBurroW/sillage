ALTER TABLE `conversations` ADD `welcome` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `instructions` ADD `user_id` text REFERENCES users(id) ON DELETE cascade;