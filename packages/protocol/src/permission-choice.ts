import type { BuiltinAgentConfig } from './agent-config.js'
import type { OnboardingAnswers } from './user-settings.js'

/** How much agents ask before acting, as the first-run choices name it. */
export type PermissionChoice = OnboardingAnswers['permission']

/**
 * Selected permission policy in each CLI's vocabulary. The four policies come from Claude; other
 * CLIs use the nearest available safeguard rather than an invented mode. Shared by the first-run
 * screens, which write account defaults, and the server, which starts the welcome conversation
 * and applies the welcome agent's choice. For the built-in CLIs only: nobody can say which mode of
 * another agent asks before acting.
 */
export function withPermissionChoice(config: BuiltinAgentConfig, choice: PermissionChoice): BuiltinAgentConfig {
  switch (config.agent) {
    case 'claude':
      return {
        ...config,
        permissionMode: ({ manual: 'manual', auto: 'auto', acceptEdits: 'acceptEdits', bypass: 'bypassPermissions' } as const)[choice],
      }
    case 'codex':
      return {
        ...config,
        askForApproval: choice === 'manual' ? 'untrusted' : choice === 'auto' ? 'on-request' : 'never',
        sandbox: choice === 'bypass' ? 'danger-full-access' : 'workspace-write',
      }
    case 'opencode':
      return {
        ...config,
        permissions: {
          ...config.permissions,
          edit: choice === 'manual' || choice === 'auto' ? 'ask' : 'allow',
          bash: choice === 'bypass' ? 'allow' : 'ask',
        },
      }
    case 'antigravity':
      return { ...config, permissionMode: choice === 'bypass' ? 'yolo' : choice === 'acceptEdits' ? 'auto_edit' : 'default' }
    case 'grok':
      return {
        ...config,
        permissionMode: ({ manual: 'default', auto: 'auto', acceptEdits: 'auto', bypass: 'bypassPermissions' } as const)[choice],
      }
    case 'copilot':
      // Copilot has no edits-only approval: accepting edits keeps asking, the safer neighbour.
      return { ...config, allowAll: ({ manual: 'off', auto: 'auto', acceptEdits: 'off', bypass: 'on' } as const)[choice] }
  }
}
