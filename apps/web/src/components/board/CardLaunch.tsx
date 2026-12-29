import { useRef, type ReactElement } from 'react'
import { useNavigate } from 'react-router-dom'
import { CornerDownLeft, GitBranch, Play } from 'lucide-react'
import { newConversationPath, type CardDto } from '@sillage/protocol'
import { cardTreeName } from '../../lib/card-launch'
import { useTranslate } from '../../lib/i18n'
import { TopicMark } from '../TopicMark'
import { returnSends } from '../../lib/viewport'
import { SettingsSurface } from '../chat/ComposerSettings'
import { SettingsHeading } from '../chat/SettingsPanel'
import { Banner, Button, Segmented, Select, cx } from '../ui'
import * as Sheet from '../ui/Sheet'
import { CARD_TOPIC, NO_TOPIC, useLaunchForm } from './use-launch-form'

/**
 * Starts sessions on cards without leaving the board of a phone: the trigger opens a sheet with the
 * CLI, model, working directory and an optional instruction. Elsewhere it is a window: CardLaunchWindow.
 */
export function CardLaunch({ projectId, cards, trigger, onLaunched, side = 'bottom' }: {
  projectId: string
  cards: CardDto[]
  trigger: ReactElement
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
  const {
    controls, isRepository, worktrees, single, reused, place, setPlace, topics, topicChoice, setTopicChoice,
    instruction, setInstruction, recent, failures, progress, busy, ready, submit,
  } = useLaunchForm({ projectId, cards, textarea, onLaunched })

  return (
    <>
      <SettingsHeading title={title} onClose={onClose} />
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain p-4 pb-[max(1rem,var(--sg-safe-bottom))]">
        {single ? <p className="-mt-1 line-clamp-2 text-sm text-ink-soft">{single.title}</p> : (
          <p className="-mt-1 line-clamp-2 text-xs text-ink-faint">{cards.map((card) => `#${card.number}`).join(' · ')}</p>
        )}

        {controls}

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
          {recent.length > 0 ? (
            <div role="group" aria-label={t('board.launch.recent')} className="flex flex-wrap gap-1">
              {recent.map((entry) => (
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
            disabled={busy || !ready}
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
