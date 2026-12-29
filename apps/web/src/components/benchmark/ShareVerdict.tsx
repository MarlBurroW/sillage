import { CircleSlash, Files, MonitorPlay } from 'lucide-react'
import type { ReactNode } from 'react'
import type { BenchmarkExportBlocker, BenchmarkRunExportability } from '@sillage/protocol'
import { formatBytes } from '../../lib/format'
import { useTranslate, type MessageKey } from '../../lib/i18n'
import { cx } from '../ui'

const BLOCKER_LABELS: Record<BenchmarkExportBlocker, MessageKey> = {
  build: 'benchmark.share.blocked.build',
  server: 'benchmark.share.blocked.server',
  empty: 'benchmark.share.blocked.empty',
  missing: 'benchmark.share.blocked.missing',
  too_large: 'benchmark.share.blocked.tooLarge',
  unfinished: 'benchmark.share.blocked.unfinished',
}

/** Why a run is shown the way it is: the answer to “will my friends see the page?”. */
export function Verdict({ verdict, className }: { verdict: BenchmarkRunExportability | undefined; className?: string }) {
  const t = useTranslate()
  const line = (tone: string, icon: ReactNode, text: ReactNode) => (
    <p className={cx('mt-0.5 flex items-start gap-1.5 text-xs', tone, className)}><span className="mt-0.5 shrink-0">{icon}</span><span className="min-w-0">{text}</span></p>
  )
  if (!verdict || verdict.mode === 'none') {
    return line('text-ink-faint', <CircleSlash size={12} />, t(BLOCKER_LABELS[verdict?.reason ?? 'missing']))
  }
  const size = t('benchmark.share.size', { files: verdict.files, size: formatBytes(verdict.bytes) })
  return verdict.mode === 'page'
    ? line('text-positive', <MonitorPlay size={12} />, <>{t('benchmark.share.mode.page')} <span className="font-mono text-ink-faint">{verdict.entry}</span> <span className="text-ink-faint">· {size}</span></>)
    : line('text-ink-soft', <Files size={12} />, <>{t('benchmark.share.mode.files')} <span className="text-ink-faint">· {size}</span></>)
}
