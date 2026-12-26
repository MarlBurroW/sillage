import { tmpdir } from 'node:os'
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import { DEFAULT_CLAUDE_CONFIG, type ClaudeConfig, type ConversationStatus, type SillageEvent } from '@sillage/protocol'
import { ClaudeStreamTranslator, type ClaudeStreamHost } from '../src/agents/claude/stream-translate.js'

/**
 * An SDK message as tests copy it from a probe, trimmed to the fields Sillage reads. The one cast
 * lives here: the SDK's types want every field the CLI sends.
 */
export function sdkMessage(fields: Record<string, unknown>): SDKMessage {
  return { uuid: 'u', session_id: 's', ...fields } as unknown as SDKMessage
}

/**
 * A translator on its own, with nothing behind it: no CLI to ask for commands, context or shell
 * output. What it journals and the statuses it sets are recorded; `host` replaces any part.
 */
export function claudeStream(config: Partial<ClaudeConfig> = {}, host: Partial<ClaudeStreamHost> = {}) {
  const events: SillageEvent[] = []
  const statuses: ConversationStatus[] = []
  const stream = new ClaudeStreamTranslator({
    cwd: tmpdir(),
    emit: (event) => events.push(event),
    setStatus: (status) => statuses.push(status),
    interactions: { hasBlocking: false, expireAll: () => {} },
    config: () => ({ ...DEFAULT_CLAUDE_CONFIG, ...config }),
    hostLogin: () => true,
    turnCloseGraceMs: () => 15_000,
    liveOutput: { follow: () => {}, forgetTask: () => {}, forgetCall: () => {} },
    sessionInit: () => {},
    permissionModeChanged: () => {},
    publishCommands: () => {},
    reportConfigDamage: () => false,
    publishContextUsage: async () => {},
    ...host,
  })
  const translate = (fields: Record<string, unknown>) => stream.translate(sdkMessage(fields))
  return { stream, events, statuses, translate }
}
