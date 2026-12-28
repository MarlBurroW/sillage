import { CloudOff, RotateCw } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslate } from '../../lib/i18n'
import { usePhoneLayout } from '../../lib/viewport'
import { Button, IconButton } from './Button'
import { cx } from './cx'
import { EmptyState } from './feedback'
import { LoadFailed } from './PageState'
import { useRetry } from './StateTile'

export function Skeleton({ className }: { className?: string }) {
  return <span aria-hidden="true" className={cx('block rounded bg-ink/10 motion-safe:animate-pulse', className)} />
}

export function LoadingStatus({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return <div role="status" aria-label={label} className={className}>
    <span className="sr-only">{label}</span>
    <div aria-hidden="true">{children}</div>
  </div>
}

/**
 * A failed load, shown where the content would be. In a navigation column it takes the shape of the
 * column's own empty row (one faint line, a quiet retry); `page` centers it like the other page states.
 * The retry spins until the refetch settles, so a second failure does not look like a dead button.
 */
export function LoadError({ retry, layout = 'inline' }: { retry: () => unknown; layout?: 'inline' | 'page' }) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const { busy, run: onRetry } = useRetry(retry)
  if (layout === 'page') {
    if (!phone) return <LoadFailed title={t('common.loadError')} retry={retry} />
    return <div role="alert"><EmptyState alone icon={<CloudOff size={22} />} title={t('common.loadError')}
      action={<Button variant="secondary" icon={<RotateCw size={15} />} busy={busy} onClick={onRetry}>{t('editor.retry')}</Button>} /></div>
  }
  return <div role="alert" className="flex items-center gap-2 py-1.5 pl-3 pr-1.5 text-xs text-ink-faint">
    <CloudOff size={14} aria-hidden="true" className="shrink-0" />
    <span className="min-w-0 flex-1">{t('common.loadError')}</span>
    <IconButton label={t('editor.retry')} size="sm" disabled={busy} onClick={onRetry}>
      <RotateCw size={14} className={cx(busy && 'motion-safe:animate-spin')} />
    </IconButton>
  </div>
}
