import type { ReactNode } from 'react'
import { useTranslate } from '../../lib/i18n'
import { Button } from './Button'
import { cx } from './cx'

export function Skeleton({ className }: { className?: string }) {
  return <span aria-hidden="true" className={cx('block rounded bg-ink/10 motion-safe:animate-pulse', className)} />
}

export function LoadingStatus({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return <div role="status" aria-label={label} className={className}>
    <span className="sr-only">{label}</span>
    <div aria-hidden="true">{children}</div>
  </div>
}

export function LoadError({ retry }: { retry: () => void }) {
  const t = useTranslate()
  return <div role="alert" className="space-y-2 p-4 text-sm text-ink-soft">
    <p>{t('common.loadError')}</p>
    <Button variant="secondary" size="sm" onClick={retry}>{t('editor.retry')}</Button>
  </div>
}
