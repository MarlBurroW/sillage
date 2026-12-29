import { builtinRow, type AgentConfig, type AgentConfigOf, type BuiltinAgent } from '@sillage/protocol'

/** Whether a CLI set this way may stop on a request. `PERMISSION_POSTURE` says how much it is let do instead, for a caller of the API. */
const WAITS: { [K in BuiltinAgent]: (config: AgentConfigOf<K>) => boolean } = {
  claude: ({ permissionMode }) => permissionMode === 'manual' || permissionMode === 'acceptEdits' || permissionMode === 'plan',
  codex: ({ askForApproval, approvalsReviewer }) => askForApproval !== 'never' && approvalsReviewer !== 'auto_review',
  opencode: ({ permissions }) => permissions.edit === 'ask' || permissions.bash === 'ask' || permissions.webfetch === 'ask',
  grok: ({ permissionMode }) => permissionMode === 'default' || permissionMode === 'plan',
  antigravity: ({ permissionMode }) => permissionMode !== 'yolo',
  copilot: ({ mode, allowAll }) => mode !== 'autopilot' && allowAll !== 'on',
}

/**
 * Whether a session started with nobody at the keyboard may stop on a request until its longest
 * duration. The automatic modes decide by themselves; an added agent has words of its own Sillage
 * cannot vouch for, and counts as one that asks.
 */
export function mayWaitForSomeone(config: AgentConfig): boolean {
  // TypeScript cannot tie the row to the configuration's own CLI; the mapped type above does.
  return builtinRow(WAITS as Record<BuiltinAgent, (config: AgentConfig) => boolean>, config.agent)?.(config) ?? true
}
