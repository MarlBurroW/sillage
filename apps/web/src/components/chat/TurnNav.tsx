import { TooltipButton } from '../ui/Tooltip'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { useTranslate } from '../../lib/i18n'
import { cx } from '../ui'

const ARROW = 'flex size-9 items-center justify-center text-ink-faint transition-colors enabled:hover:bg-surface-high enabled:hover:text-ink disabled:opacity-40 pointer-coarse:size-11'

/**
 * Turn navigation. Desktop rails require space and targeting two-pixel markers, unusable on touch.
 * Arrows cover the same need and support desktop keyboards. Callers place them beside the messages,
 * never over them.
 */
export function TurnNav({ count, earlier, atStart, onStep }: {
  count: number
  /** Turns precede those counted. */
  earlier: boolean
  /** Nothing comes before what is in view. */
  atStart: boolean
  onStep: (direction: -1 | 1) => void
}) {
  const t = useTranslate()
  // A lone turn needs no navigation.
  if (count < 2 && !earlier) return null

  return (
    <div
      className={cx(
        'surface flex flex-col overflow-hidden rounded-full border border-line shadow-float',
      )}
    >
      <TooltipButton
        type="button"
        onClick={() => onStep(-1)}
        disabled={atStart}
        aria-label={t('turn.nav.previous')}
        title={t('turn.nav.previous')}
        className={ARROW}
      >
        <ChevronUp size={16} />
      </TooltipButton>
      <span aria-hidden className="h-px bg-line" />
      <TooltipButton
        type="button"
        onClick={() => onStep(1)}
        aria-label={t('turn.nav.next')}
        title={t('turn.nav.next')}
        className={ARROW}
      >
        <ChevronDown size={16} />
      </TooltipButton>
    </div>
  )
}
