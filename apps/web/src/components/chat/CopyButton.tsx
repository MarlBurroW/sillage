import { TooltipButton } from '../ui/Tooltip'
import { Check, Copy } from 'lucide-react'
import { useCopy } from '../../lib/clipboard'
import { cx } from '../ui'
import { useTranslate } from '../../lib/i18n'

/**
 * Text-block copy button shown on desktop hover and always on touch, where hover-only controls are
 * unreachable.
 */
export function CopyButton({ text, label, bare = false, meta = false }: {
  text: string
  label?: string
  /** On a phone, the drawing alone: it is always in sight, and its name shows when held. */
  bare?: boolean
  /** Among the actions under a message, on a larger screen. */
  meta?: boolean
}) {
  const t = useTranslate()
  // Resolve here rather than parameter defaults, which cannot call hooks; constants would freeze
  // the initial language.
  const title = label ?? t('copy.message.aria')
  const { state, copy } = useCopy()

  return (
    <TooltipButton
      type="button"
      aria-label={title}
      title={title}
      onClick={() => copy(text)}
      className={bare ? cx('hit flex h-9 w-10 items-center justify-center', state === 'failed' ? 'text-critical' : 'text-ink-faint') : meta ? cx('thread-act', state === 'failed' && 'text-critical') : cx(
        'hit flex items-center gap-1 rounded-md px-1.5 py-1 text-[0.6875rem] transition-[color,opacity]',
        'opacity-0 group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100',
        state === 'failed' ? 'text-critical' : 'text-ink-faint hover:text-ink',
      )}
    >
      {state === 'copied' ? <Check size={bare ? 16 : 13} className={bare ? 'text-positive' : 'roomy:size-3.5'} /> : <Copy size={bare ? 16 : 13} className={bare ? undefined : 'roomy:size-3.5'} />}
      {bare ? state === 'idle' ? null : <span role="status" className="sr-only">{t(state === 'copied' ? 'common.copied' : 'common.failed')}</span>
        : state === 'copied' ? t('common.copied') : state === 'failed' ? t('common.failed') : t('common.copy')}
    </TooltipButton>
  )
}
