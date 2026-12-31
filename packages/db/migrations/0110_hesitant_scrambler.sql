CREATE TABLE `mcp_clients` (
	`id` text PRIMARY KEY NOT NULL,
	`issuer` text NOT NULL,
	`redirect_uris` text NOT NULL,
	`auth_method` text NOT NULL,
	`secret_hash` text,
	`refresh` integer NOT NULL,
	`created_at` integer NOT NULL,
	`authorized_at` integer
);
--> statement-breakpoint
CREATE TABLE `mcp_grants` (
	`token_id` text PRIMARY KEY NOT NULL,
	`client_id` text NOT NULL,
	`access_hash` text NOT NULL,
	`access_expires_at` integer NOT NULL,
	FOREIGN KEY (`token_id`) REFERENCES `api_tokens`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`client_id`) REFERENCES `mcp_clients`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `mcp_grants_access_hash_unique` ON `mcp_grants` (`access_hash`);--> statement-breakpoint
CREATE INDEX `idx_mcp_grants_client` ON `mcp_grants` (`client_id`);--> statement-breakpoint
CREATE TABLE `mcp_refresh_tokens` (
	`hash` text PRIMARY KEY NOT NULL,
	`token_id` text NOT NULL,
	`spent` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`token_id`) REFERENCES `mcp_grants`(`token_id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_mcp_refresh_grant` ON `mcp_refresh_tokens` (`token_id`);