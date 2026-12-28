import { PageLoading, PageLoadError, PageNotFound } from '../components/PageLoading'
import { cliSettingsPath, configAccount, conversationPath } from '@sillage/protocol'
import { EyeOff, History, SquareKanban, X } from 'lucide-react'
import { Suspense, useEffect, useMemo, useState } from 'react'
import { agentLabel, useAgentList } from '../lib/agent-identities'
import { lazyWithReload } from '../lib/lazy-reload'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  agentKindSchema,
  cardBranchName,
  type AgentConfig,
  type AgentKind,
} from '@sillage/protocol'
import type { AgentSkillDto, AttachmentDto, McpServerStatus, SlashCommandDto } from '@sillage/protocol'
import { AgentIcon } from '../components/AgentIcon'
import { AgentTiles } from '../components/AgentTiles'
import { AgentInstallProgress } from '../components/AgentInstallProgress'
import { useConcentration } from '../lib/concentration'
import { AgentCauseLink } from '../components/chat/AgentFailure'
import { ConcentrationButton } from '../components/chat/ConcentrationButton'
import { Composer } from '../components/chat/Composer'
import { AccountChoice, AccountGlance } from '../components/chat/AccountChoice'
import { NavColumnUnfoldButton } from '../components/NavColumnUnfoldButton'
import { Banner, Button, IconButton, cx } from '../components/ui'
import { WorktreeSelect } from '../components/WorktreeSelect'
import { useFeatures } from '../lib/features'
import { useCards } from '../lib/cards'
import { startingConfig } from '../lib/card-launch'
import { offerAgentDefault } from '../lib/agent-defaults'
import { useMcpServers } from '../lib/mcp'
import {
  availabilityOf,
  builtinEntries,
  checkWarning,
  hiddenAgent,
  useAgentAvailability,
  useAgentCapabilities,
  useAgentInstall,
  useHiddenAgents,
  useMentionableAgents,
  startRefusal,
  versionMismatch,
  type BuiltinAvailability,
} from '../lib/agents'
import { useCliSessions, useImportCliSession } from '../lib/claude-sessions'
import { useProjectCommands } from '../lib/commands'
import { useFileDrop } from '../lib/file-drop'
import { useAllConversations, useCreateConversation } from '../lib/conversations'
import { outgoingRow, posted } from '../lib/outbox'
import { useProjects } from '../lib/projects'
import { queryKeys } from '../lib/query-keys'
import { useRememberProjectView } from '../lib/project-view'
import { formatDateTime } from '../lib/dates'
import { useTranslate } from '../lib/i18n'
import { showTerminal, usePanelPresence } from '../lib/panel'
import { useAnswered } from '../lib/use-answered'
import { useUserSettings } from '../lib/user-settings'
import { useWelcomeAgents, useWelcomeProfile } from '../lib/welcome'
import { useTopics } from '../lib/topics'
import { emptyChatState } from '../lib/chat-fold'
import { moveVoice, useVoiceTarget } from '../lib/voice/target'
import { TopicSelect } from '../components/TopicSelect'
import { ActionsLauncher } from '../components/actions/ActionsLauncher'
import { PanelToggle } from '../components/panel/PanelToggle'
import { DraftChips } from '../components/phone/DraftChips'
import { CardRefContext } from '../lib/card-refs'
import { THREAD_COLUMN } from './conversation/ConversationThreadContent'
import { ChatThread } from '../components/chat/ChatThread'
import { DraftScreen } from '../components/phone/DraftScreen'
import { keepThread } from '../lib/cache-budget'
import { lowerKeyboard, usePhoneLayout } from '../lib/viewport'
import { useQueryClient } from '@tanstack/react-query'

const SidePanel = lazyWithReload(() =>
  import('../components/panel/SidePanel').then((m) => ({ default: m.SidePanel })),
)

const VoiceMode = lazyWithReload(() => import('../components/voice/VoiceMode'))

/** Short date and time: enough to locate a session without consuming the row. */
function formatDay(ts: number): string {
  return formatDateTime(ts, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
}

/**
 * Conversation not yet created.
 *
 * Nothing is written to the database until a message is sent: clicking “+” must not leave an
 * empty, untitled thread. Creation and first message are submitted together, and the first turn
 * supplies the title.
 */
const NO_MCP_INVENTORY: McpServerStatus[] = []
const NO_COMMANDS: SlashCommandDto[] = []
const NO_SKILLS: AgentSkillDto[] = []
const NO_THREAD = emptyChatState()

/**
 * Missing CLI: availability, install button and option to stop suggesting it. During
 * installation, the row becomes its progress display.
 */
function InstallRow({ entry, onDismiss }: { entry: BuiltinAvailability; onDismiss: () => void }) {
  const t = useTranslate()
  const label = agentLabel(entry.agent)
  const install = useAgentInstall(entry, label)
  if (install.progress) {
    return (
      <div className="rounded-lg border border-line p-3">
        <AgentInstallProgress label={label} version={entry.preferredVersion} progress={install.progress} />
      </div>
    )
  }
  if (!install.offered) return null
  return (
    <div className="flex items-center justify-between gap-2 rounded-lg border border-line p-2">
      <span className="min-w-0 text-xs leading-snug text-ink-faint">{install.status}</span>
      <span className="flex shrink-0 items-center gap-1">
        <Button size="sm" variant="secondary" disabled={install.busy} onClick={install.start}>
          {install.action}
        </Button>
        <IconButton label={t('agent.install.dismiss')} size="sm" onClick={onDismiss}>
          <EyeOff size={14} />
        </IconButton>
      </span>
    </div>
  )
}

export function DraftConversationPage() {
  const { projectId } = useParams()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const { data: conversations } = useAllConversations()
  const createConversation = useCreateConversation(projectId ?? null)
  const concentration = useConcentration()
  const phone = usePhoneLayout()
  const panel = usePanelPresence()
  // Someone who is not technical sees the agent and the field; the rest waits behind « More
  // options » (card 285). A project new to them goes on with the agent they last talked to: on
  // their first project, the welcome conversation's.
  const novice = useWelcomeProfile() === 'nonTechnical'
  const [moreOptions, setMoreOptions] = useState(false)
  const simple = novice && !moreOptions
  const lastAgent = useWelcomeAgents()[0]

  // Initial value only: the CLI remains editable until sending.
  // Otherwise sidebar “+” would lock the draft to the last thread's CLI.
  const requested = agentKindSchema.safeParse(params.get('agent'))
  const suggested: AgentKind = requested.success
    ? requested.data
    : (conversations?.find((c) => c.projectId === (projectId ?? null))?.agent ?? (novice ? lastAgent : undefined) ?? 'claude')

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
  const missingClis = builtinEntries(availability?.agents).filter((entry) => !entry.installed && entry.reason !== 'disabled')
  const hiddenRows = missingClis.filter((entry) => hiddenAgent(entry, hiddenAgents.hidden))

  // Suggested CLI falls back to an installed one. Otherwise the form would open on
  // a disabled card yet still allow sending, since disabling only blocks clicks:
  // the default is “claude” or the project's last-thread CLI, neither of which
  // knows what is actually installed.
  //
  // Never replace an explicit choice, whether a click or URL `?agent=`:
  // switching under someone who just selected a CLI would be worse
  // than letting them see it is missing.
  const fallback = availability?.agents.find((a) => a.installed)?.agent
  const agent =
    chosenAgent ?? (requested.success || startRefusal(availability, suggested) === null ? suggested : (fallback ?? suggested))

  // Last activity per CLI where this draft starts (the project, or project-less discussions):
  // tells which agent this work usually goes to, from the list already loaded.
  const lastUsed = useMemo(() => {
    const result: Partial<Record<AgentKind, number>> = {}
    for (const c of conversations ?? []) {
      if (c.projectId !== (projectId ?? null)) continue
      if ((result[c.agent] ?? 0) < c.updatedAt) result[c.agent] = c.updatedAt
    }
    return result
  }, [conversations, projectId])

  const selectedAvailability = availabilityOf(availability?.agents, agent)
  const capabilities = useAgentCapabilities(agent)
  const blocked = startRefusal(availability, agent)
  // Model and usage probes launch the CLI server-side: wait until it is known to be installed,
  // otherwise a disabled or missing CLI only answers with refusals shown under its banner.
  const usable = selectedAvailability?.installed === true
  const selectedVersionNotice = versionMismatch(selectedAvailability)
  const warning = checkWarning(selectedAvailability)
  const selectedWarning = warning ? (
    <p className="text-xs sg-notice sg-notice-caution sg-notice-message phone:type-13">
      <span>{warning}</span>
      <AgentCauseLink agent={agent} signIn={selectedAvailability?.custom?.state === 'sign_in_required'} />
    </p>
  ) : null

  // Arriving from the board does not count: neither a card launch carrying its
  // reference nor the board's explicitly marked new-conversation button.
  const location = useLocation()
  const fromBoard =
    params.get('card') !== null || (location.state as { from?: string } | null)?.from === 'board'
  useRememberProjectView(projectId, fromBoard ? null : 'draft')

  const [config, setConfig] = useState<AgentConfig | null>(null)
  const { data: projects, isPending: projectPending, refetch: reloadProject } = useProjects()
  const project = projects?.find((p) => p.id === projectId)

  // The board opens this draft with its card. Nothing is associated until sending:
  // this is an initial value like the CLI, and the badge can be removed.
  const [detached, setDetached] = useState(false)
  const { data: cards } = useCards(projectId)
  const requestedCard = projectId ? params.get('card') : null
  const openedWith = detached ? undefined : cards?.find((entry) => entry.id === requestedCard)
  // Chosen here, on a phone: the server tells the agent which card the conversation handles.
  const [chosenCard, setChosenCard] = useState<string | null>(null)
  const card = chosenCard ? cards?.find((entry) => entry.id === chosenCard) : openedWith
  /**
   * The composer reads initial text only at mount. Rendering before the card is known would
   * freeze it without the mention; assigning it later would do nothing. Wait for the response
   * rather than remounting and losing text typed meanwhile.
   */
  const cardPending = Boolean(requestedCard) && !detached && cards === undefined

  // Worktree already associated with the card, if any: resuming work should land in
  // the right tree automatically. Most recent wins, since the card may have
  // changed branches along the way.
  const cardWorktree = card?.conversations.findLast((session) => session.worktreeId)?.worktreeId
  const [worktreeId, setWorktreeId] = useState<string | null>(null)
  const [worktreeTouched, setWorktreeTouched] = useState(false)
  const effectiveWorktreeId = projectId ? worktreeTouched ? worktreeId : (cardWorktree ?? worktreeId) : null

  // The topic the session will sit under: the one whose "+" opened this draft, else the card's.
  // Only a topic the project still has counts; a stale link falls back to none.
  const { data: topics } = useTopics(projectId)
  const requestedTopic = projectId ? params.get('topic') : null

  // A terminal's notification leads here (`terminalPath`): open the panel on it, once.
  const requestedTerminal = projectId ? params.get('terminal') : null
  useEffect(() => {
    if (requestedTerminal) showTerminal(requestedTerminal)
  }, [requestedTerminal])
  const [topicId, setTopicId] = useState<string | null>(null)
  const [topicTouched, setTopicTouched] = useState(false)
  const suggestedTopic = requestedTopic ?? card?.topicId ?? null
  const effectiveTopicId = projectId
    ? (() => { const id = topicTouched ? topicId : suggestedTopic; return id && topics?.some((topic) => topic.id === id) ? id : null })()
    : null

  // Nothing is sent before the first message, so the protocol defaults `startingConfig` falls
  // back on during loading are only a temporary starting point.
  const { data: userSettings } = useUserSettings()
  const { data: mcpRegistry } = useMcpServers()
  const defaults = startingConfig(project, userSettings, agent)
  // Claude configuration is meaningless for Codex: discard it when the CLI changes
  // rather than retaining it for server rejection.
  const effective = useMemo(
    () => (config?.agent === agent ? config : defaults),
    [config, agent, defaults],
  )
  const mentionable = useMentionableAgents(agent, usable)

  // Load only when the selected CLI persists readable local sessions.
  // A worktree hides the list: these sessions live in the project root. An added agent whose last
  // start failed would fail again here, under the warning that already says so.
  const { data: cliSessions, error: cliSessionsError } = useCliSessions(
    projectId,
    capabilities.cliSessions && !effectiveWorktreeId && Boolean(project && userSettings) && answered && blocked === null && warning === null && !simple,
    agent,
    configAccount(effective),
  )
  const cliSessionList = effectiveWorktreeId ? [] : (cliSessions?.sessions ?? [])
  const importSession = useImportCliSession(projectId ?? '', agent, configAccount(effective))

  // Selected CLI's slash commands, read in the target directory: otherwise typing
  // `/` here showed nothing until after the first turn.
  //
  // Wait until installation is known (`blocked` is also null before availability
  // loads) and the directory is known: a card may specify a worktree, so probing
  // the root meanwhile would launch a CLI needlessly. The composer is not
  // rendered yet anyway.
  const { data: projectCommands, error: commandsError } = useProjectCommands(
    projectId,
    agent,
    effectiveWorktreeId,
    capabilities.draftCommands &&
      answered &&
      blocked === null &&
      !cardPending,
    effective.agent === 'antigravity' ? effective.account : null,
  )

  const importAndOpen = async (sessionId: string) => {
    const created = await importSession.mutateAsync(sessionId)
    navigate(conversationPath(created), { replace: true })
  }

  // Drop handling follows composer state: without it (card loading) or without a CLI,
  // files have nowhere to go.
  const drop = useFileDrop(!cardPending && blocked === null)

  // Of the card it opened with: another one chosen meanwhile leaves what is typed where it is.
  const draftKey = openedWith ? `new:${projectId ?? ''}:card:${openedWith.id}` : `new:${projectId ?? ''}`
  const voice = useVoiceTarget(draftKey)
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
    if (selectedAvailability === undefined) throw new Error(t('agent.availability.pending'))
    const message = { id: clientMessageId, text, attachments, mentions, skills }
    if (!voice) {
      setLeaving(outgoingRow(message))
      if (phone) lowerKeyboard()
    }
    const created = await createConversation.mutateAsync({
      agent,
      config: effective,
      worktreeId: effectiveWorktreeId,
      cardId: card?.id ?? null,
      topicId: effectiveTopicId,
      // Use the card title rather than a message excerpt: the conversation handles named
      // work, and the CLI need not suggest a title.
      title: card?.title,
      firstMessage: { clientMessageId, text, attachmentIds, mentions, skills, voice },
    }).catch((err: unknown) => {
      setLeaving(null)
      throw err
    })

    // The conversation opens with its first message, which its journal is about to hold, and with
    // nothing else to wait for: a new thread is known to be empty.
    if (!voice) {
      posted(created.id, message)
      keepThread(queryClient, created.id, { state: NO_THREAD, cursor: 0, before: 0, hasMore: false })
    }
    // Before navigating, so the conversation opens with the question already above its composer.
    offerAgentDefault(created.id, effective, userSettings, Boolean(project?.defaultConfig[agent]), mcpRegistry?.servers)
    // The microphone stays open across the two pages: the conversation takes it over.
    if (voice) moveVoice(draftKey, created.id)
    // `replace`: going back must not return to a draft that no longer
    // has a purpose.
    navigate(conversationPath(created), { replace: true })
  }

  if (projectId && projectPending) return <PageLoading />
  if (projectId && !projects) return <PageLoadError retry={() => reloadProject()} />
  if (projectId && !project) return <PageNotFound title={t('project.notFound')} />

  // One row per missing CLI. Disabled CLIs are a configuration issue; installation would not
  // resolve their unavailability.
  const installRows = missingClis
    .filter((entry) => !hiddenAgent(entry, hiddenAgents.hidden))
    .map((entry) => (
      <InstallRow key={entry.agent} entry={entry} onDismiss={() => hiddenAgents.hide(entry.agent)} />
    ))
  // A subtle row restores hidden choices: hiding is not configuration and should not require
  // visiting settings.
  const hiddenNotice = hiddenRows.length > 0 ? (
    <p className="text-xs text-ink-faint">
      {t('agent.install.hidden', { labels: hiddenRows.map((entry) => agentLabel(entry.agent)).join(', ') })}{' '}
      <button type="button" className="underline hover:text-ink" onClick={hiddenAgents.reveal}>
        {t('agent.install.reveal')}
      </button>
    </p>
  ) : null
  const composer = cardPending ? null : (
    <Composer
      variant="draft"
      // An uncreated conversation's draft belongs to its project: the only thread we can
      // identify before it exists. Keep one draft per card, otherwise the free-form
      // creation draft would overwrite the card mention inserted here.
      draftKey={draftKey}
      // A sentence rather than just the number: a CLI unaware of the card has already
      // interpreted bare “#5” as the fifth item in a list.
      initialText={card ? `${t('draft.card.prompt', { number: card.number })} ` : ''}
      config={effective}
      // Nothing has launched: no CLI has MCP inventory or skills to report; these arrive
      // on the first turn. Slash commands can be read without a session where supported
      // (`draftCommands`). The composer filters Sillage-executed commands (`/compact`):
      // without a thread, there is no
      // plumbing to support them.
      mcpInventory={NO_MCP_INVENTORY}
      commands={projectCommands?.commands ?? NO_COMMANDS}
      skills={NO_SKILLS}
      status="idle"
      // Missing CLIs cannot be recovered server-side: the turn would fail after creation,
      // leaving an empty thread and a lost message.
      // A phone empties the field and keeps it: greyed out, it would say it takes no message.
      disabled={(createConversation.isPending && !phone) || blocked !== null}
      probeModels={usable}
      agents={mentionable}
      onSend={send}
      onInterrupt={() => {}}
      onConfigChange={setConfig}
      projectId={projectId ?? null}
      worktreeId={effectiveWorktreeId}
      plain={simple}
    />
  )
  const voiceMode = voice && blocked === null ? (
    <Suspense fallback={null}>
      <VoiceMode
        target={voice}
        conversationId={null}
        projectId={projectId ?? null}
        title={card?.title ?? t(projectId ? 'draft.title' : 'discussions.new')}
        state={NO_THREAD}
        loaded
        running={createConversation.isPending}
        activity={null}
        send={(text, clientMessageId) => send(text, [], [], [], clientMessageId, true)}
        onInterrupt={() => {}}
      />
    </Suspense>
  ) : null
  const sidePanel = projectId && panel.mounted ? (
    <Suspense fallback={null}>
      <SidePanel projectId={projectId} open={panel.open} />
    </Suspense>
  ) : null

  // A message longer than the screen shows its end, as the conversation opens on it.
  const firstMessage = leaving ? (
    <div className={phone ? 'draft-thread' : '@container/thread min-h-0 flex-1 overflow-y-auto'} ref={(node) => { if (node) node.scrollTop = node.scrollHeight }}>
      <CardRefContext.Provider value={projectId ?? null}>
        <div className={THREAD_COLUMN}><ChatThread rows={[{ kind: 'item', key: leaving.id, item: leaving }]} conversationId="" /></div>
      </CardRefContext.Provider>
    </div>
  ) : null

  if (phone) {
    const title = t(projectId ? 'draft.title' : 'discussions.new')
    return (
      <DraftScreen
        title={title}
        place={project?.name ?? t('discussions.personal')}
        note={simple ? t('draft.subtitle.simple') : undefined}
        projectId={projectId}
        agent={agent}
        leaving={firstMessage}
        notice={blocked ? <Banner>{blocked}</Banner> : selectedWarning}
        usage={simple || !usable ? null : <AccountGlance config={effective} onChange={setConfig} enabled={usable} />}
        voice={voiceMode}
        panel={sidePanel}
        drop={drop.handlers}
        chips={
          <DraftChips
            project={project}
            folding={novice ? { less: simple, toggle: () => setMoreOptions((open) => !open) } : undefined}
            agent={agent}
            agents={agents.filter((option) => !availabilityOf(hiddenRows, option))}
            onAgent={setChosenAgent}
            availability={availability?.agents}
            lastUsed={lastUsed}
            installs={<>
              {installRows}
              {hiddenNotice}
            </>}
            commands={projectCommands?.commands ?? NO_COMMANDS}
            commandsUnread={commandsError !== null}
            sessions={{
              list: capabilities.cliSessions ? cliSessionList : [],
              error: importSession.isError ? (importSession.error instanceof Error ? importSession.error.message : t('draft.import.error'))
                : capabilities.cliSessions && !effectiveWorktreeId && cliSessionsError ? (cliSessionsError instanceof Error ? cliSessionsError.message : t('draft.cliSessions.error'))
                : null,
              opening: importSession.isPending,
              open: (id) => void importAndOpen(id),
            }}
            config={effective}
            onConfig={setConfig}
            usable={usable}
            worktreeId={effectiveWorktreeId}
            onWorktree={(next) => { setWorktreeTouched(true); setWorktreeId(next) }}
            cards={cards}
            card={card}
            onCard={(next) => { setChosenCard(next); if (!next) setDetached(true) }}
            topics={topics ?? []}
            topicId={effectiveTopicId}
            onTopic={(next) => { setTopicTouched(true); setTopicId(next) }}
          />
        }
      >
        {composer}
      </DraftScreen>
    )
  }

  return (
    // `relative`: this container anchors the absolutely positioned side panel.
    <div className={cx("relative flex h-full flex-col overflow-clip pb-safe", concentration && "sg-concentration")} {...drop.handlers}>
      {/*
       * Same drop overlay as conversations: the composer already handles drops; it only needed
       * an area forwarding them.
       */}
      {drop.dragging ? (
        <div
          className={cx(
            'pointer-events-none absolute inset-2 z-30 flex items-center justify-center',
            'rounded-xl border-2 border-dashed border-accent bg-canvas/80 text-sm text-accent',
          )}
        >
          {t('conversation.drop.attach')}
        </div>
      ) : null}
      <header
        className={cx(
          // `py-1` around the 44px toggle: the panel header's height, so both toggles share a spot.
          'flex shrink-0 items-center gap-2 border-b border-line px-2 py-1',
          // Space reserved for the show-navigation button in this corner when the
          // sidebar is collapsed.
          concentration && 'sg-concentration-header',
        )}
      >
        {!concentration ? <NavColumnUnfoldButton /> : null}
        <div className="sg-conversation-heading min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{t(projectId ? 'draft.title' : 'discussions.new')}</p>
          <div className="flex items-center gap-1.5 text-[0.6875rem] text-ink-faint">
            <AgentIcon agent={agent} size={11} />
            <span>{projectId ? project?.name ?? t('project.notFound') : t('discussions.personal')}</span>
          </div>
        </div>
        {/*
         * Board access from the draft: this is where users choose what to work on, and cards
         * answer that question. The link is needed when opening a conversation before choosing
         * a work item.
         */}
        {projectId ? (
          <Button
            variant="ghost"
            size="sm"
            icon={<SquareKanban size={15} />}
            onClick={() => navigate(`/p/${projectId}/board`)}
          >
            {t('draft.board')}
          </Button>
        ) : null}
        {/*
         * The panel uses the project workspace: open terminals, files or diffs before any
         * session exists.
         */}
        {projectId && features('terminals') ? <ActionsLauncher projectId={projectId} size="sm" /> : null}
        <ConcentrationButton />
        {/* Last, 4px from the edge: where the open panel puts its own toggle. */}
        {projectId ? <PanelToggle page className="-mr-1" /> : null}
      </header>

      {firstMessage}
      {/* Keep the composer mounted so a refusal restores the draft and its attachments. */}
      <div hidden={leaving !== null} className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex sg-conversation-width flex-col gap-4 px-4 py-6 md:py-10">
          <div className="mb-2 flex flex-col gap-1">
            <h1 className="text-xl font-semibold tracking-tight">{t(projectId ? 'draft.title' : 'discussions.new')}</h1>
            <p className="text-sm text-ink-faint">{t(simple ? 'draft.subtitle.simple' : projectId ? 'draft.subtitle' : 'discussions.description')}</p>
          </div>

          {/*
           * One button that stays in place and folds the options back: looking at them must not
           * cost the short form, nor what was typed (the composer below keeps its place).
           */}
          {novice ? (
            <div className="flex items-center gap-2" data-draft-simple={simple ? '' : undefined}>
              <span className="flex min-w-0 flex-1 items-center gap-2 text-sm text-ink-soft">
                {simple ? (
                  <>
                    <AgentIcon agent={agent} size={16} />
                    <span className="truncate">{t('draft.simple.agent', { agent: agentLabel(agent) })}</span>
                  </>
                ) : null}
              </span>
              <Button type="button" variant="ghost" size="sm" aria-expanded={moreOptions} onClick={() => setMoreOptions((open) => !open)} data-draft-more>
                {t(moreOptions ? 'draft.less' : 'draft.more')}
              </Button>
            </div>
          ) : null}
          {/* The reason the field refuses input, or the agent may not answer, whatever is folded. */}
          {simple && blocked ? <Banner>{blocked}</Banner> : null}
          {simple ? selectedWarning : null}

          {/* Native radio buttons inside the tiles: arrow keys move between agents. */}
          {simple ? null : <fieldset className="flex flex-col gap-1.5">
            <legend className="mb-1.5 text-xs font-medium text-ink-soft">{t('draft.cli.legend')}</legend>
            <AgentTiles
              name="draft-agent"
              agents={agents.filter((option) => !availabilityOf(hiddenRows, option))}
              value={agent}
              onChange={setChosenAgent}
              availability={availability?.agents}
              lastUsed={lastUsed}
            />
            {selectedVersionNotice ? <p className="text-xs sg-notice sg-notice-caution sg-notice-message phone:type-13">{selectedVersionNotice}{' '}
              <Link className="underline hover:text-ink" to={cliSettingsPath(agent)}>{t('cliUpdates.manage')}</Link>
            </p> : null}
            {selectedWarning}
            {/*
             * No installed CLI, or `?agent=` naming a missing one: options alone would not
             * explain why the composer refuses input.
             */}
            {blocked ? <Banner>{blocked}</Banner> : null}

            {installRows}
            {hiddenNotice}
          </fieldset>}

          {/* Directly below the CLI: the same question, what the session starts with. */}
          {simple ? null : <AccountChoice config={effective} onChange={setConfig} enabled={usable} />}

          {/*
           * A probe 502 means the CLI did not answer; hiding it would imply this directory
           * simply has no commands.
           */}
          {commandsError && !simple ? (
            <p className="text-xs text-ink-faint">{t('draft.commands.unavailable')}</p>
          ) : null}

          {card ? (
            <div className="flex items-center gap-2 rounded-md border border-line bg-sunken px-3 py-2">
              <span className="text-xs font-medium text-ink-faint">#{card.number}</span>
              <span className="min-w-0 flex-1 truncate text-sm text-ink-soft">{card.title}</span>
              <IconButton label={t('draft.card.detach')} onClick={() => setDetached(true)}>
                <X size={14} />
              </IconButton>
            </div>
          ) : null}

          {projectId && features('worktrees') && !simple ? (
            <WorktreeSelect
              projectId={projectId}
              value={effectiveWorktreeId}
              onChange={(next) => {
                setWorktreeTouched(true)
                setWorktreeId(next)
              }}
              isRepository={project?.git !== null && project !== undefined}
              suggestedName={card ? cardBranchName(card.number, card.title) : undefined}
            />
          ) : null}

          {projectId && !simple ? (
            <TopicSelect projectId={projectId} topics={topics ?? []} value={effectiveTopicId}
              onChange={(next) => { setTopicTouched(true); setTopicId(next) }} />
          ) : null}

          {composer}

          {/*
           * CLI-started sessions in this directory can be adopted instead of creating a
           * conversation. Import copies nothing; the same session remains resumable with
           * `claude --resume`.
           */}
          {/*
           * Report a failed list load: otherwise the error looks indistinguishable from “no
           * sessions”.
           */}
          {capabilities.cliSessions && !effectiveWorktreeId && cliSessionsError && !simple ? (
            <Banner>
              {cliSessionsError instanceof Error
                ? cliSessionsError.message
                : t('draft.cliSessions.error')}
            </Banner>
          ) : null}
          {capabilities.cliSessions && cliSessionList.length > 0 && !simple ? (
            <details className="rounded-lg border border-line px-3 pb-2">
              <summary className="cursor-pointer py-3 text-xs font-medium text-ink-soft">
                {t('draft.cliSessions.title', { label: agentLabel(agent) })}
              </summary>
              <p className="mb-2 text-xs leading-snug text-ink-faint">
                {t('draft.cliSessions.description')}
              </p>
              <div className="flex flex-col gap-1.5 pointer-fine:max-h-72 pointer-fine:overflow-y-auto">
                {cliSessionList.map((session) => (
                  <button
                    key={session.sessionId}
                    type="button"
                    disabled={importSession.isPending}
                    onClick={() => void importAndOpen(session.sessionId)}
                    className="flex items-center gap-2.5 rounded-md border border-line px-3 py-2 text-left transition-colors hover:border-line-strong hover:bg-surface-high disabled:opacity-60"
                  >
                    <History size={15} className="shrink-0 text-ink-faint" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm text-ink">{session.title}</span>
                      {session.firstPrompt && session.firstPrompt !== session.title ? (
                        <span className="block truncate text-xs text-ink-faint">
                          {session.firstPrompt}
                        </span>
                      ) : null}
                    </span>
                    <span className="shrink-0 text-right text-[0.6875rem] leading-tight text-ink-faint">
                      {/* An added agent may not tell the date. */}
                      {session.lastModified > 0 ? (
                        <time dateTime={new Date(session.lastModified).toISOString()}>
                          {formatDay(session.lastModified)}
                        </time>
                      ) : null}
                      {session.gitBranch ? (
                        <span className="block max-w-32 truncate">{session.gitBranch}</span>
                      ) : null}
                    </span>
                  </button>
                ))}
              </div>
              {importSession.isError ? (
                <Banner>
                  {importSession.error instanceof Error
                    ? importSession.error.message
                    : t('draft.import.error')}
                </Banner>
              ) : null}
            </details>
          ) : null}
        </div>
      </div>

      {voiceMode}

      {sidePanel}
    </div>
  )
}
