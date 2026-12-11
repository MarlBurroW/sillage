import type { FastifyInstance } from 'fastify'
import { QUOTA_AGENTS, type AgentKind, type QuotaReadCost, type QuotaSubject, type QuotasDto } from '@sillage/protocol'
import type { AntigravityAccountStore } from '../../antigravity-accounts/store.js'
import type { ClaudeAccountStore } from '../../claude-accounts/store.js'
import type { CodexAccountStore } from '../../codex-accounts/store.js'
import type { CopilotAccountStore } from '../../copilot-accounts/store.js'
import type { GrokAccountStore } from '../../grok-accounts/store.js'
import type { QuotaBoard } from '../../quotas/board.js'
import type { AppContext } from '../context.js'
import { requireUser } from '../require-user.js'

export interface QuotaAccountStores {
  claude: ClaudeAccountStore
  codex: CodexAccountStore
  grok: GrokAccountStore
  copilot: CopilotAccountStore
  antigravity: AntigravityAccountStore
}

/**
 * The quotas someone can draw on: each enabled CLI's own login, which every account of the
 * instance uses by default, and their own additional accounts, never a colleague's. Answers from
 * memory: reading an account stays the job of `/api/agents/:agent/usage`.
 */
export function registerQuotaRoutes(app: FastifyInstance, ctx: AppContext, board: QuotaBoard, stores: QuotaAccountStores): void {
  const extraAccounts = (agent: AgentKind, userId: string): { id: string; label: string; readCost: QuotaReadCost }[] => {
    // An API key has no plan to watch; a subscription token learns its limits from a model turn.
    if (agent === 'claude') return stores.claude.list(userId).filter((account) => account.kind === 'oauth').map((account) => ({ id: account.id, label: account.label, readCost: 'turn' }))
    if (agent === 'codex' || agent === 'grok' || agent === 'copilot' || agent === 'antigravity') {
      return stores[agent].list(userId).filter((account) => account.status === 'ready').map((account) => ({ id: account.id, label: account.label, readCost: 'free' }))
    }
    return []
  }

  app.get('/api/quotas', async (request): Promise<QuotasDto> => {
    const user = requireUser(request)
    const subjects: QuotaSubject[] = []
    const add = (agent: AgentKind, account: string | null, label: string | null, readCost: QuotaReadCost) => {
      subjects.push({ agent, account, label, readCost, ...board.reading(agent, account) })
    }
    for (const agent of QUOTA_AGENTS) {
      if (!ctx.config.agents[agent].enabled) continue
      add(agent, null, null, 'free')
      for (const account of extraAccounts(agent, user.id)) add(agent, account.id, account.label, account.readCost)
    }
    return { subjects }
  })
}
