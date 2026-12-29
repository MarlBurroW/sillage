import { useEffect, useRef, useState } from 'react'
import type { BoardLinkDto, CardDto } from '@sillage/protocol'
import { useTranslate } from '../../lib/i18n'
import { useSheetDrag } from '../../lib/use-sheet-drag'
import { PanelFocus } from '../PanelFocus'
import { CardScreen } from '../phone/CardScreen'
import { cx } from '../ui'

interface PhoneCardProps {
  card: CardDto
  projectId: string
  /** GitHub-linked board or null, determining available publication actions. */
  link: BoardLinkDto | null
  /** Target state separate from presence: stay mounted during exit. */
  open: boolean
  onClose: () => void
  onSelectCard: (number: number) => void
}

/**
 * A card over the board of a phone: it slides from the right like the tools of a conversation, and a
 * finger takes it back there. Every other screen has it beside the board, in the panel (CardView).
 */
export function PhoneCard({ card, projectId, link, open, onClose, onSelectCard }: PhoneCardProps) {
  const t = useTranslate()
  /**
   * Start the first render offscreen and enter on the next: elements born in position have no
   * transition to play.
   */
  const [entered, setEntered] = useState(false)
  useEffect(() => {
    const frame = requestAnimationFrame(() => setEntered(true))
    return () => cancelAnimationFrame(frame)
  }, [])

  const aside = useRef<HTMLElement>(null)
  useSheetDrag(aside, { toward: 'right', enabled: open, stays: true, onDismiss: onClose })

  return (
    <PanelFocus open={open} modal onClose={onClose} fallbackFocus={`[data-card-open="${card.id}"], [data-back]`}>
      <aside
        ref={aside}
        inert={!open}
        aria-hidden={!open}
        role="dialog"
        aria-modal={open ? true : undefined}
        aria-label={t('board.card.panelLabel', { number: card.number })}
        // Absolute rather than fixed references the shell layer and follows the visual viewport as the
        // keyboard opens.
        className={cx('sg-side absolute inset-0 z-20 flex flex-col bg-canvas shadow-pop', entered && open ? 'translate-x-0' : 'translate-x-full')}
      >
        <CardScreen key={card.id} card={card} projectId={projectId} link={link} back={{ label: t('board.panel.close'), go: onClose }} onRemoved={onClose} onSelectCard={onSelectCard} />
      </aside>
    </PanelFocus>
  )
}
