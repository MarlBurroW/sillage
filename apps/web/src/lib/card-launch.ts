import { useState } from 'react'
import {
  agentConfigSchema,
  agentKindSchema,
  cardBranchName,
  defaultConfigFor,
  type AgentConfig,
  type AgentKind,
  type CardDto,
  type ProjectDto,
  type UserSettingsDto,
  type WorktreeDto,
} from '@sillage/protocol'
import { ApiRequestError } from './api'
import { useCreateConversation } from './conversations'
import { useTranslate } from './i18n'
import { useCurrentUser } from './session'
import { uuidv4 } from './uuid'
import { useBranches, useCreateWorktree, useWorktrees } from './worktrees'

/**
 * Starting configuration of a new session: the project preset first, then account defaults.
 * Project MCP servers and extra directories describe that project more precisely than universal
 * account defaults. Protocol defaults cover the round trip before either loads.
 *
 * Every surface that opens sessions starts here (drafts, card launches, handoffs, schedules,
 * automations, board maintenance), so a preset or default applies the same way on each.
 */
export function startingConfig(
  project: ProjectDto | undefined,
  settings: UserSettingsDto | undefined,
  agent: AgentKind,
): AgentConfig {
  return project?.defaultConfig[agent] ?? settings?.agentDefaults[agent] ?? defaultConfigFor(agent)
}

/** Where launched sessions work: each card's own worktree, or the project directory. */
export type LaunchPlace = 'worktree' | 'root'

/**
 * Launch settings remembered per project on this device. Starting several cards in a row should
 * cost one click each, so the panel reopens on what the last launch used rather than on defaults.
 */
interface LaunchMemory {
  agent: AgentKind | null
  configs: Partial<Record<AgentKind, AgentConfig>>
  place: LaunchPlace
  /** Most recent first; recalled as chips, since the same closing order comes back often. */
  instructions: string[]
}

const RECENT_INSTRUCTIONS = 5
const EMPTY: LaunchMemory = { agent: null, configs: {}, place: 'worktree', instructions: [] }

const storageKey = (userId: string, projectId: string) => `sillage.cardLaunch:${userId}:${projectId}`

/** Stored values outlive schema changes: anything that no longer parses is dropped, not trusted. */
function readMemory(key: string): LaunchMemory {
  try {
    const raw = JSON.parse(localStorage.getItem(key) ?? 'null') as Partial<LaunchMemory> | null
    if (!raw || typeof raw !== 'object') return EMPTY
    const agent = agentKindSchema.safeParse(raw.agent)
    const configs: LaunchMemory['configs'] = {}
    for (const value of Object.values(raw.configs ?? {})) {
      const parsed = agentConfigSchema.safeParse(value)
      if (parsed.success) configs[parsed.data.agent] = parsed.data
    }
    return {
      agent: agent.success ? agent.data : null,
      configs,
      place: raw.place === 'root' ? 'root' : 'worktree',
      instructions: Array.isArray(raw.instructions)
        ? raw.instructions.filter((entry): entry is string => typeof entry === 'string').slice(0, RECENT_INSTRUCTIONS)
        : [],
    }
  } catch {
    return EMPTY
  }
}

export function useLaunchMemory(projectId: string) {
  const { data: user } = useCurrentUser()
  const key = user ? storageKey(user.id, projectId) : null
  // Read on every render: the panel mounts on each opening, and another tab may have launched since.
  const memory = key ? readMemory(key) : EMPTY

  const remember = (input: { config: AgentConfig; place: LaunchPlace; instruction: string }) => {
    if (!key) return
    const instruction = input.instruction.trim()
    const next: LaunchMemory = {
      agent: input.config.agent,
      configs: { ...memory.configs, [input.config.agent]: input.config },
      place: input.place,
      instructions: instruction
        ? [instruction, ...memory.instructions.filter((entry) => entry !== instruction)].slice(0, RECENT_INSTRUCTIONS)
        : memory.instructions,
    }
    try {
      localStorage.setItem(key, JSON.stringify(next))
    } catch {
      // Disabled storage only costs the memory of the choice, not the launch.
    }
  }

  return { memory, remember }
}

/** Worktree a card's latest session used, if it still exists: resuming work lands in its tree. */
export function cardWorktree(card: CardDto, worktrees: WorktreeDto[] | undefined): WorktreeDto | undefined {
  const id = card.conversations.findLast((session) => session.worktreeId)?.worktreeId
  return id ? worktrees?.find((worktree) => worktree.id === id) : undefined
}

/** Branch the card works on once launched in its own tree: its current one, or the suggested name. */
export function cardTreeName(card: CardDto, worktrees: WorktreeDto[] | undefined): string {
  return cardWorktree(card, worktrees)?.name ?? cardBranchName(card.number, card.title)
}

export interface LaunchOutcome {
  card: CardDto
  conversationId?: string
  error?: string
}

/**
 * Starts one session per card without leaving the board. Cards go one after another: worktree
 * creation runs git in the project repository, and parallel `git worktree add` calls contend for
 * its lock.
 */
export function useCardLaunch(projectId: string, isRepository: boolean) {
  const t = useTranslate()
  const createConversation = useCreateConversation(projectId)
  const createWorktree = useCreateWorktree(projectId)
  const { data: worktrees, refetch: refetchWorktrees } = useWorktrees(isRepository ? projectId : undefined)
  const { data: branchInfo } = useBranches(isRepository ? projectId : undefined)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)

  /** The card's tree, a live tree already carrying its branch name, or a new one. */
  const treeFor = async (card: CardDto): Promise<string> => {
    const existing = cardWorktree(card, worktrees)
    if (existing) return existing.id
    const name = cardBranchName(card.number, card.title)
    const named = worktrees?.find((worktree) => worktree.name === name)
    if (named) return named.id
    try {
      // Same base as the draft's worktree form: the branch checked out in the project directory.
      const created = await createWorktree.mutateAsync({ name, baseRef: branchInfo?.current ?? 'HEAD' })
      return created.id
    } catch (error) {
      // Created meanwhile from another tab or by an agent: the list here was simply stale.
      if (error instanceof ApiRequestError && error.code === 'worktree_exists') {
        const { data: fresh } = await refetchWorktrees()
        const found = fresh?.find((worktree) => worktree.name === name)
        if (found) return found.id
      }
      throw error
    }
  }

  const launch = async (input: {
    cards: CardDto[]
    config: AgentConfig
    place: LaunchPlace
    instruction: string
    /** A topic for every launched session; absent, each session starts under its card's topic. */
    topic?: { id: string | null }
  }): Promise<LaunchOutcome[]> => {
    const outcomes: LaunchOutcome[] = []
    const instruction = input.instruction.trim()
    setProgress({ done: 0, total: input.cards.length })
    try {
      for (const card of input.cards) {
        try {
          const worktreeId = input.place === 'worktree' && isRepository ? await treeFor(card) : null
          // Same opening sentence as the draft: a CLI unaware of the card reads a bare “#5” as a list item.
          const text = [t('draft.card.prompt', { number: card.number }), instruction].filter(Boolean).join('\n\n')
          const created = await createConversation.mutateAsync({
            agent: input.config.agent,
            config: input.config,
            worktreeId,
            cardId: card.id,
            topicId: input.topic ? input.topic.id : card.topicId,
            title: card.title,
            firstMessage: { clientMessageId: uuidv4(), text, attachmentIds: [], mentions: [], skills: [] },
          })
          outcomes.push({ card, conversationId: created.id })
        } catch (error) {
          // One refusal must not strand the rest of the selection.
          outcomes.push({ card, error: error instanceof Error ? error.message : String(error) })
        }
        setProgress({ done: outcomes.length, total: input.cards.length })
      }
    } finally {
      setProgress(null)
    }
    return outcomes
  }

  return { launch, progress, worktrees }
}
