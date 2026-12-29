import { TooltipButton } from '../ui/Tooltip'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { useTranslate } from '../../lib/i18n'
import { usePhoneLayout } from '../../lib/viewport'
import { cx, IconButton } from '../ui'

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
  const phone = usePhoneLayout()
  // A lone turn needs no navigation.
  if (count < 2 && !earlier) return null

  if (!phone) {
    return (
      <span role="group" aria-label={t('minimap.nav.label')} className="thread-turns">
        <IconButton size="sm" label={t('turn.nav.previous')} disabled={atStart} onClick={() => onStep(-1)}><ChevronUp size={16} /></IconButton>
        <IconButton size="sm" label={t('turn.nav.next')} onClick={() => onStep(1)}><ChevronDown size={16} /></IconButton>
      </span>
    )
  }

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
