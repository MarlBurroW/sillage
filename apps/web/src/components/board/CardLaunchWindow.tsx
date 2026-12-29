import { History, Play } from 'lucide-react'
import { useId, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { newConversationPath, type CardDto } from '@sillage/protocol'
import { cardTreeName, type LaunchPlace } from '../../lib/card-launch'
import { useTranslate } from '../../lib/i18n'
import { returnSends } from '../../lib/viewport'
import { TopicMark } from '../TopicMark'
import { Banner, Button, FieldLabel, PageNotice, Select, TextArea, Tooltip } from '../ui'
import * as Sheet from '../ui/Sheet'
import { useCardDetails } from './use-card-details'
import { CARD_TOPIC, NO_TOPIC, useLaunchForm } from './use-launch-form'

interface LaunchProps {
  projectId: string
  /** One card or several, each in a session of its own. */
  cards: CardDto[]
  onClose: () => void
  onLaunched?: () => void
}

/**
 * Starts sessions on cards without leaving the board, on every screen but a phone's, which has its
 * own panel (CardLaunch). It opens on the instruction: the rest is as the last launch left it, so
 * Enter starts the work at once.
 */
export function CardLaunchWindow({ open, ...props }: LaunchProps & { open: boolean }) {
  return (
    <Sheet.Root open={open && props.cards.length > 0} onOpenChange={(next) => { if (!next) props.onClose() }}>
      {open ? <LaunchWindow {...props} /> : null}
    </Sheet.Root>
  )
}

function LaunchWindow({ projectId, cards, onClose, onLaunched }: LaunchProps) {
  const t = useTranslate()
  const navigate = useNavigate()
  const textarea = useRef<HTMLTextAreaElement>(null)
  const id = useId()
  const form = useLaunchForm({ projectId, cards, textarea, onLaunched: () => { onClose(); onLaunched?.() } })
  const { controls, isRepository, worktrees, single, reused, place, topics, topicChoice, instruction, recent, failures, progress, busy, ready, submit } = form
  const say = (value: string) => { form.setInstruction(value); textarea.current?.focus() }

  return (
    <Sheet.Content width="form" busy={busy}>
      <form className="contents" onSubmit={(event) => { event.preventDefault(); void submit() }}>
        <Sheet.Header busy={busy}
          title={single ? t('board.launch.title', { number: single.number }) : t('board.launch.titleMany', { count: cards.length })}
          detail={single ? single.title : cards.map((card) => `#${card.number}`).join(', ')} />
        <Sheet.Body className="flex flex-col gap-4">
          {single ? <UnsavedText projectId={projectId} card={single} /> : null}
          {controls}
          {isRepository ? (
            <div className="flex flex-col gap-1.5">
              <Select<LaunchPlace> label={t('board.launch.place')} value={place} disabled={busy} onChange={form.setPlace} options={[
                { value: 'worktree', label: t('board.launch.place.worktree') },
                { value: 'root', label: t('board.launch.place.root') },
              ]} />
              <p className="min-w-0 truncate text-xs text-ink-faint">
                {place === 'root' ? t('board.launch.place.rootShort') : single ? (
                  <>{t(reused ? 'board.launch.place.reuse' : 'board.launch.place.create')} <span className="font-mono text-ink-soft">{cardTreeName(single, worktrees)}</span></>
                ) : t('board.launch.place.many')}
              </p>
            </div>
          ) : null}
          {topics.length > 0 ? (
            <Select label={t('board.launch.topic')} value={topicChoice} onChange={form.setTopicChoice} disabled={busy} options={[
              { value: CARD_TOPIC, label: single
                ? t('board.launch.topic.card', { name: topics.find((topic) => topic.id === single.topicId)?.name ?? t('shell.topics.none') })
                : t('board.launch.topic.cards') },
              ...topics.map((topic) => ({ value: topic.id, label: topic.name, icon: <span className="grid size-4 place-items-center"><TopicMark topic={topic} /></span> })),
              { value: NO_TOPIC, label: t('shell.topics.none') },
            ]} />
          ) : null}
          <div>
            <FieldLabel htmlFor={id} optional={t('board.launch.optional')}>{t('board.launch.instruction')}</FieldLabel>
            <TextArea ref={textarea} id={id} data-first="" rows={3} value={instruction} disabled={busy} placeholder={t('board.launch.instruction.example')}
              onChange={(event) => form.setInstruction(event.target.value)}
              // The keys of the composer: Enter launches, Shift Enter adds a line.
              onKeyDown={(event) => { if (returnSends(event)) { event.preventDefault(); void submit() } }} />
            {recent.length > 0 ? (
              <div role="group" aria-label={t('board.launch.recent')} className="board-recent">
                {recent.map((entry) => (
                  <Tooltip key={entry} label={entry}>
                    <button type="button" disabled={busy} onClick={() => say(entry)}><History size={12} aria-hidden /><span className="truncate">{entry}</span></button>
                  </Tooltip>
                ))}
              </div>
            ) : null}
          </div>
          {failures.length > 0 ? (
            <Banner>{failures.map((failure) => <span key={failure.number} className="block">{t('board.launch.failed', { number: failure.number, error: failure.error })}</span>)}</Banner>
          ) : null}
        </Sheet.Body>
        <Sheet.Footer>
          {single ? (
            // The full draft keeps attachments, mentions and what is left on each account.
            <Button type="button" variant="ghost" className="mr-auto" disabled={busy} onClick={() => navigate(newConversationPath(projectId, { card: single.id }))}>{t('board.launch.more')}</Button>
          ) : null}
          <Sheet.Close asChild><Button type="button" variant="ghost" disabled={busy}>{t('common.cancel')}</Button></Sheet.Close>
          <Button type="submit" icon={<Play size={16} />} busy={busy} disabled={!ready}>
            {progress
              ? t('board.launch.progress', { done: Math.min(progress.done + 1, progress.total), total: progress.total })
              : single ? t('board.launch.submit') : t('board.launch.submitMany', { count: cards.length })}
          </Button>
        </Sheet.Footer>
      </form>
    </Sheet.Content>
  )
}

/** A session reads the card as it is saved: what is still being written on it is said before it starts. */
function UnsavedText({ projectId, card }: { projectId: string; card: CardDto }) {
  const t = useTranslate()
  const { dirty, title, save, saving, updateCard } = useCardDetails(card, projectId)
  if (!dirty) return null
  return (
    <PageNotice box action={<Button type="button" size="low" variant="secondary" busy={saving} disabled={!title.trim()} onClick={save}>{t('board.card.save')}</Button>}>
      {updateCard.isError ? updateCard.error.message : t('board.launch.unsaved')}
    </PageNotice>
  )
}
