import { LoaderCircle } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslate } from '../../lib/i18n'
import { useNow } from '../../lib/now'
import { RowCause } from '../ui'

/**
 * An installation under way, under the line of its version, on larger screens. Installers give files
 * and counts, never a share of the whole: the time that passes says that it is not stuck.
 */
export function ProgressCause({ startedAt, children }: { startedAt: number; children: ReactNode }) {
  const t = useTranslate()
  const elapsed = Math.max(0, Math.round((useNow(1000) - startedAt) / 1000))
  const minutes = Math.floor(elapsed / 60)
  return (
    <RowCause live icon={<LoaderCircle size={14} aria-hidden="true" className="text-ink-faint motion-safe:animate-spin" />}
      action={<span className="text-ink-faint tabular-nums">{minutes > 0 ? t('agent.install.progress.minutes', { minutes, seconds: elapsed % 60 }) : t('agent.install.progress.seconds', { seconds: elapsed })}</span>}>
      {children}
    </RowCause>
  )
}
