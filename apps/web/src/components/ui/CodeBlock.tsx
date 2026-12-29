import type { ReactNode } from 'react'
import { useTranslate } from '../../lib/i18n'
import { CopyKey } from './CopyKey'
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
  return (
    <div className={cx('desk-code', className)} data-line={code.includes('\n') || wrap ? undefined : ''}>
      <pre tabIndex={0} aria-label={label} data-selectable="" data-wrap={wrap ? '' : undefined}>{children ?? code}</pre>
      <CopyKey text={code} label={t('common.copy')} />
    </div>
  )
}
