import { SquareKanban } from 'lucide-react'
import { useEffect, useRef } from 'react'
import type { CardLinkDto } from '@sillage/protocol'
import { columnLabel } from '../board/columns'
import { cx } from '../ui'
import { useTranslate } from '../../lib/i18n'
import { usePhoneLayout } from '../../lib/viewport'
import { SuggestionList } from './SuggestionList'

/** Card suggestions after #, above input like files because phone keyboards cover the bottom. */
export function CardPicker({
  cards,
  active,
  loading,
  onPick,
  onHover,
}: {
  cards: CardLinkDto[]
  active: number
  loading: boolean
  onPick: (card: CardLinkDto) => void
  onHover: (index: number) => void
}) {
  const t = useTranslate()
  const list = useRef<HTMLUListElement>(null)

  useEffect(() => {
    list.current?.children[active]?.scrollIntoView({ block: 'nearest' })
  }, [active])

  if (!usePhoneLayout()) {
    return <SuggestionList label={t('card.picker.aria')} empty={loading ? null : t('card.picker.empty')} active={active} onHover={onHover} onPick={(index) => onPick(cards[index]!)}
      items={cards.map((card) => ({ key: card.id, icon: <SquareKanban size={15} className="roomy:size-4" />, mark: `#${card.number}`, name: card.title, detail: columnLabel(card.column) }))} />
  }

  if (!loading && cards.length === 0) {
    return (
      <div className="surface mb-1.5 rounded-lg border border-line p-2.5 text-xs text-ink-faint shadow-float">
        {t('card.picker.empty')}
      </div>
    )
  }

  return (
    <ul
      ref={list}
      role="listbox"
      aria-label={t('card.picker.aria')}
      className="surface mb-1.5 max-h-[min(14rem,calc(var(--sg-app-height,100dvh)-14rem))] overflow-y-auto overscroll-contain rounded-lg border border-line p-1 shadow-float"
    >
      {cards.map((card, index) => (
        <li key={card.id}>
          <button
            type="button"
            role="option"
            aria-selected={index === active}
            // Use mousedown: click blurs input and closes the list before selection.
            onMouseDown={(event) => {
              event.preventDefault()
              onPick(card)
            }}
            onMouseEnter={() => onHover(index)}
            className={cx(
              'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm',
              index === active ? 'bg-accent-wash text-ink' : 'text-ink-soft',
            )}
          >
            <SquareKanban size={13} className="shrink-0 text-ink-faint" />
            <span className="shrink-0 text-ink-faint">#{card.number}</span>
            <span className="min-w-0 flex-1 truncate">{card.title}</span>
            <span className="shrink-0 text-[0.6875rem] text-ink-faint">
              {columnLabel(card.column)}
            </span>
          </button>
        </li>
      ))}
    </ul>
  )
}
