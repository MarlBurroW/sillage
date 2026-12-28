import { Check, Copy, X } from 'lucide-react'
import type { ReactNode } from 'react'
import { useCopy } from '../../lib/clipboard'
import { useTranslate } from '../../lib/i18n'
import { IconButton } from './Button'
import { cx } from './cx'

/**
 * Something to take elsewhere: a command, a configuration, an address. Always with its copy key, at
 * the same place. Never cut: long lines scroll, or wrap with `wrap` where every word counts.
 */
export function CodeBlock({ code, label, wrap = false, className, children }: {
  /** What is copied. */
  code: string
  /** What it is: names the block, and what its key copies. */
  label: string
  wrap?: boolean
  className?: string
  /** What is shown, when it is not what is copied: a secret masked, highlighted lines. */
  children?: ReactNode
}) {
  const t = useTranslate()
  const { state, copy } = useCopy()
  return (
    <div className={cx('desk-code', className)} data-line={code.includes('\n') || wrap ? undefined : ''}>
      <pre tabIndex={0} aria-label={label} data-selectable="" data-wrap={wrap ? '' : undefined}>{children ?? code}</pre>
      <IconButton size="sm" label={state === 'copied' ? t('common.copied') : state === 'failed' ? t('common.failed') : t('common.copy')} onClick={() => copy(code)}>
        {state === 'copied' ? <Check size={16} className="text-positive" /> : state === 'failed' ? <X size={16} className="text-critical" /> : <Copy size={16} />}
      </IconButton>
      {state === 'idle' ? null : <span role="status" className="sr-only">{t(state === 'copied' ? 'common.copied' : 'common.failed')}</span>}
    </div>
  )
}
