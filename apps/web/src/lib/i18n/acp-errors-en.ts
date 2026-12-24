import type { AcpUseErrorCode } from '@sillage/protocol'

/** Added agents (docs/ACP-AGENTS.md): why one cannot be used, and what it did otherwise than asked. */
export const acpErrorsEn = {
  'error.agent_not_found': 'This agent does not exist on this server.',
  'error.agent_removed': '{agent} was removed from this server. Continue with another agent, or ask an administrator to add it back.',
  'error.agent_disabled': '{agent} is turned off on this server.',
  'error.agent_not_installed': '{agent} is not installed on this server.',
  'error.agent_secret_missing': '{agent} is missing a setting. Ask an administrator.',
  'error.agent_builtin_only': '{agent} cannot be used here: Sillage cannot guarantee that it only reads.',
  'error.agent_sessions_unsupported': '{agent} cannot list and reopen the sessions started outside Sillage.',
  'error.acp_sign_in_required': '{agent} is not signed in. Ask an administrator.',
  'error.acp_protocol_unsupported': '{agent} speaks a version of the protocol that Sillage does not support.',
  'error.acp_start_failed': '{agent} could not start. Try again, or ask an administrator.',
  'error.acp_turn_failed': '{agent} could not answer: {message}',
  'acp.notice.optionKept': '{agent} kept {kept}; it did not switch to {requested}',
  'acp.notice.optionKeptReason': '{agent} kept {kept}; it did not switch to {requested}: {reason}',
  'acp.notice.mcpNotStarted': '{agent} did not accept these MCP servers, left out of this session: {servers}',
  'acp.notice.toolsNotSeen': '{agent} did not start Sillage’s tools: it cannot use them here',
  'acp.notice.sessionNotReopened': '{agent} could not reopen its session: a new one started from a copy of the conversation',
} satisfies Record<`error.${AcpUseErrorCode}` | `acp.notice.${string}`, string>
