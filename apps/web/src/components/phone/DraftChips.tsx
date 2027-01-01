import { BookOpen, History, PlugZap } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import {
  CARD_CLOSED_COLUMNS, CARD_COLUMNS, cardBranchName, cliSettingsPath, configAccount,
  type AgentAvailabilityDto, type AgentConfig, type AgentKind, type AgentSkillDto, type CardDto, type ClaudeSessionsDto, type ProjectDto, type SlashCommandDto, type TopicDto,
} from '@sillage/protocol'
import { isExtraAccountAgent, useAgentAccounts } from '../../lib/agent-accounts'
import { agentLabel, agentMeta } from '../../lib/agent-identities'
import { availabilityOf, checkWarning, unavailableReason, versionMismatch } from '../../lib/agents'
import { formatDateTime, relativeDate } from '../../lib/dates'
import { useFeatures } from '../../lib/features'
import { useTranslate } from '../../lib/i18n'
import { useWorktrees } from '../../lib/worktrees'
import { AgentIcon } from '../AgentIcon'
import { columnLabel } from '../board/columns'
import { AccountChoice } from '../chat/AccountChoice'
import { SaveAgentDefault } from '../chat/AgentDefaultControls'
import { useAgentSettings } from '../chat/agent-settings'
import { mcpCount } from '../chat/McpControl'
import { SkillsInventory } from '../chat/SkillsControl'
import { Banner, ListGroup, ListRow, PickerDialog } from '../ui'
import * as Sheet from '../ui/Sheet'
import { DraftBar, useDraftSheets } from './DraftBar'
import { ChoiceRows } from './ChoiceRows'
import { TopicSelect } from './TopicSelect'
import { WorktreeSelect } from './WorktreeSelect'

/** Nothing has started: no skill is loaded yet. */
const NO_SKILLS: AgentSkillDto[] = []

interface DraftChipsProps {
  project: ProjectDto | undefined
  /** `less` leaves the agent and the way to the rest, for someone who has not done this often. */
  folding?: { less: boolean; toggle: () => void }

  agent: AgentKind
  agents: AgentKind[]
  onAgent: (agent: AgentKind) => void
  availability: AgentAvailabilityDto[] | undefined
  /** Most recent activity of each agent here. */
  lastUsed: Partial<Record<AgentKind, number>>
  /** Offers to install what is missing, and the way back to those one no longer wants to see. */
  installs?: ReactNode
  commands: SlashCommandDto[]
  /** They could not be read, which is not having none. */
  commandsUnread: boolean
  sessions: CliSessions

  config: AgentConfig
  onConfig: (config: AgentConfig) => void
  /** The CLI is known to answer: its models and its quota can be read. */
  usable: boolean

  worktreeId: string | null
  onWorktree: (id: string | null) => void
  cards: CardDto[] | undefined
  card: CardDto | undefined
  onCard: (id: string | null) => void
  topics: TopicDto[]
  topicId: string | null
  onTopic: (id: string | null) => void
}

/** Sessions begun with the CLI in this folder, which can be taken up instead of starting one. */
interface CliSessions {
  list: ClaudeSessionsDto['sessions']
  error: string | null
  opening: boolean
  open: (id: string) => void
}

/**
 * What a new conversation starts with, on one line above the message field of a phone: each thing is
 * said by its chip, and changed in the sheet the chip opens. A choice applies at once and closes.
 */
export function DraftChips(props: DraftChipsProps) {
  const { project, folding, agent, availability, config, usable, worktreeId, onWorktree, cards, card, onCard, topics, topicId, onTopic } = props
  const features = useFeatures()
  const sheets = useDraftSheets()
  const { close, pick, sheet } = sheets
  const projectId = project?.id
  const entry = availabilityOf(availability, agent)
  const chosen = configAccount(config)
  const { summaries } = useAgentAccounts(chosen && isExtraAccountAgent(agent) ? agent : null)
  const account = chosen ? summaries?.find((one) => one.id === chosen)?.label : undefined

  const { groups, summary, mcp, mcpPanel } = useAgentSettings({ config, onConfigChange: props.onConfig, probeModels: usable, projectId: projectId ?? null })
  const inTrees = projectId !== undefined && features('worktrees') && project?.git != null
  const { data: worktrees } = useWorktrees(inTrees ? projectId : undefined)
  const tree = worktreeId ? worktrees?.find((one) => one.id === worktreeId) : undefined
  const topic = topicId ? topics.find((one) => one.id === topicId) : undefined

  const { label, short } = agentMeta(agent)

  return (
    <>
      <DraftBar sheets={sheets} settings={{ groups, summary, mcpPanel: features('mcp') ? mcpPanel : null }} usable={usable}
        label={label} short={short} account={account} icon={<AgentIcon agent={agent} size={15} />} folding={folding}
        warning={entry?.installed === false || versionMismatch(entry) !== null || checkWarning(entry) !== null}
        tree={tree} topic={topic} hasCards={!!cards?.length} card={card}
        defaults={<SaveAgentDefault config={config} projectId={projectId ?? null} />}
        agentPicker={<AgentSheet {...props} onAgent={pick(props.onAgent)} close={close}
          mcp={mcp && features('mcp') ? { count: mcpCount(mcp.props), panel: mcpPanel } : null} />}
        treePicker={inTrees && projectId ? <WorktreeSelect projectId={projectId} value={worktreeId} onChange={pick(onWorktree)}
          isRepository={inTrees} suggestedName={card ? cardBranchName(card.number, card.title) : undefined} /> : null}
        topicPicker={projectId ? <TopicSelect projectId={projectId} topics={topics} value={topicId} onChange={pick(onTopic)} /> : null} />
      {projectId ? <CardPicker {...sheet('card')} cards={cards} card={card} onCard={onCard} /> : null}
    </>
  )
}

/**
 * The CLI and its account, what it will have at hand, and the sessions begun without Sillage, which
 * have a page of their own.
 */
function AgentSheet({ project, agent, agents, onAgent, availability, lastUsed, installs, commands, commandsUnread, sessions, config, onConfig, usable, mcp, close }: DraftChipsProps & {
  mcp: { count: number; panel: ReactNode } | null
  close: () => void
}) {
  const t = useTranslate()
  const features = useFeatures()
  const [past, setPast] = useState(false)
  const [over, setOver] = useState<'mcp' | 'skills' | null>(null)
  const back = (open: boolean) => { if (!open) setOver(null) }
  const entry = availabilityOf(availability, agent)
  const outdated = versionMismatch(entry)
  const label = agentLabel(agent)

  if (past) {
    return (
      <>
        <Sheet.Header title={t('draft.cliSessions.pick', { label })} hint={t('draft.cliSessions.description')} onBack={() => setPast(false)} />
        <Sheet.Body className="flex flex-col gap-3 px-4 pt-1">
          {sessions.error ? <Banner>{sessions.error}</Banner> : null}
          <ListGroup>
            {sessions.list.map((session) => (
              <ListRow key={session.sessionId} title={session.title} disabled={sessions.opening} onClick={() => sessions.open(session.sessionId)}
                detail={[session.gitBranch, session.firstPrompt === session.title ? null : session.firstPrompt].filter(Boolean).join(' · ') || undefined}
                // An added agent may not tell the date.
                value={session.lastModified > 0 ? formatDateTime(session.lastModified, { day: 'numeric', month: 'short' }) : undefined} />
            ))}
          </ListGroup>
        </Sheet.Body>
      </>
    )
  }

  return (
    <>
      <Sheet.Header title={t('draft.cli.legend')} />
      <Sheet.Body className="flex flex-col gap-4 px-4 pt-1">
        <ChoiceRows label={t('draft.cli.legend')} value={agent} onPick={onAgent} choices={agents.map((option) => {
          const own = availabilityOf(availability, option)
          const missing = unavailableReason(own)
          const last = lastUsed[option]
          return {
            value: option,
            // The dot of its tile on a large screen: a version Sillage does not know, or a check that failed, told once chosen.
            title: <>{agentLabel(option)}{missing === null && (versionMismatch(own) ?? checkWarning(own)) ? <span aria-hidden className="ml-2 inline-block size-1.5 rounded-full bg-caution align-middle" /> : null}</>,
            icon: <AgentIcon agent={option} size={20} />,
            blocked: missing !== null,
            detail: missing ?? [own?.version ? `v${own.version}` : null, last ? t('draft.agent.lastUsed', { age: relativeDate(last) }) : null].filter(Boolean).join(' · '),
          }
        })} />
        {outdated ? (
          <p className="text-xs sg-notice sg-notice-caution sg-notice-message">{outdated}{' '}
            <Link className="underline" to={cliSettingsPath(agent)}>{t('cliUpdates.manage')}</Link>
          </p>
        ) : null}
        {installs}
        <AccountChoice config={config} onChange={onConfig} enabled={usable} />
        {mcp || features('skills') || sessions.list.length > 0 ? (
          <ListGroup>
            {mcp ? <ListRow icon={<PlugZap />} title={t('session.mcp')} value={mcp.count || undefined} chevron onClick={() => setOver('mcp')} /> : null}
            {features('skills') ? <ListRow icon={<BookOpen />} title={t('composer.skills.title')} chevron onClick={() => setOver('skills')} /> : null}
            {sessions.list.length > 0 ? <ListRow data-draft-past icon={<History />} title={t('draft.cliSessions.pick', { label })} value={sessions.list.length} chevron onClick={() => setPast(true)} /> : null}
          </ListGroup>
        ) : null}
        {commandsUnread ? <p className="text-xs text-ink-faint">{t('draft.commands.unavailable')}</p> : null}
        {sessions.error && sessions.list.length === 0 ? <Banner>{sessions.error}</Banner> : null}
      </Sheet.Body>

      <Sheet.Root open={over === 'mcp'} onOpenChange={back}>
        <Sheet.Content dirty={false} aria-describedby={undefined}>
          <Sheet.Header title={t('session.mcp')} />
          <Sheet.Body className="px-3 py-2">{mcp?.panel}</Sheet.Body>
        </Sheet.Content>
      </Sheet.Root>
      <Sheet.Root open={over === 'skills'} onOpenChange={back}>
        <Sheet.Content dirty={false} size="tall" aria-describedby={undefined}>
          <Sheet.Title className="sr-only">{t('composer.skills.title')}</Sheet.Title>
          <SkillsInventory projectId={project?.id} config={config} skills={NO_SKILLS} commands={commands} onClose={() => { setOver(null); close() }} />
        </Sheet.Content>
      </Sheet.Root>
    </>
  )
}

/** Every card of the board: open ones first, as its columns stand. */
function CardPicker({ cards, card, onCard, ...sheet }: Pick<DraftChipsProps, 'cards' | 'card' | 'onCard'> & { open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useTranslate()
  const groups = useMemo(() => {
    const open = CARD_COLUMNS.filter((column) => !CARD_CLOSED_COLUMNS.includes(column))
    return [
      { choices: [{ value: '', label: t('draft.card.none') }] },
      ...[...open, ...CARD_CLOSED_COLUMNS].map((column) => ({
        title: columnLabel(column),
        choices: (cards ?? []).filter((one) => one.column === column).sort((a, b) => a.position - b.position)
          .map((one) => ({ value: one.id, label: one.title, aside: `#${one.number}`, keywords: one.tags.map((tag) => tag.name).join(' ') })),
      })),
    ]
  }, [cards, t])
  return (
    <PickerDialog {...sheet} title={t('conversation.card.link.title')} search={t('conversation.card.link.search')} groups={groups}
      value={card?.id ?? ''} onPick={(id) => onCard(id || null)} />
  )
}
