import { useRef, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { CornerDownLeft, GitBranch, Play } from 'lucide-react'
import { newConversationPath, type AgentConfig, type AgentKind, type CardDto } from '@sillage/protocol'
import { availabilityOf, useAgentAvailability, unavailableReason } from '../../lib/agents'
import { cardTreeName, cardWorktree, startingConfig, useCardLaunch, useLaunchMemory, type LaunchPlace } from '../../lib/card-launch'
import { useTranslate } from '../../lib/i18n'
import { useProjects } from '../../lib/projects'
import { useTopics } from '../../lib/topics'
import { TopicMark } from '../TopicMark'
import { pushToast } from '../../lib/toasts'
import { useUserSettings } from '../../lib/user-settings'
import { uuidv4 } from '../../lib/uuid'
import { returnSends } from '../../lib/viewport'
import { AGENT_LABELS, AgentIcon } from '../AgentIcon'
import { useAgentSettings } from '../chat/agent-settings'
import { ComposerQuickSettings, ComposerSettingsButton, SettingsSurface } from '../chat/ComposerSettings'
import { SettingsHeading } from '../chat/SettingsPanel'
import { Banner, Button, Segmented, Select, cx } from '../ui'
import * as Sheet from '../ui/Sheet'

/** No pins beside the model chip: the full settings button is right next to it. */
const NO_PINS: string[] = []

/**
 * Starts sessions on cards without leaving the board: the trigger opens a small panel with the CLI,
 * model, working directory and an optional instruction, anchored on desktop and a sheet on touch.
 */
export function CardLaunch({ projectId, cards, trigger, onLaunched, side = 'bottom' }: {
  projectId: string
  cards: CardDto[]
  trigger: ReactNode
  /** After every card started; a partial failure keeps the panel open on its errors. */
  onLaunched?: () => void
  side?: 'top' | 'bottom'
}) {
  const t = useTranslate()
  const textarea = useRef<HTMLTextAreaElement>(null)
  const label = cards.length === 1 ? t('board.launch.title', { number: cards[0]!.number }) : t('board.launch.titleMany', { count: cards.length })
  return (
    <SettingsSurface
      label={label}
      trigger={trigger}
      inputRef={textarea}
      disabled={cards.length === 0}
      side={side}
      // Desktop opens on the instruction field, so Enter launches at once; touch keeps the keyboard down.
      initialFocus={(content, touch) => (touch ? null : content.querySelector<HTMLElement>('textarea'))}
    >
      {(close) => (
        <LaunchPanel
          projectId={projectId}
          cards={cards}
          title={label}
          textarea={textarea}
          onClose={() => close()}
          onLaunched={() => {
            close()
            onLaunched?.()
          }}
        />
      )}
    </SettingsSurface>
  )
}

/** The same panel without a button of its own, on a phone: the menu of a held card opens it. */
export function CardLaunchSheet({ projectId, cards, open, onClose }: { projectId: string; cards: CardDto[]; open: boolean; onClose: () => void }) {
  const t = useTranslate()
  const textarea = useRef<HTMLTextAreaElement>(null)
  const card = cards[0]
  const label = card ? t('board.launch.title', { number: card.number }) : ''
  return (
    <Sheet.Root open={open} onOpenChange={(next) => { if (!next) onClose() }}>
      <Sheet.Content dirty={false} aria-describedby={undefined}>
        <Sheet.Title className="sr-only">{label}</Sheet.Title>
        <LaunchPanel projectId={projectId} cards={cards} title={label} textarea={textarea} onClose={onClose} onLaunched={onClose} />
      </Sheet.Content>
    </Sheet.Root>
  )
}

/** Launch panel topic choices besides the project's topics. */
const CARD_TOPIC = '__card__'
const NO_TOPIC = '__none__'

function LaunchPanel({ projectId, cards, title, textarea, onClose, onLaunched }: {
  projectId: string
  cards: CardDto[]
  title: string
  textarea: React.RefObject<HTMLTextAreaElement | null>
  onClose: () => void
  onLaunched: () => void
}) {
  const t = useTranslate()
  const navigate = useNavigate()
  const { data: projects } = useProjects()
  const project = projects?.find((entry) => entry.id === projectId)
  const isRepository = project !== undefined && project.git !== null
  const { data: userSettings } = useUserSettings()
  const { data: availability } = useAgentAvailability()
  const { memory, remember } = useLaunchMemory(projectId)
  const { launch, progress, worktrees } = useCardLaunch(projectId, isRepository)

  // Only installed CLIs are offered: the draft is where missing ones get installed.
  const installed = (availability?.agents ?? []).filter((entry) => entry.installed).map((entry) => entry.agent)
  const remembered = memory.agent && (availability === undefined || installed.includes(memory.agent)) ? memory.agent : null
  const [chosenAgent, setChosenAgent] = useState<AgentKind | null>(null)
  const agent: AgentKind = chosenAgent ?? remembered ?? installed[0] ?? 'claude'
  const selected = availabilityOf(availability?.agents, agent)
  const blocked = unavailableReason(selected)
  const usable = selected?.installed === true

  // Last launch's settings for this CLI, else the same defaults as the draft.
  const [edited, setEdited] = useState<AgentConfig | null>(null)
  const config = edited?.agent === agent ? edited : (memory.configs[agent] ?? startingConfig(project, userSettings, agent))
  const settings = useAgentSettings({ config, onConfigChange: setEdited, probeModels: usable, projectId })
  const settingsProps = {
    groups: settings.groups,
    summary: settings.summary,
    pinned: NO_PINS,
    narrow: false,
    mcp: settings.mcpPanel,
    disabled: progress !== null,
    inputRef: textarea,
  }

  const [place, setPlace] = useState<LaunchPlace>(memory.place)
  const effectivePlace: LaunchPlace = isRepository ? place : 'root'
  const [instruction, setInstruction] = useState('')
  const [failures, setFailures] = useState<{ number: number; error: string }[]>([])
  // Each card's own topic unless chosen here for this launch.
  const { data: topics = [] } = useTopics(projectId)
  const [topicChoice, setTopicChoice] = useState<string>(CARD_TOPIC)

  const single = cards.length === 1 ? cards[0]! : null
  const reused = single ? cardWorktree(single, worktrees) : undefined

  const submit = async () => {
    if (progress || blocked || !usable || cards.length === 0) return
    remember({ config, place: effectivePlace, instruction })
    setFailures([])
    const outcomes = await launch({ cards, config, place: effectivePlace, instruction,
      topic: topicChoice === CARD_TOPIC ? undefined : { id: topicChoice === NO_TOPIC ? null : topicChoice } })
    const started = outcomes.flatMap((outcome) => outcome.conversationId
      ? [{ conversationId: outcome.conversationId, number: outcome.card.number, title: outcome.card.title }]
      : [])
    if (started.length > 0) pushToast({ kind: 'cardLaunch', id: uuidv4(), projectId, sessions: started }, { ttlMs: 8000 })
    const failed = outcomes.flatMap((outcome) => outcome.error ? [{ number: outcome.card.number, error: outcome.error }] : [])
    if (failed.length === 0) onLaunched()
    else setFailures(failed)
  }

  const busy = progress !== null
  return (
    <>
      <SettingsHeading title={title} onClose={onClose} />
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain p-4 pb-[max(1rem,var(--sg-safe-bottom))]">
        {single ? <p className="-mt-1 line-clamp-2 text-sm text-ink-soft">{single.title}</p> : (
          <p className="-mt-1 line-clamp-2 text-xs text-ink-faint">{cards.map((card) => `#${card.number}`).join(' · ')}</p>
        )}

        <div className="flex flex-wrap items-center gap-1.5">
          {installed.length > 1 ? (
            <Segmented
              label={t('board.launch.agent')}
              value={agent}
              onChange={(next) => setChosenAgent(next)}
              options={installed.map((kind) => ({ value: kind, label: AGENT_LABELS[kind], icon: <AgentIcon agent={kind} size={15} /> }))}
            />
          ) : null}
          {/* The composer's own controls: same catalog, same effort slider, same full panel. */}
          <ComposerQuickSettings {...settingsProps} />
          <ComposerSettingsButton {...settingsProps} />
        </div>
        {blocked ? <Banner>{blocked}</Banner> : null}
        {settings.catalogError ? <p className="text-xs text-ink-faint">{t('board.launch.catalogError')}</p> : null}

        {isRepository ? (
          <div className="flex flex-col gap-1.5">
            <Segmented
              label={t('board.launch.place')}
              value={place}
              onChange={setPlace}
              className="self-start"
              options={[
                { value: 'worktree', label: t('board.launch.place.worktree'), text: t('board.launch.place.worktree') },
                { value: 'root', label: t('board.launch.place.root'), text: t('board.launch.place.root') },
              ]}
            />
            <p className="flex min-w-0 items-center gap-1.5 text-xs text-ink-faint">
              {place === 'root' ? t('board.launch.place.rootHint') : single ? (
                <>
                  <GitBranch size={12} className="shrink-0" />
                  <span className="min-w-0 truncate">
                    {t(reused ? 'board.launch.place.reuse' : 'board.launch.place.create')}{' '}
                    <span className="font-mono text-ink-soft">{cardTreeName(single, worktrees)}</span>
                  </span>
                </>
              ) : t('board.launch.place.many')}
            </p>
          </div>
        ) : null}

        {topics.length > 0 ? (
          <Select label={t('board.launch.topic')} value={topicChoice} onChange={setTopicChoice} disabled={busy} options={[
            { value: CARD_TOPIC, label: single
              ? t('board.launch.topic.card', { name: topics.find((topic) => topic.id === single.topicId)?.name ?? t('shell.topics.none') })
              : t('board.launch.topic.cards') },
            ...topics.map((topic) => ({ value: topic.id, label: topic.name, icon: <span className="grid size-[15px] place-items-center"><TopicMark topic={topic} /></span> })),
            { value: NO_TOPIC, label: t('shell.topics.none') },
          ]} />
        ) : null}

        <div className="flex flex-col gap-1.5">
          <textarea
            ref={textarea}
            value={instruction}
            rows={2}
            aria-label={t('board.launch.instruction')}
            placeholder={t('board.launch.instruction.placeholder')}
            disabled={busy}
            onChange={(event) => setInstruction(event.target.value)}
            onKeyDown={(event) => {
              // Same keys as the composer: Enter launches, Shift+Enter adds a line, and so does Return
              // on a touch keyboard, where the button launches.
              if (returnSends(event)) {
                event.preventDefault()
                void submit()
              }
            }}
            className={cx(
              'min-h-16 w-full resize-y rounded-lg border border-line bg-sunken px-3 py-2 text-sm text-ink outline-none',
              'placeholder:text-ink-faint focus-visible:border-accent',
            )}
          />
          {memory.instructions.length > 0 ? (
            <div role="group" aria-label={t('board.launch.recent')} className="flex flex-wrap gap-1">
              {memory.instructions.map((entry) => (
                <button
                  key={entry}
                  type="button"
                  title={entry}
                  onClick={() => {
                    setInstruction(entry)
                    textarea.current?.focus()
                  }}
                  className={cx(
                    'max-w-full truncate rounded-md border border-line px-2 py-1 text-xs text-ink-soft pointer-coarse:min-h-11',
                    'hover:border-line-strong hover:text-ink focus-visible:outline-2 focus-visible:outline-accent',
                    instruction === entry && 'border-accent text-accent',
                  )}
                >
                  {entry}
                </button>
              ))}
            </div>
          ) : null}
        </div>

        {failures.length > 0 ? (
          <Banner>
            {failures.map((failure) => (
              <span key={failure.number} className="block">{t('board.launch.failed', { number: failure.number, error: failure.error })}</span>
            ))}
          </Banner>
        ) : null}

        <div className="flex flex-wrap items-center gap-2">
          {single ? (
            // The full draft remains for attachments, mentions and account usage gauges.
            <Button size="sm" variant="ghost" onClick={() => navigate(newConversationPath(projectId, { card: single.id }))}>
              {t('board.launch.more')}
            </Button>
          ) : null}
          <div className="flex-1" />
          <Button
            size="sm"
            icon={busy ? undefined : <Play size={14} />}
            disabled={busy || blocked !== null || !usable}
            onClick={() => void submit()}
          >
            {progress
              ? t('board.launch.progress', { done: Math.min(progress.done + 1, progress.total), total: progress.total })
              : cards.length === 1 ? t('board.launch.submit') : t('board.launch.submitMany', { count: cards.length })}
            {busy ? null : <CornerDownLeft size={12} aria-hidden className="opacity-60" />}
          </Button>
        </div>
      </div>
    </>
  )
}
