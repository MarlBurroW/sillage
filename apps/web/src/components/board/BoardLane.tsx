import { useDroppable } from '@dnd-kit/core'
import { PanelLeftClose, Plus, X } from 'lucide-react'
import { Fragment, memo, useCallback, useLayoutEffect, useRef, useState, type MouseEvent } from 'react'
import type { BoardLinkDto, CardColumn, CardDto } from '@sillage/protocol'
import { useCreateCard } from '../../lib/cards'
import { giveFocus } from '../../lib/focus-ring'
import { useTranslate } from '../../lib/i18n'
import { useKeptText } from '../../lib/kept-text'
import { useScrollMemory } from '../../lib/scroll-memory'
import { keyboardIsOpen } from '../../lib/viewport'
import { Button, Count, IconButton, RowCause, Tooltip, cx } from '../ui'
import type { CardActs } from './CardActions'
import { CardTile } from './CardTile'
import { COLUMN_DOTS, columnLabel } from './columns'
import { GitHubMark } from './GitHubMark'

export interface LaneActs extends CardActs {
  /** A click on a card, whose modifiers may pick it instead. */
  press: (card: CardDto, event: MouseEvent) => void
  fold: (column: CardColumn, folded: boolean) => void
  /** A card written in place exists: the board makes sure it shows. */
  created: (card: CardDto) => void
}

interface BoardLaneProps {
  column: CardColumn
  cards: CardDto[]
  folded: boolean
  /** None of its cards may show because of a search: an empty lane then offers nothing. */
  filtering: boolean
  projectId: string
  link: BoardLinkDto | null
  /** The topic the board shows, if one: new cards join it and tiles stop repeating it. */
  topicId: string | null
  showArrival: boolean
  /** The card whose page stands beside the board. */
  openId: string | null
  picking: boolean
  picked: ReadonlySet<string>
  /** Whose picture follows the pointer, and where it would go: null in every lane but one. */
  takenId: string | null
  mark: { before: string | null } | null
  liftedId: string | null
  acts: LaneActs
  describedBy: string
}

/**
 * A column of the board. Folded, it keeps its colour, its name and its figure, and still takes a card:
 * each lane by itself, where « Closed » hid two at once.
 */
export const BoardLane = memo(function BoardLane({ column, cards, folded, filtering, projectId, link, topicId, showArrival, openId, picking, picked, takenId, mark, liftedId, acts, describedBy }: BoardLaneProps) {
  const t = useTranslate()
  const { setNodeRef } = useDroppable({ id: column })
  const [writing, setWriting] = useState(false)
  const lane = useRef<HTMLElement | null>(null)
  const list = useRef<HTMLDivElement>(null)
  const name = columnLabel(column)
  useScrollMemory(list, folded ? undefined : `board:${projectId}:${column}`, 'always')
  const attach = useCallback((node: HTMLElement | null) => { lane.current = node; setNodeRef(node) }, [setNodeRef])

  // Folded or unfolded with the key that has just left, the focus goes on to the one that undoes it.
  const turned = useRef(false)
  const turn = (next: boolean) => { turned.current = true; acts.fold(column, next) }
  useLayoutEffect(() => {
    if (!turned.current) return
    turned.current = false
    giveFocus(folded ? lane.current : lane.current?.querySelector<HTMLElement>('[data-lane-fold]'))
  }, [folded])

  const dot = <span aria-hidden="true" className={cx('board-dot', COLUMN_DOTS[column])} />
  if (folded) {
    return (
      <Tooltip label={t('board.lane.unfold')} side="right">
        <button ref={attach} type="button" data-lane={column} data-lane-key="" data-lit={mark ? '' : undefined} aria-expanded={false}
          aria-label={t('board.lane.unfoldNamed', { column: name, count: cards.length })} onClick={() => turn(false)} className="board-lane board-lane-folded">
          {dot}
          <Count>{cards.length}</Count>
          <span className="board-lane-name">{name}</span>
        </button>
      </Tooltip>
    )
  }

  const line = <div aria-hidden="true" className="board-mark" />
  return (
    <section ref={attach} data-lane={column} data-lit={mark ? '' : undefined} aria-label={name} className="board-lane">
      <header>
        {dot}
        <h2>{name}</h2>
        <Count>{cards.length}</Count>
        <span className="board-lane-keys">
          <IconButton size="sm" data-lane-key="" data-lane-fold="" aria-expanded label={t('board.lane.fold')} onClick={() => turn(true)}><PanelLeftClose size={16} /></IconButton>
          <IconButton size="sm" data-lane-key="" label={t('board.card.new')} onClick={() => setWriting(true)}><Plus size={16} /></IconButton>
        </span>
      </header>
      <div ref={list} className="board-cards">
        {writing ? <QuickCard column={column} projectId={projectId} link={link} topicId={topicId} onCreated={acts.created} onClose={() => {
          setWriting(false)
          giveFocus(lane.current?.querySelector<HTMLElement>('[data-lane-key]:not([data-lane-fold])'))
        }} /> : null}
        {cards.map((card) => (
          <Fragment key={card.id}>
            {mark && mark.before === card.id ? line : null}
            <CardTile card={card} open={card.id === openId} picking={picking} picked={picked.has(card.id)} taken={card.id === takenId} lifted={card.id === liftedId}
              showArrival={showArrival} showTopic={topicId === null} acts={acts} onOpen={acts.press} describedBy={describedBy} />
          </Fragment>
        ))}
        {mark && mark.before === null && !showArrival ? line : null}
        {cards.length === 0 && !writing && !filtering ? (
          <button type="button" data-lane-key="" className="board-empty" onClick={() => setWriting(true)}><Plus size={18} />{t('board.card.new')}</button>
        ) : null}
      </div>
    </section>
  )
})

/** One title and Enter: the field stays for the next one. Escape leaves it, and it keeps what was not added. */
function QuickCard({ column, projectId, link, topicId, onCreated, onClose }: Pick<BoardLaneProps, 'column' | 'projectId' | 'link' | 'topicId'> & { onCreated: (card: CardDto) => void; onClose: () => void }) {
  const t = useTranslate()
  const create = useCreateCard(projectId)
  const [title, setTitle] = useKeptText(`card:${projectId}:${column}`)
  const field = useRef<HTMLTextAreaElement>(null)
  const submit = () => {
    const value = title.trim()
    if (!value || create.isPending) return
    create.mutate({ title: value, column, topicId }, {
      onSuccess: (card) => { setTitle((now) => (now.trim() === value ? '' : now)); onCreated(card); field.current?.focus() },
    })
  }
  return (
    <form className="board-quick" data-quick-card="" onSubmit={(event) => { event.preventDefault(); submit() }}>
      <textarea
        ref={field}
        value={title}
        autoFocus
        rows={2}
        maxLength={200}
        aria-label={t('board.card.title')}
        placeholder={t('board.card.new.placeholder')}
        onChange={(event) => setTitle(event.target.value)}
        enterKeyHint="done"
        onKeyDown={(event) => {
          // A title is one line: Return adds the card on touch too, where iOS reports Shift
          // whenever its keyboard is about to write a capital.
          if (event.key === 'Enter' && !event.nativeEvent.isComposing && (!event.shiftKey || keyboardIsOpen())) {
            event.preventDefault()
            submit()
          }
          if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose() }
        }}
      />
      {/* Quick add follows board settings: creating a public issue must be clear before pressing Enter, not afterwards. */}
      {link?.newCards === 'github' ? <p className="board-quick-hint"><GitHubMark size={12} className="shrink-0" /><span className="truncate">{t('board.github.quickAddHint', { repo: link.repo })}</span></p> : null}
      {create.isError ? <RowCause tone="critical" live>{create.error.message}</RowCause> : null}
      <div className="board-quick-foot">
        <Button type="submit" size="low" variant="secondary" disabled={!title.trim()} busy={create.isPending}>{t('board.card.add')}</Button>
        <IconButton size="sm" label={t('board.card.cancel')} onClick={onClose}><X size={16} /></IconButton>
      </div>
    </form>
  )
}
