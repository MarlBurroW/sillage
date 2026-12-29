import { Check, ExternalLink, Link2, Minus, Unlink } from 'lucide-react'
import { CARD_COLUMNS, type BoardLinkDto, type CardColumn, type CardDto, type TopicDto } from '@sillage/protocol'
import { useTranslate } from '../../lib/i18n'
import { TopicMark } from '../TopicMark'
import { ConfirmDialog, MenuItem, MenuSeparator, cx } from '../ui'
import { COLUMN_TONES, columnLabel } from './columns'
import { GitHubMark } from './GitHubMark'
import type { useCardDetails } from './use-card-details'

/** What the menus of a card's page hold, on every screen: its column, its topic, its issue. */
type Details = Pick<ReturnType<typeof useCardDetails>, 'updateCard' | 'publish' | 'detach' | 'issue' | 'detached'>

export function CardColumnItems({ card, updateCard }: { card: CardDto } & Pick<Details, 'updateCard'>) {
  return CARD_COLUMNS.map((column) => (
    <MenuItem key={column} icon={<span aria-hidden><ColumnDot column={column} /></span>} disabled={column === card.column}
      onSelect={() => updateCard.mutate({ id: card.id, column })}>
      {columnLabel(column)}
    </MenuItem>
  ))
}

export function CardTopicItems({ card, topics, updateCard }: { card: CardDto; topics: TopicDto[] } & Pick<Details, 'updateCard'>) {
  const t = useTranslate()
  return (
    <>
      {topics.map((entry) => (
        <MenuItem key={entry.id} icon={<span className="grid size-[14px] place-items-center"><TopicMark topic={entry} /></span>}
          onSelect={() => { if (entry.id !== card.topicId) updateCard.mutate({ id: card.id, topicId: entry.id }) }}>
          <span className="min-w-0 flex-1 truncate">{entry.name}</span>
          {entry.id === card.topicId ? <Check size={13} className="shrink-0 text-accent" /> : null}
        </MenuItem>
      ))}
      {topics.length > 0 ? <MenuSeparator /> : null}
      <MenuItem icon={<Minus size={14} />} onSelect={() => { if (card.topicId) updateCard.mutate({ id: card.id, topicId: null }) }}>
        <span className="min-w-0 flex-1 truncate">{t('shell.topics.none')}</span>
        {card.topicId === null ? <Check size={13} className="shrink-0 text-accent" /> : null}
      </MenuItem>
    </>
  )
}

/** Only for a board linked to GitHub, or a card that has an issue. */
export function CardGitHubItems({ card, link, publish, detach, issue, detached, onPublish }: {
  card: CardDto
  link: BoardLinkDto | null
  onPublish: () => void
} & Omit<Details, 'updateCard'>) {
  const t = useTranslate()
  return (
    <>
      {issue ? (
        <MenuItem icon={<Unlink size={14} />} disabled={detach.isPending} onSelect={() => detach.mutate(card.id)}>
          {t('board.github.detach')}
        </MenuItem>
      ) : null}
      {link && !card.external ? (
        <MenuItem icon={<GitHubMark size={14} />} onSelect={onPublish}>{t('board.github.publish')}</MenuItem>
      ) : null}
      {link && detached ? (
        <MenuItem icon={<Link2 size={14} />} disabled={publish.isPending} onSelect={() => publish.mutate(card.id)}>
          {t('board.github.reattach', { number: detached.number })}
        </MenuItem>
      ) : null}
      {card.external ? (
        <MenuItem icon={<ExternalLink size={14} />} onSelect={() => window.open(card.external!.url, '_blank', 'noreferrer')}>
          {t('board.github.openIssue', { number: card.external.number })}
        </MenuItem>
      ) : null}
    </>
  )
}

/** Publication shows the card to whoever reads the repository: it is asked first. */
export function PublishCardDialog({ card, link, publish, open, onOpenChange }: {
  card: CardDto
  link: BoardLinkDto | null
  open: boolean
  onOpenChange: (open: boolean) => void
} & Pick<Details, 'publish'>) {
  const t = useTranslate()
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('board.github.publish.title', { number: card.number })}
      confirmLabel={t('board.github.publish')}
      busy={publish.isPending}
      onConfirm={() => publish.mutate(card.id, { onSettled: () => onOpenChange(false) })}
    >
      <p>{t('board.github.publish.body', { repo: link?.repo ?? '' })}</p>
    </ConfirmDialog>
  )
}

/** Referenced card state without a heavy filled badge in a list. */
export function ColumnDot({ column, className, silent }: {
  column: CardColumn
  className?: string
  /** The name of the column is written beside it. */
  silent?: boolean
}) {
  const tone = COLUMN_TONES[column]
  return (
    <span
      title={silent ? undefined : columnLabel(column)}
      className={cx(
        'size-1.5 shrink-0 rounded-full',
        tone === 'accent' && 'bg-accent',
        tone === 'caution' && 'bg-caution',
        tone === 'positive' && 'bg-positive',
        tone === 'neutral' && 'bg-line-strong',
        className,
      )}
    />
  )
}
