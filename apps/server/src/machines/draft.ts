import type { ProjectRow } from '@sillage/db'
import { and, asc, eq, isNull, max, type SQL } from 'drizzle-orm'
import { conversations, worktrees, type Db } from '@sillage/db'
import {
  hasPlanLimits, MACHINE_TOPIC_LIMIT, machineReplies, machineUsageSchema, quotaReadDue, type AgentKind, type MachineAction, type MachineReply,
} from '@sillage/protocol'
import { DomainError } from '../errors.js'
import { serialized } from '../git-workflow.js'
import { createWorktree } from '../worktrees/create.js'
import { worktreeBase } from './git.js'
import { readAccountUsage } from '../agents/account-usage.js'
import { projectTopicRefs } from '../topics/topics.js'
import { refused, type Target } from './composer.js'
import type { Runtime } from './operations.js'
import { probe } from './probe.js'

/** These are the only probes the new-session page needs across all CLIs. Take the same
 * reservation as a launch to avoid running a binary halfway through an update. */
async function describe(host: Runtime, agent: AgentKind) {
  const release = host.sessions.useCli(agent)
  try {
    return await host.registry.adapter(agent).cli.describe()
  } finally {
    release()
  }
}

export async function describeAgents(host: Runtime) {
  return Promise.all(host.registry.all().map(async ({ kind }) => {
    const entry = await probe(describe(host, kind))
    return { agent: kind, installed: entry?.installed ?? null, version: entry?.version?.slice(0, 128) ?? null }
  }))
}

export async function draftContext(db: Db, host: Runtime, projectId: string | null, visible: SQL | undefined, recheck: () => void, repo?: string) {
  const base = repo ? worktreeBase(repo, host.config.paths.data) : undefined
  const descriptions = await describeAgents(host)
  const treeBase = await base
  recheck()
  const activity = new Map(db.select({ agent: conversations.agent, last: max(conversations.updatedAt) }).from(conversations)
    .where(and(visible, projectId ? eq(conversations.projectId, projectId) : isNull(conversations.projectId))).groupBy(conversations.agent).all().map(row => [row.agent, row.last]))
  const agents = descriptions.flatMap(entry => {
    try { host.sessions.assertCliEnabled(entry.agent) } catch { return [] }
    return [{ ...entry, lastUsed: activity.get(entry.agent) ?? null }]
  })
  return machineReplies.draft.parse({
    projectId, agents, treeBase,
    worktrees: projectId ? db.select({ id: worktrees.id, name: worktrees.name }).from(worktrees)
      .where(and(eq(worktrees.projectId, projectId), isNull(worktrees.removedAt))).orderBy(asc(worktrees.name)).limit(5000).all() : [],
    topics: projectId ? projectTopicRefs(db, projectId, MACHINE_TOPIC_LIMIT) : [],
  })
}

// Only return the new tree's identity. Local Git errors can include the host's
// private paths, and an existing branch may be checked out in another folder.
export function makeWorktree(db: Db, host: Runtime, userId: string, project: ProjectRow,
  { name, baseRef }: Extract<MachineAction, { action: 'worktree' }>, check: () => void,
): Promise<MachineReply<'worktree'>['result']> {
  const cwd = project.workspacePath
  return serialized(cwd, async () => {
    check()
    const base = await worktreeBase(cwd, host.config.paths.data)
    check()
    if (!base) return { kind: 'error', code: 'noRepo' } as const
    try {
      const row = await createWorktree({ db, config: host.config }, project, userId, name, baseRef, null, { check })
      host.worktreeStatus.forget(project.id)
      return { kind: 'created', id: row.id } as const
    } catch (error) {
      if (!(error instanceof DomainError)) throw error
      if (error.code === 'worktree_exists') return { kind: 'error', code: 'exists' } as const
      if (error.code === 'not_a_repository') return { kind: 'error', code: 'noRepo' } as const
      if (error.code === 'git_failed') return { kind: 'error', code: 'failed' } as const
      throw error
    }
  })
}

type Usage = Extract<MachineAction, { action: 'usage' }>

function readCost(host: Runtime, { userId }: Target, { agent, account }: Usage) {
  if (!hasPlanLimits(agent)) throw refused()
  if (!account) return 'free'
  const extra = host.accounts.get(agent).list(userId).find(row => row.ready && row.id === account)
  if (!extra?.quota) throw refused()
  return extra.quota
}

/** A linked editor may see the same cached limits as the host. A paid read is never
 * authorised, even if a peer asks for an account whose quota is still unknown. */
export async function draftUsage(host: Runtime, target: Target, action: Usage, recheck: () => Target) {
  const { agent, account, projectId } = action
  const { quotas } = host
  const cost = readCost(host, target, action)
  const known = quotas.reading(agent, account)
  if (quotaReadDue({ readCost: cost, ...known }, Date.now())) {
    const adapter = host.registry.adapter(agent)
    const release = host.sessions.useCli(agent)
    const reading = readAccountUsage(adapter, host.accounts, target.userId, account)
      .then(usage => quotas.recordRead(agent, account, usage), () => quotas.recordFailure(agent, account))
      .finally(release)
    await probe(reading)
  }
  if (cost !== readCost(host, recheck(), action)) throw refused()
  const { usage } = quotas.reading(agent, account)
  return machineUsageSchema.parse({ projectId, agent, account, usage: usage && { ...usage, credits: null } })
}
