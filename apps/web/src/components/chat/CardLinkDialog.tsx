import { Search, SquareKanban, Unlink } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { CARD_CLOSED_COLUMNS, CARD_COLUMNS, type CardDto, type ConversationDto } from '@sillage/protocol'
import { useCards } from '../../lib/cards'
import { useSetConversationCard } from '../../lib/conversations'
import { useTranslate } from '../../lib/i18n'
import { fieldAttributes } from '../../lib/field-kind'
import { usePhoneLayout } from '../../lib/viewport'
import { hasWords, typedWords } from '../../lib/typed-words'
import { Badge, Banner, Button, useFinePointer } from '../ui'
import * as Sheet from '../ui/Sheet'
import { TagChip } from '../board/CardTags'
import { COLUMN_TONES, columnLabel } from '../board/columns'
import { KeyPanel } from '../../routes/conversation/KeyPanel'

/**
 * Choosing the card a conversation handles, for sessions not started from the board. Open cards
 * come first in board order; closed ones stay reachable by search, since a session may well be
 * finishing work someone already marked done.
 */
export function CardLinkDialog({ conversation, open, onClose, onLinked }: {
  conversation: ConversationDto & { projectId: string }
  open: boolean
  onClose: () => void
  /** After attaching, so the caller can show the card. */
  onLinked: () => void
}) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const { data: cards, isPending } = useCards(open ? conversation.projectId : undefined)
  const setCard = useSetConversationCard()
  const [query, setQuery] = useState('')
  const fine = useFinePointer()
  const search = typedWords(query.trim().replace(/^#/, ''))
  const rank = (card: CardDto) => CARD_COLUMNS.indexOf(card.column)
  const shown = (cards ?? [])
    .filter((card) => (search.length > 0
      ? hasWords(search, String(card.number), card.title, ...card.tags.map((tag) => tag.name))
      : !CARD_CLOSED_COLUMNS.includes(card.column)))
    .sort((a, b) => rank(a) - rank(b) || a.position - b.position)

  const attach = (cardId: string | null) => setCard.mutate({ id: conversation.id, cardId }, {
    onSuccess: () => {
      setQuery('')
      if (cardId) onLinked()
      onClose()
    },
  })

  if (!phone) return !open ? null : (
    <KeyPanel tool="card" title={t('conversation.card.link.title')} hint={t('conversation.card.link.hint')} search={t('conversation.card.link.search')}
      query={query} onQuery={setQuery} current={conversation.card?.id} onPick={attach} onClose={() => { setQuery(''); onClose() }}
      empty={isPending ? null : t(search.length > 0 ? 'card.picker.empty' : 'conversation.card.link.noneOpen')}
      head={<>
        {setCard.isError ? <div className="mx-2 mb-2"><Banner>{setCard.error.message}</Banner></div> : null}
        {conversation.card ? (
          <div className="set-linked">
            <span className="min-w-0 flex-1 truncate">{t('conversation.card.link.current', { number: conversation.card.number, title: conversation.card.title })}</span>
            <Button size="low" variant="ghost" icon={<Unlink size={14} />} disabled={setCard.isPending} onClick={() => attach(null)}>{t('conversation.card.detach')}</Button>
          </div>
        ) : null}
      </>}
      foot={<Link to={`/p/${conversation.projectId}/board`} onClick={onClose} className="set-opt"><SquareKanban size={16} aria-hidden="true" className="set-icon" />{t('conversation.card.link.board')}</Link>}
      lines={shown.map((card) => ({
        value: card.id, words: card.title, off: setCard.isPending || card.id === conversation.card?.id, name: card.title,
        icon: <span className="turn-number">#{card.number}</span>,
        detail: card.tags.length > 0 ? card.tags.map((tag) => tag.name).join(', ') : undefined,
        aside: <Badge tone={COLUMN_TONES[card.column]}>{columnLabel(card.column)}</Badge>,
      }))} />
  )

  return (
    <Sheet.Root open={open} onOpenChange={(next) => { if (!next) onClose() }}>
      <Sheet.Content size="tall" width="35rem" busy={setCard.isPending} dirty={false}>
        <Sheet.Header title={t('conversation.card.link.title')} hint={t('conversation.card.link.hint')} />
        {conversation.card ? (
          <div className="flex flex-wrap items-center gap-2 border-b border-line bg-sunken/50 px-5 py-3 text-sm">
            <SquareKanban size={15} className="shrink-0 text-ink-faint" />
            <span className="min-w-0 flex-1 truncate">
              {t('conversation.card.link.current', { number: conversation.card.number, title: conversation.card.title })}
            </span>
            <Button size="sm" variant="ghost" icon={<Unlink size={14} />} disabled={setCard.isPending} onClick={() => attach(null)}>
              {t('conversation.card.detach')}
            </Button>
          </div>
        ) : null}
        <label className="flex shrink-0 items-center gap-2 border-b border-line px-5">
          <Search size={15} className="shrink-0 text-ink-faint" />
          <input
            {...fieldAttributes('search')}
            autoFocus={fine}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            aria-label={t('conversation.card.link.search')}
            placeholder={t('conversation.card.link.search')}
            className="min-h-12 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-ink-faint"
          />
        </label>
        <ul className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2" aria-label={t('conversation.card.link.results')}>
          {shown.map((card) => (
            <li key={card.id}>
              <button
                type="button"
                disabled={setCard.isPending || card.id === conversation.card?.id}
                onClick={() => attach(card.id)}
                className="flex min-h-11 w-full items-start gap-2 rounded-md px-2 py-2 text-left hover:bg-surface-high disabled:opacity-45"
              >
                <span className="shrink-0 pt-0.5 text-xs text-ink-faint">#{card.number}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm">{card.title}</span>
                  {card.tags.length > 0 ? (
                    <span className="mt-1 flex flex-wrap gap-1">{card.tags.map((tag) => <TagChip key={tag.id} tag={tag} />)}</span>
                  ) : null}
                </span>
                <Badge tone={COLUMN_TONES[card.column]}>{columnLabel(card.column)}</Badge>
              </button>
            </li>
          ))}
          {!isPending && shown.length === 0 ? (
            <li className="px-2 py-4 text-sm text-ink-faint">{t(search.length > 0 ? 'card.picker.empty' : 'conversation.card.link.noneOpen')}</li>
          ) : null}
        </ul>
        {setCard.isError ? <div className="px-5 pb-3"><Banner>{setCard.error.message}</Banner></div> : null}
        <Sheet.Footer>
          <Link to={`/p/${conversation.projectId}/board`} className="shrink-0 text-xs text-accent hover:underline">{t('conversation.card.link.board')}</Link>
        </Sheet.Footer>
      </Sheet.Content>
    </Sheet.Root>
  )
}
