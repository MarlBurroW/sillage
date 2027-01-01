ALTER TABLE `conversations` ADD `origin_transport` text;--> statement-breakpoint
-- OAuth identities (isMcpGrant) only work over MCP, even if the grant has since expired.
-- Personal keys work over either transport and their labels are user-defined.
UPDATE `conversations` SET `origin_transport` = 'mcp'
WHERE `origin_label` IS NOT NULL AND (
  (`created_by_token_id` IS NULL AND `origin_label` = 'MCP (stdio)')
  OR `created_by_token_id` IN (SELECT `id` FROM `api_tokens` WHERE `token_hash` = 'oauth:' || `id`)
);
