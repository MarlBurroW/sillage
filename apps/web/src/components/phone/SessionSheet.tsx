import {
  BookOpen, BrushCleaning, CalendarClock, Cpu, FileCheck, Flame, FlaskConical, FolderGit2, ListChecks, MessagesSquare,
  Pencil, PlugZap, Snowflake,
} from 'lucide-react'
import type { ModelStandIn } from '../../lib/model-fallback'
import { memo, useState, type ReactNode } from 'react'
import {
  benchmarkPath, conversationPath, schedulePath,
  type AcpOption, type AgentConfig, type AgentSkillDto, type ConversationDto, type McpServerStatus, type ProjectDto, type SlashCommandDto,
} from '@sillage/protocol'
import { TOOL_ICONS, useConversationTools, type ConversationTool, type ConversationToolsProps } from '../../routes/conversation/use-conversation-tools'
import { useAgentInstalled } from '../../lib/agents'
import type { BackgroundWork } from '../../lib/background'
import { readContext } from '../../lib/context-usage'
import { useFeatures } from '../../lib/features'
import { formatTokens } from '../../lib/format'
import { useLocale, useTranslate, type MessageKey } from '../../lib/i18n'
import { useNow } from '../../lib/now'
import { setPanelOpen, setPanelTab, showAgentList } from '../../lib/panel'
import { useReviewAction } from '../../lib/review-guides'
import type { Signal } from '../../lib/signals'
import { useSkillLibrary } from '../../lib/skill-library'
import { useStatusBar } from '../../lib/status-bar'
import { useStatusData, type StatusStream } from '../../lib/status-data'
import type { SubAgent } from '../../lib/subagents'
import { useConversationToolbar, type ConversationToolKey } from '../../lib/toolbars'
import { ProjectAvatar } from '../ProjectAvatar'
import { SaveAgentDefault } from '../chat/AgentDefaultControls'
import { useAgentSettings } from '../chat/agent-settings'
import { chipValue, MODEL_EFFORT_KEYS } from '../chat/ComposerSettings'
import { mcpCount } from '../chat/McpControl'
import { SettingsPanel } from '../chat/SettingsPanel'
import { OPENS_PANEL, SIGNAL_ICONS, SIGNAL_TEXT } from '../chat/Signals'
import { SkillsInventory } from '../chat/SkillsControl'
import { statusPieces, type StatusPlace } from '../chat/status-bar/pieces'
import { PieceList } from '../chat/status-bar/StatusBar'
import { useSessionWatch } from '../pull-requests/WatchButton'
import { WatchIcon, watchStatus } from '../pull-requests/watch-marks'
import { ListGroup, ListRow, Tile, TileGrid } from '../ui'
import * as Sheet from '../ui/Sheet'
import { useSessionPlace } from './session-place'
import { StatusBarSettings, ToolbarSettings, WatchDialog, WorktreeCleanupDialog, WorktreeLeftoversDialog } from '../windows'

/** Tools the drawing gives a row rather than a tile, until the account pins them: what leaves the session, rarely used. */
const ROWS: readonly ConversationToolKey[] = ['export', 'handoff', 'move', 'turns']

/** A word or two under an icon, where the toolbar's names are sentences. */
const TILE_NAMES: Record<Exclude<ConversationToolKey, 'compact'>, MessageKey> = {
  'find': 'session.tile.find',
  'side-question': 'session.tile.aside',
  'goal': 'toolbar.tool.goal',
  'card': 'session.tile.card',
  'actions': 'session.tile.actions',
  'create-project': 'session.tile.createProject',
  'concentration': 'session.tile.focus',
  'turns': 'session.tile.turns',
  'details': 'session.tile.details',
  'usage': 'session.tile.usage',
  'instructions': 'session.tile.instructions',
  'export': 'session.tile.export',
  'handoff': 'session.tile.handoff',
  'move': 'session.tile.move',
}

interface SessionSheetProps extends ConversationToolsProps {
  project: ProjectDto | undefined
  /** May clean this project's worktrees. */
  canClean: boolean
  signals: Signal[]
  stream: StatusStream
  config: AgentConfig
  onConfigChange: (config: AgentConfig) => void
  appliedConfig: AgentConfig | null
  modelStandIn: ModelStandIn | null
  /** See `useAgentSettings`: what the session of an added agent offers. */
  agentOptions: AcpOption[] | undefined
  /** The agent's lists can be asked for (`useConversationAgent`). */
  usable: boolean
  mcpInventory: McpServerStatus[]
  commands: SlashCommandDto[]
  skills: AgentSkillDto[]
  runningSubAgents: SubAgent[]
  background: BackgroundWork[]
  /** Project sessions this discussion led to. */
  linked: ConversationDto[]
  /** Model, tokens and tools stay out of the way, as in the composer. */
  plain: boolean
}

/**
 * Everything a session offers and says beyond its line: the tools of the toolbar and of its « More »,
 * the worktree, the model, the servers, the account. The rest of the page then keeps to the thread
 * and the message.
 *
 * Memoized for the page's sake, which renders at each beat of a streamed reply.
 */
export const SessionSheet = memo(function SessionSheet(props: SessionSheetProps) {
  const { sessionOpen, setSessionOpen } = props.dialogs
  return (
    <Sheet.Root open={sessionOpen} onOpenChange={setSessionOpen}>
      {/* Each choice applies at once: nothing is lost by closing. */}
      <Sheet.Content dirty={false} aria-describedby={undefined} data-session-sheet>
        <SessionMenu {...props} close={() => setSessionOpen(false)} />
      </Sheet.Content>
    </Sheet.Root>
  )
})

/** A window of the sheet's own, opened over it: closing it comes back to the list. */
type Over = 'model' | 'mcp' | 'skills' | 'status' | 'status-settings' | 'tools' | 'watch' | 'leftovers' | 'clean'

function SessionMenu({ close, project, canClean, signals, linked, plain, ...props }: SessionSheetProps & { close: () => void }) {
  const t = useTranslate()
  const { conversation, dialogs, isOwner } = props
  const [over, setOver] = useState<Over | null>(null)
  const back = (open: boolean) => { if (!open) setOver(null) }
  /** What acts on the page shows it: the sheet leaves with the press, not after it, or a field it opens could not raise the keyboard. */
  const leaving = (run: () => void) => () => { close(); run() }

  const tools = useConversationTools(props)
  const { items, save } = useConversationToolbar()
  const present = items.filter((item) => tools.has(item.key))
  const tiles = present.filter((item) => item.key !== 'compact' && (item.on || !ROWS.includes(item.key)))
  // That a turn runs is said by the line, and by the thread.
  const told = signals.filter((signal) => signal.kind !== 'running')
  const rows = ROWS.filter((key) => tools.has(key) && !tiles.some((item) => item.key === key))

  return (
    <>
      <Sheet.Header title={t('session.sheet.title')}
        action={<Sheet.Action onClick={() => setOver('tools')} data-more-customize>{t('session.sheet.customize')}</Sheet.Action>} />
      <Sheet.Body className="flex flex-col gap-3 px-4 pt-1">
        <TileGrid>
          {tiles.map(({ key }) => <ToolTile key={key} tool={tools.get(key)!} card={conversation.card?.number} onPress={leaving(tools.get(key)!.run)} />)}
        </TileGrid>

        {told.length > 0 ? (
          <ListGroup>
            {told.map((signal) => {
              const Icon = SIGNAL_ICONS[signal.kind]
              const opens = OPENS_PANEL.has(signal.kind)
              return (
                <ListRow key={signal.kind} data-signals={signal.kind} title={signal.label} detail={signal.detail.split('\n')[0] || undefined}
                  icon={<Icon className={SIGNAL_TEXT[signal.family]} />}
                  onClick={opens ? leaving(showAgentList) : undefined} chevron={opens} />
              )
            })}
          </ListGroup>
        ) : null}

        <PlaceGroup conversation={conversation} project={project} canClean={canClean} over={over} setOver={setOver} leaving={leaving} />

        {plain ? null : <AgentGroup {...props} compact={tools.get('compact')} over={over} setOver={setOver} close={close} />}

        <ListGroup>
          {rows.map((key) => (
            <ListRow key={key} data-tool={key} icon={TOOL_ICONS[key]} title={t(`toolbar.tool.${key}`)} disabled={tools.get(key)!.disabled} onClick={leaving(tools.get(key)!.run)} />
          ))}
          {isOwner ? <ListRow icon={<Pencil />} title={t('session.rename')} onClick={leaving(() => dialogs.setRenameOpen(true))} data-session-rename /> : null}
          {project ? <ListRow icon={<ProjectAvatar project={project} className="size-5" />} title={project.name} value={t('session.project')} to={`/p/${project.id}`} onClick={close} /> : null}
          {conversation.benchmarkId ? <ListRow icon={<FlaskConical />} title={t('benchmark.runOf')} to={benchmarkPath(conversation.benchmarkId)} onClick={close} /> : null}
          {conversation.scheduleId && !conversation.projectId ? (
            <ListRow icon={<CalendarClock />} title={t('schedule.runOf')} to={schedulePath({ id: conversation.scheduleId, projectId: null })} onClick={close} data-schedule-run />
          ) : null}
          {linked.map((entry) => <ListRow key={entry.id} icon={<MessagesSquare />} title={entry.title} detail={t('discussions.project.linked')} to={conversationPath(entry)} onClick={close} />)}
          {project?.git ? <ListRow icon={<FolderGit2 />} title={t('worktrees.conversation.overview')} to={`/p/${project.id}#worktrees`} onClick={close} chevron /> : null}
        </ListGroup>
      </Sheet.Body>

      <ToolbarSettings open={over === 'tools'} onOpenChange={back}
        title={t('toolbar.settings.title.conversation')} fixed={t('toolbar.settings.fixed.conversation')}
        items={items} describe={(key) => ({ name: t(`toolbar.tool.${key}`), icon: TOOL_ICONS[key] })} save={save} />
    </>
  )
}

function ToolTile({ tool, card, onPress }: { tool: ConversationTool; card: number | undefined; onPress: () => void }) {
  const t = useTranslate()
  if (tool.key === 'compact') return null
  return (
    <Tile data-tool={tool.key} icon={tool.icon} disabled={tool.disabled} active={tool.pressed} onClick={onPress}
      label={tool.key === 'card' && card !== undefined ? t('session.tile.cardNumber', { number: card }) : t(TILE_NAMES[tool.key])}
      // What its mark or its icon says is only drawn; both names start with the tool's.
      aria-label={tool.indicatorLabel ?? tool.name}
      mark={tool.indicator} />
  )
}

/** Where the session works, and what is left to do there: what the worktree bar offers on a larger screen. */
function PlaceGroup({ conversation, project, canClean, over, setOver, leaving }: {
  conversation: ConversationDto
  project: ProjectDto | undefined
  canClean: boolean
  over: Over | null
  setOver: (over: Over | null) => void
  leaving: (run: () => void) => () => void
}) {
  const t = useTranslate()
  const place = useSessionPlace(conversation, project)
  const reviewOf = useReviewAction(conversation)
  const watched = useSessionWatch(conversation, place?.tree?.pullRequest)
  const { projectId } = conversation
  if (!projectId) return null
  const tree = place?.tree ?? null
  const worktrees = `/p/${projectId}#worktrees`
  const openGit = leaving(() => { setPanelTab('git'); setPanelOpen(true) })
  const files = tree ? tree.modified + tree.untracked : 0
  // A merged or empty tree has nothing left to review, but its guide stays within reach.
  const review = tree && tree.state !== 'missing' ? reviewOf({ scope: 'branch', path: tree.path }) : null
  const reviewable = review && (review.guide || tree?.state === 'unmerged' || tree?.state === 'dirty') ? review : null
  const follows = watched && (watched.watch || (watched.suggested && conversation.archivedAt === null)) ? watched : null
  if (!place && !follows) return null

  return (
    <>
      <ListGroup>
        {place ? (
          <ListRow data-session-place icon={place.icon(20)} title={<span className="font-mono text-[calc(14*var(--sg-type))]">{place.branch}</span>}
            detail={place.warning ? <span className="text-caution">{place.warning}</span> : place.detail}
            value={place.delivered && !place.warning ? undefined : place.state} {...(place.here ? { onClick: openGit, chevron: true } : { to: worktrees, onClick: leaving(() => {}) })} />
        ) : null}
        {reviewable ? (
          <ListRow icon={<ListChecks />} title={t(reviewable.guide ? 'review.open' : 'session.review')} chevron onClick={leaving(reviewable.open)}
            value={files > 0 ? t(files > 1 ? 'worktrees.files.many' : 'worktrees.files.one', { count: files }) : undefined} />
        ) : null}
        {follows ? (
          <ListRow icon={<WatchIcon watch={follows.watch} size={20} />} chevron onClick={() => setOver('watch')} aria-label={follows.label}
            title={follows.watch ? `${t('pr.title')} #${follows.watch.number}` : t('pr.watch')} value={follows.watch ? watchStatus(follows.watch) : undefined} />
        ) : null}
        {canClean && tree?.state === 'leftovers' ? <ListRow icon={<FileCheck />} title={t('worktrees.leftovers.review')} chevron onClick={() => setOver('leftovers')} /> : null}
        {canClean && (tree?.state === 'merged' || tree?.state === 'missing') ? <ListRow icon={<BrushCleaning />} title={t('worktrees.clean')} chevron onClick={() => setOver('clean')} /> : null}
      </ListGroup>
      {over === 'watch' && follows ? <WatchDialog watches={follows.watches} initial={follows.watch?.id} onClose={() => setOver(null)} session={follows.session} /> : null}
      {over === 'leftovers' && tree ? <WorktreeLeftoversDialog projectId={projectId} tree={tree} base={place?.base ?? null} onClose={() => setOver(null)} /> : null}
      {over === 'clean' && tree ? <WorktreeCleanupDialog projectId={projectId} tree={tree} base={place?.base ?? null} onClose={() => setOver(null)} /> : null}
    </>
  )
}

/** What runs the session: its model, its context, what it can reach, and what it spent. */
function AgentGroup({ conversation, config, onConfigChange, appliedConfig, modelStandIn, agentOptions, usable, mcpInventory, commands, skills, isOwner, stream, compact, over, setOver, close, ...props }: Omit<SessionSheetProps, 'project' | 'canClean' | 'signals' | 'linked' | 'plain' | 'compact'> & {
  compact: ConversationTool | undefined
  over: Over | null
  setOver: (over: Over | null) => void
  close: () => void
}) {
  const t = useTranslate()
  const features = useFeatures()
  const { projectId } = conversation
  const { groups, summary, mcp, mcpPanel } = useAgentSettings({
    config, onConfigChange, appliedConfig, modelStandIn, agentOptions, mcpInventory, disabled: !isOwner, probeModels: usable, projectId,
  })
  const library = useSkillLibrary(projectId ?? null).data
  const inLibrary = config.skillLibrary && library?.enabled ? library.skills.filter((skill) => skill.enabled && !skill.problem).length : 0
  const back = (open: boolean) => { if (!open) setOver(null) }

  const values = MODEL_EFFORT_KEYS.flatMap((key) => groups.find((group) => group.key === key) ?? []).map((group) => chipValue(group, t))
  // The mode of an added agent has its own row: after the name of a model, it would be cut.
  const mode = groups.find((group) => group.fixed)
  // Plan mode, or a safeguard taken off: on the model's row, as on the composer's chip.
  const caution = summary.some((segment) => segment.tone === 'caution')
  const context = readContext(stream.state.context)
  const { inputTokens, outputTokens, cacheCreationTokens, cacheReadTokens } = stream.state
  const tokens = inputTokens + outputTokens + cacheCreationTokens + cacheReadTokens

  return (
    <>
      <ListGroup>
        {groups.length > 0 ? (
          <ListRow data-session-model icon={<Cpu />} title={t('session.model')} value={values.join(' · ')} chevron onClick={() => setOver('model')}
            trailing={caution ? <i className="size-2 rounded-full bg-caution" /> : undefined} />
        ) : null}
        {mode ? <ListRow data-session-mode icon={mode.icon} title={mode.label} value={chipValue(mode, t)} chevron onClick={() => setOver('model')} /> : null}
        {compact ? (
          <ListRow data-tool="compact" icon={TOOL_ICONS.compact} title={compact.label} disabled={compact.disabled} onClick={() => { close(); compact.run() }}
            value={context ? `${Math.round(context.ratio * 100)} %` : undefined} />
        ) : null}
        {mcp && features('mcp') ? <ListRow data-session-mcp icon={<PlugZap />} title={t('session.mcp')} value={mcpCount(mcp.props) || undefined} chevron onClick={() => setOver('mcp')} /> : null}
        {features('skills') ? <ListRow data-session-skills icon={<BookOpen />} title={t('composer.skills.title')} value={inLibrary || skills.length || undefined} chevron onClick={() => setOver('skills')} /> : null}
        <ListRow data-session-status icon={stream.warm ? <Flame /> : <Snowflake />} chevron onClick={() => setOver('status')}
          title={t(stream.warm === null ? 'statusBar.sheet.title' : stream.warm ? 'composer.status.warm.label' : 'composer.status.cold.label')}
          value={tokens > 0 ? t('usage.tokens.total', { count: formatTokens(tokens) }) : undefined} />
      </ListGroup>

      <OverSheet open={over === 'model'} onOpenChange={back} title={t('composer.settings.title')}>
        <SettingsPanel groups={groups} disabled={!isOwner} extra={features('mcp') ? mcpPanel : undefined}
          defaults={<SaveAgentDefault config={config} projectId={projectId} disabled={!isOwner} />} onDone={() => setOver(null)} onClose={() => setOver(null)} />
      </OverSheet>
      <Sheet.Root open={over === 'mcp'} onOpenChange={back}>
        <Sheet.Content dirty={false} aria-describedby={undefined}>
          <Sheet.Header title={t('session.mcp')} />
          <Sheet.Body className="px-3 py-2">{mcpPanel}</Sheet.Body>
        </Sheet.Content>
      </Sheet.Root>
      <OverSheet open={over === 'skills'} onOpenChange={back} title={t('composer.skills.title')} size="tall">
        <SkillsInventory projectId={projectId ?? undefined} config={config} skills={skills} commands={commands} onClose={() => { setOver(null); close() }} />
      </OverSheet>
      <Sheet.Root open={over === 'status'} onOpenChange={back}>
        <Sheet.Content dirty={false} aria-describedby={undefined} data-session-status-sheet>
          <Sheet.Header title={t('statusBar.sheet.title')} action={<Sheet.Action onClick={() => setOver('status-settings')}>{t('session.sheet.customize')}</Sheet.Action>} />
          <Sheet.Body className="px-1.5"><SessionStatus conversation={conversation} config={config} stream={stream} {...props} close={close} /></Sheet.Body>
        </Sheet.Content>
      </Sheet.Root>
      <StatusBarSettings open={over === 'status-settings'} onOpenChange={(open) => { if (!open) setOver('status') }} agent={conversation.agent} />
    </>
  )
}

/** Around a panel that draws its own title. */
function OverSheet({ open, onOpenChange, title, size, children }: { open: boolean; onOpenChange: (open: boolean) => void; title: string; size?: 'tall'; children: ReactNode }) {
  return (
    <Sheet.Root open={open} onOpenChange={onOpenChange}>
      <Sheet.Content dirty={false} size={size} aria-describedby={undefined}>
        <Sheet.Title className="sr-only">{title}</Sheet.Title>
        {children}
      </Sheet.Content>
    </Sheet.Root>
  )
}

/** What the status line shows under the composer of a larger screen, piece by piece. */
function SessionStatus({ conversation, config, stream, runningSubAgents, background, dialogs, close }: Pick<SessionSheetProps, 'conversation' | 'config' | 'stream' | 'runningSubAgents' | 'background' | 'dialogs'> & { close: () => void }) {
  const t = useTranslate()
  const locale = useLocale()
  const now = useNow(60_000)
  const { items } = useStatusBar()
  const agentInstalled = useAgentInstalled(conversation.agent, items.some((item) => item.key === 'quota' && item.on))
  const data = useStatusData({ conversation, stream, config, runningSubAgents, background, items, agentInstalled })
  const pieces = items.flatMap((item) => statusPieces(item, data, { compact: true, touch: true, t, locale, now }))
  const open = (to: StatusPlace) => {
    close()
    if (to === 'usage') dialogs.setUsageOpen(true)
    else if (to === 'details') dialogs.setMetaOpen(true)
    // The list, not a sub-agent thread left selected from an earlier visit.
    else if (to === 'agents') showAgentList()
    else {
      setPanelTab(to)
      setPanelOpen(true)
    }
  }
  return <PieceList pieces={pieces.filter((piece) => !piece.end)} onOpen={open} />
}
