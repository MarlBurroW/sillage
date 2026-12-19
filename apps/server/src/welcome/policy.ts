import { sillageToolOf, withPermissionChoice, type AgentConfig } from '@sillage/protocol'
import type { PermissionDecision } from '../agents/types.js'

/**
 * The welcome conversation uses Sillage's tools only, and never asks the person for a permission:
 * a first impression should not be an authorization prompt, and an onboarding has nothing to run
 * or edit (card 285). Every CLI starts asking before it acts, so each call reaches the decision
 * below instead of running on its own; read-only tools that never ask stay available.
 */
export function welcomeConfig(config: AgentConfig): AgentConfig {
  const asking = withPermissionChoice(config, 'manual')
  // A write in Codex's read-only sandbox needs an approval, which the decision below refuses.
  return asking.agent === 'codex' ? { ...asking, sandbox: 'read-only' } : asking
}

/** Sillage's tools run; anything else is refused without a card. */
export function welcomeToolDecision(toolName: string): PermissionDecision {
  return { decision: sillageToolOf(toolName) === null ? 'denied' : 'allowed', scope: 'once', decidedBy: 'welcome' }
}

/**
 * Tools of the `sillage` server a welcome conversation does without: projects and sessions come
 * after the recap, and personal instructions go through the review card.
 */
export const WELCOME_TOOLS_OFF = [
  'create_project', 'continue_in_project', 'delete_project', 'start_session', 'message_session', 'steer_session', 'interrupt_session',
  'edit_instructions', 'write_instructions',
]
