import type { FastifyInstance } from 'fastify'
import { QUOTA_AGENTS, type AgentKind, type QuotaReadCost, type QuotaSubject, type QuotasDto } from '@sillage/protocol'
import type { AccountProviders } from '../../agents/accounts.js'
import type { QuotaBoard } from '../../quotas/board.js'
import type { AppContext } from '../context.js'
import { requireUser } from '../require-user.js'

/**
 * The quotas someone can draw on: each enabled CLI's own login, which every account of the
 * instance uses by default, and their own additional accounts, never a colleague's. Answers from
 * memory: reading an account stays the job of `/api/agents/:agent/usage`.
 */
export function registerQuotaRoutes(app: FastifyInstance, ctx: AppContext, board: QuotaBoard, accounts: AccountProviders): void {
  // Signed-in accounts with a plan to watch: a Claude API key has none, and a subscription token
  // learns its limits from a model turn.
  const extraAccounts = (agent: AgentKind, userId: string): { id: string; label: string; readCost: QuotaReadCost }[] =>
    accounts.get(agent).list(userId).flatMap((account) => account.ready && account.quota
      ? [{ id: account.id, label: account.label, readCost: account.quota }]
      : [])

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
