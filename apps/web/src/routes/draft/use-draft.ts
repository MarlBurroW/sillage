import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useState, type ComponentProps } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import {
  agentKindSchema,
  cardBranchName,
  configAccount,
  conversationPath,
  type AgentConfig,
  type AgentKind,
  type AgentSkillDto,
  type AttachmentDto,
  type BuiltinAgent,
  type McpServerStatus,
  type SlashCommandDto,
} from '@sillage/protocol'
import type { Composer } from '../../components/chat/Composer'
import { offerAgentDefault } from '../../lib/agent-defaults'
import { useAgentList } from '../../lib/agent-identities'
import {
  availabilityOf,
  builtinEntries,
  checkWarning,
  hiddenAgent,
  startRefusal,
  useAgentAvailability,
  useAgentCapabilities,
  useHiddenAgents,
  useMentionableAgents,
  versionMismatch,
} from '../../lib/agents'
import { keepThread } from '../../lib/cache-budget'
import { startingConfig } from '../../lib/card-launch'
import { useCards } from '../../lib/cards'
import { emptyChatState } from '../../lib/chat-fold'
import { useCliSessions, useImportCliSession } from '../../lib/claude-sessions'
import { useProjectCommands } from '../../lib/commands'
import { useAllConversations, useCreateConversation } from '../../lib/conversations'
import { newDraftKey, readDraft, saveDraft } from '../../lib/composer-drafts'
import { carryChoices, useDraftChoices, type DraftTree } from '../../lib/draft-choices'
import { useFeatures } from '../../lib/features'
import { useFileDrop } from '../../lib/file-drop'
import { useTranslate } from '../../lib/i18n'
import { useMcpServers } from '../../lib/mcp'
import { useNamedTree } from '../../lib/named-tree'
import { outgoingRow, posted } from '../../lib/outbox'
import { showTerminal } from '../../lib/panel'
import { useRememberProjectView } from '../../lib/project-view'
import { useProjects } from '../../lib/projects'
import { queryKeys } from '../../lib/query-keys'
import { useTopics } from '../../lib/topics'
import { useAnswered } from '../../lib/use-answered'
import { useUserSettings } from '../../lib/user-settings'
import { lowerKeyboard, usePhoneLayout } from '../../lib/viewport'
import { moveVoice, useVoiceTarget } from '../../lib/voice/target'
import { useWelcomeAgents, useWelcomeProfile } from '../../lib/welcome'

const NO_MCP_INVENTORY: McpServerStatus[] = []
const NO_COMMANDS: SlashCommandDto[] = []
const NO_SKILLS: AgentSkillDto[] = []
export const NO_THREAD = emptyChatState()
const ROOT: DraftTree = { kind: 'root' }

interface DraftOptions {
  /** Null outside a project: a discussion. */
  projectId: string | null
  /** Where its text and its choices are kept, for a page that starts in any project. */
  place?: string
  /** Before the first message is shown as sent: what moves then starts from where it is now. */
  leave?: () => void
  /** Between the creation of the conversation and its page: the message field may still be on its way there. */
  handOver?: (from: string, to: string) => Promise<void>
}

export type Draft = ReturnType<typeof useDraft>

/**
 * A conversation not yet created: what it will start with, and its departure. A phone and a larger
 * screen draw it each in their own way (`PhoneDraft`, `DeskDraft`).
 *
 * Nothing is written to the database until a message is sent: clicking “+” must not leave an
 * empty, untitled thread. Creation and first message are submitted together, and the first turn
 * supplies the title.
 */
export function useDraft({ projectId, place, leave, handOver }: DraftOptions) {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const { data: conversations } = useAllConversations()
  const createConversation = useCreateConversation(projectId)
  const phone = usePhoneLayout()
  // Someone who is not technical sees the agent and the field; the rest waits behind « More
  // options » (card 285). A project new to them goes on with the agent they last talked to: on
  // their first project, the welcome conversation's.
  const novice = useWelcomeProfile() === 'nonTechnical'
  const [moreOptions, setMoreOptions] = useState(false)
  const simple = novice && !moreOptions
  const lastAgent = useWelcomeAgents()[0]

  const requestedCard = projectId ? params.get('card') : null
  // The board opens this draft with its card. Nothing is associated until sending:
  // this is an initial value like the CLI, and the badge can be removed.
  const [detached, setDetached] = useState(false)
  const { data: cards } = useCards(projectId ?? undefined)
  // By its number too, as people name a card and write its address.
  const openedWith = detached ? undefined : cards?.find((entry) => entry.id === requestedCard || String(entry.number) === requestedCard)
  // Chosen here, on a phone: the server tells the agent which card the conversation handles.
  const [chosenCard, setChosenCard] = useState<string | null>(null)
  const card = chosenCard ? cards?.find((entry) => entry.id === chosenCard) : openedWith
  /**
   * The composer reads initial text only at mount. Rendering before the card is known would
   * freeze it without the mention; assigning it later would do nothing. Wait for the response
   * rather than remounting and losing text typed meanwhile.
   */
  const cardPending = Boolean(requestedCard) && !detached && cards === undefined

  // An uncreated conversation's draft belongs to its project: the only thread we can identify before
  // it exists. One per card too, otherwise the free-form draft would take the card's place. Of the
  // card it opened with: another one chosen meanwhile leaves what is typed where it is.
  const ofProject = place ?? newDraftKey(projectId)
  const key = openedWith ? `${ofProject}:card:${openedWith.id}` : ofProject
  const { choices, choose, forget } = useDraftChoices(key)

  // Initial value only: the CLI remains editable until sending.
  // Otherwise sidebar “+” would lock the draft to the last thread's CLI.
  const requested = agentKindSchema.safeParse(params.get('agent'))
  const suggested: AgentKind = requested.success
    ? requested.data
    : (conversations?.find((c) => c.projectId === projectId)?.agent ?? (novice ? lastAgent : undefined) ?? 'claude')

  const agents = useAgentList()
  const [chosenAgent, setChosenAgent] = useState<AgentKind | null>(null)
  const { data: availability } = useAgentAvailability()
  // What the device kept of the last visit draws the page; what starts a CLI waits for the server's own word.
  const answered = useAnswered(queryKeys.agents.availability())
  const t = useTranslate()
  const features = useFeatures()
  // Account-hidden CLIs are neither offered for installation nor selectable while
  // missing: Claude-only users should not have to skip past them.
  const hiddenAgents = useHiddenAgents()
  const missing = builtinEntries(availability?.agents).filter((entry) => !entry.installed && entry.reason !== 'disabled')
  const hidden = missing.filter((entry) => hiddenAgent(entry, hiddenAgents.hidden))

  // Suggested CLI falls back to an installed one. Otherwise the form would open on
  // a disabled card yet still allow sending, since disabling only blocks clicks:
  // the default is “claude” or the project's last-thread CLI, neither of which
  // knows what is actually installed.
  //
  // Never replace an explicit choice, whether a click or URL `?agent=`:
  // switching under someone who just selected a CLI would be worse
  // than letting them see it is missing. The choice of an earlier visit is no longer one once its
  // CLI is gone.
  const fallback = availability?.agents.find((a) => a.installed)?.agent
  const found = requested.success || !choices.agent || startRefusal(availability, choices.agent) !== null ? suggested : choices.agent
  const agent =
    chosenAgent ?? (requested.success || startRefusal(availability, found) === null ? found : (fallback ?? found))

  // Last activity per CLI where this draft starts (the project, or project-less discussions):
  // tells which agent this work usually goes to, from the list already loaded.
  const lastUsed = useMemo(() => {
    const result: Partial<Record<AgentKind, number>> = {}
    for (const c of conversations ?? []) {
      if (c.projectId !== projectId) continue
      if ((result[c.agent] ?? 0) < c.updatedAt) result[c.agent] = c.updatedAt
    }
    return result
  }, [conversations, projectId])

  const entry = availabilityOf(availability?.agents, agent)
  const capabilities = useAgentCapabilities(agent)
  const blocked = startRefusal(availability, agent)
  // Model and usage probes launch the CLI server-side: wait until it is known to be installed,
  // otherwise a disabled or missing CLI only answers with refusals shown under its banner.
  const usable = entry?.installed === true
  const warning = checkWarning(entry)

  // Arriving from the board does not count: neither a card launch carrying its
  // reference nor the board's explicitly marked new-conversation button.
  const location = useLocation()
  const fromBoard =
    params.get('card') !== null || (location.state as { from?: string } | null)?.from === 'board'
  useRememberProjectView(projectId ?? undefined, fromBoard || place ? null : 'draft')

  const { data: projects, isPending: projectPending, refetch: reloadProject } = useProjects()
  const project = projects?.find((p) => p.id === projectId)

  // Worktree already associated with the card, if any: resuming work should land in
  // the right tree automatically. Most recent wins, since the card may have
  // changed branches along the way.
  const cardTree = card?.conversations.findLast((session) => session.worktreeId)?.worktreeId
  const isRepository = project !== undefined && project.git !== null
  const treesOffered = isRepository && features('worktrees')
  const chosenTree = treesOffered ? choices.tree : undefined
  const { worktrees, reading, branches, treeNamed } = useNamedTree(treesOffered && (!phone || chosenTree) ? projectId : null)
  // One kept from an earlier visit may have been cleaned up since.
  const gone = chosenTree?.kind === 'tree' && worktrees !== undefined && !reading && !worktrees.some((one) => one.id === chosenTree.id)
  // A card without a tree gets one of its own, named after it: agents on several cards would step on
  // each other in the project's directory. On a phone its sheet proposes the name.
  const cardPlan: DraftTree = card && treesOffered && !phone && !simple ? { kind: 'new', name: cardBranchName(card.number, card.title), baseRef: '' } : ROOT
  const tree: DraftTree = projectId ? (gone ? undefined : chosenTree) ?? (cardTree ? { kind: 'tree', id: cardTree } : cardPlan) : ROOT
  const worktreeId = tree.kind === 'tree' ? tree.id : null

  // The topic the session will sit under: the one whose "+" opened this draft, else the card's.
  // Only a topic the project still has counts; a stale link falls back to none.
  const { data: topics } = useTopics(projectId ?? undefined)
  const requestedTopic = projectId ? params.get('topic') : null
  const [topicTouched, setTopicTouched] = useState(false)
  const wantedTopic = topicTouched || !requestedTopic ? choices.topic : undefined
  const topicId = (() => {
    const id = wantedTopic === undefined ? requestedTopic ?? card?.topicId ?? null : wantedTopic
    return projectId && id && topics?.some((topic) => topic.id === id) ? id : null
  })()

  // A terminal's notification leads here (`terminalPath`): open the panel on it, once.
  const requestedTerminal = projectId ? params.get('terminal') : null
  useEffect(() => {
    if (requestedTerminal) showTerminal(requestedTerminal)
  }, [requestedTerminal])

  // Nothing is sent before the first message, so the protocol defaults `startingConfig` falls
  // back on during loading are only a temporary starting point.
  const { data: userSettings } = useUserSettings()
  const { data: mcpRegistry } = useMcpServers()
  const defaults = startingConfig(project, userSettings, agent)
  const own = choices.configs[agent]
  const config = useMemo(() => own ?? defaults, [own, defaults])
  const setConfig = (next: AgentConfig) => choose((now) => ({ configs: { ...now.configs, [next.agent]: next } }))
  const mentionable = useMentionableAgents(agent, usable)

  // Load only when the selected CLI persists readable local sessions.
  // A worktree hides the list: these sessions live in the project root. An added agent whose last
  // start failed would fail again here, under the warning that already says so.
  const { data: cliSessions, error: cliSessionsError } = useCliSessions(
    projectId ?? undefined,
    capabilities.cliSessions && !worktreeId && Boolean(project && userSettings) && answered && blocked === null && warning === null && !simple,
    agent,
    configAccount(config),
  )
  const importSession = useImportCliSession(projectId ?? '', agent, configAccount(config))
  const sessionsHere = capabilities.cliSessions && tree.kind === 'root'

  // Selected CLI's slash commands, read in the target directory: otherwise typing
  // `/` here showed nothing until after the first turn.
  //
  // Wait until installation is known (`blocked` is also null before availability
  // loads) and the directory is known: a card may specify a worktree, so probing
  // the root meanwhile would launch a CLI needlessly. The composer is not
  // rendered yet anyway.
  const { data: projectCommands, error: commandsError } = useProjectCommands(
    projectId ?? undefined,
    agent,
    worktreeId,
    capabilities.draftCommands &&
      answered &&
      blocked === null &&
      (!projectId || project !== undefined) &&
      !cardPending,
    config.agent === 'antigravity' ? config.account : null,
  )

  /**
   * Opens what was made in the place of this page, unless the reader left it meanwhile: they are not
   * called back, and find the conversation in its list. The browser's own address says so before React's.
   */
  const opener = () => {
    const address = () => window.location.pathname + window.location.search
    const from = address()
    return {
      still: () => address() === from,
      open: (created: Parameters<typeof conversationPath>[0]) => { if (address() === from) navigate(conversationPath(created), { replace: true }) },
    }
  }

  const importAndOpen = async (sessionId: string) => {
    const here = opener()
    here.open(await importSession.mutateAsync(sessionId))
  }

  // Drop handling follows composer state: without it (card loading) or without a CLI,
  // files have nowhere to go.
  const drop = useFileDrop(!cardPending && blocked === null)

  const voice = useVoiceTarget(key)
  const queryClient = useQueryClient()
  /** The first message while its conversation is being created: shown where the conversation will have it. */
  const [leaving, setLeaving] = useState<ReturnType<typeof outgoingRow> | null>(null)

  const send = async (
    text: string,
    attachmentIds: string[],
    mentions: string[],
    skills: string[],
    clientMessageId: string,
    voice = false,
    attachments: AttachmentDto[] = [],
  ) => {
    // The composer stays usable while availability loads, but the CLI picked meanwhile
    // may be disabled or missing: wait for the answer rather than send blind. The
    // server refuses disabled CLIs too; this only spares the round trip.
    if (entry === undefined) throw new Error(t('agent.availability.pending'))
    const message = { id: clientMessageId, text, attachments, mentions, skills }
    const here = opener()
    if (!voice) {
      leave?.()
      setLeaving(outgoingRow(message))
      if (phone) lowerKeyboard()
    }
    const create = async () => createConversation.mutateAsync({
      agent,
      config,
      // A new worktree is made only now that there is work for it. One made by a try that failed
      // further on is found again under its name.
      worktreeId: tree.kind === 'new' ? await treeNamed(tree.name, tree.baseRef) : worktreeId,
      cardId: card?.id ?? null,
      topicId,
      // Use the card title rather than a message excerpt: the conversation handles named
      // work, and the CLI need not suggest a title.
      title: card?.title,
      firstMessage: { clientMessageId, text, attachmentIds, mentions, skills, voice },
    })
    const created = await create().catch((err: unknown) => {
      setLeaving(null)
      // The field that would take the message back is gone with its page.
      if (!here.still() && !voice) saveDraft(key, { text: [text, readDraft(key).text].filter(Boolean).join('\n'), attachments, mentions, skills })
      throw err
    })

    // The conversation opens with its first message, which its journal is about to hold, and with
    // nothing else to wait for: a new thread is known to be empty.
    if (!voice) {
      posted(created.id, message)
      keepThread(queryClient, created.id, { state: NO_THREAD, cursor: 0, before: 0, hasMore: false })
    }
    // Before navigating, so the conversation opens with the question already above its composer.
    offerAgentDefault(created.id, config, userSettings, Boolean(project?.defaultConfig[agent]), mcpRegistry?.servers)
    forget()
    // The microphone stays open across the two pages: the conversation takes it over.
    if (voice) moveVoice(key, created.id)
    else await handOver?.(key, created.id)
    // `replace`: going back must not return to a draft that no longer
    // has a purpose.
    here.open(created)
  }

  const offered = agents.filter((option) => !availabilityOf(hidden, option))
  return {
    projectId,
    project,
    projects,
    projectPending,
    reloadProject,
    novice,
    simple,
    toggleOptions: () => setMoreOptions((open) => !open),

    agent,
    /** Those to choose from. */
    agents: offered,
    setAgent: (next: AgentKind) => { setChosenAgent(next); choose({ agent: next }) },
    availability,
    entry,
    lastUsed,
    usable,
    /** Why the agent cannot answer, and sending is off. */
    blocked,
    /** Why it may not. */
    warning,
    versionNotice: versionMismatch(entry),
    /** CLIs not installed that can be: one row each, unless the account no longer wants to hear of them. */
    missing: missing.filter((one) => !hiddenAgent(one, hiddenAgents.hidden)),
    hidden,
    hideAgent: (gone: BuiltinAgent) => {
      hiddenAgents.hide(gone)
      // The one in force leaves with its choice: the message goes to one that can answer.
      if (gone !== agent) return
      const next = suggested !== gone && startRefusal(availability, suggested) === null ? suggested : fallback
      setChosenAgent(next ?? null)
      choose({ agent: next })
    },
    revealAgents: hiddenAgents.reveal,

    config,
    setConfig,

    cards,
    card,
    cardPending,
    setCard: (next: string | null) => {
      setChosenCard(next)
      if (next) return
      if (openedWith) carryChoices(key, ofProject)
      setDetached(true)
    },

    treesOffered,
    tree,
    worktreeId,
    worktrees,
    /** The branch checked out in the project's directory. */
    currentBranch: branches?.current ?? null,
    setTree: (next: DraftTree) => choose({ tree: next }),
    createTree: async (name: string, baseRef: string) => {
      const id = await treeNamed(name, baseRef)
      choose({ tree: { kind: 'tree', id } })
    },
    topics: topics ?? [],
    topicId,
    setTopic: (next: string | null) => { setTopicTouched(true); choose({ topic: next }) },

    commandsUnread: commandsError !== null,
    commands: projectCommands?.commands ?? NO_COMMANDS,
    sessions: {
      list: sessionsHere ? (cliSessions?.sessions ?? []) : [],
      unread: sessionsHere && cliSessionsError ? (cliSessionsError instanceof Error ? cliSessionsError.message : t('draft.cliSessions.error')) : null,
      failed: importSession.isError ? (importSession.error instanceof Error ? importSession.error.message : t('draft.import.error')) : null,
      opening: importSession.isPending,
      open: (id: string) => void importAndOpen(id).catch(() => { /* `failed` says it. */ }),
    },

    choices,
    choose,
    drop,
    leaving,
    send,
    voice: blocked === null ? voice : null,
    speak: (text: string, clientMessageId: string) => send(text, [], [], [], clientMessageId, true),
    creating: createConversation.isPending,
    key,

    /** What the message field is given, whatever is drawn around it. */
    composer: {
      variant: 'draft',
      draftKey: key,
      config,
      // Nothing has launched: no CLI has MCP inventory or skills to report; these arrive
      // on the first turn. Slash commands can be read without a session where supported
      // (`draftCommands`). The composer filters Sillage-executed commands (`/compact`):
      // without a thread, there is no
      // plumbing to support them.
      mcpInventory: NO_MCP_INVENTORY,
      commands: projectCommands?.commands ?? NO_COMMANDS,
      skills: NO_SKILLS,
      status: 'idle',
      // Missing CLIs cannot be recovered server-side: the turn would fail after creation,
      // leaving an empty thread and a lost message. While the conversation is being created the
      // field stays open, greyed out it would say it takes no message and lose the caret.
      disabled: blocked !== null,
      probeModels: usable,
      agents: mentionable,
      onSend: send,
      onInterrupt: nothing,
      onConfigChange: setConfig,
      projectId,
      worktreeId,
      plain: simple,
    } satisfies ComponentProps<typeof Composer>,
  }
}

const nothing = () => {}
