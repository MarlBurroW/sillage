import { useTranslate } from '../lib/i18n'
import { useNow } from '../lib/now'
import { cx } from './ui'

interface InstallProgress {
  startedAt: number
  fetched: number
  current: string | null
}

/**
 * What an installation says of itself. npm reports files and their count but no share of the whole:
 * the time that passes is what tells one that says nothing from one that is stuck.
 */
export function useInstallWords(progress: InstallProgress) {
  const t = useTranslate()
  // Whole seconds since the start, refreshed every second.
  const now = useNow(1000)
  const elapsed = Math.max(0, Math.round((now - progress.startedAt) / 1000))
  const minutes = Math.floor(elapsed / 60)
  const seconds = elapsed % 60
  return {
    duration: minutes > 0 ? t('agent.install.progress.minutes', { minutes, seconds }) : t('agent.install.progress.seconds', { seconds }),
    file: progress.current ? t('agent.install.progress.fetch', { file: progress.current }) : t('agent.install.progress.resolving'),
    files: progress.fetched > 0 ? t('agent.install.progress.files', { count: progress.fetched }) : null,
  }
}

/**
 * CLI installation progress shared by onboarding, settings and the phone's new-session page: a bar
 * without a percentage, and the words that say where it is.
 */
export function AgentInstallProgress({
  label,
  version,
  progress,
  detail,
  className,
}: {
  label: string
  version: string
  progress: InstallProgress
  /** Replaces what is said of npm and of the weight of a CLI, for an added agent. */
  detail?: string
  className?: string
}) {
  const t = useTranslate()
  const { duration, file, files } = useInstallWords(progress)

  return (
    <div role="status" aria-live="polite" className={cx('flex min-w-0 flex-col gap-1.5', className)}>
      <div className="flex items-baseline justify-between gap-3 text-xs">
        <span className="min-w-0 truncate font-medium text-ink">
          {t('agent.install.running', { label, version })}
        </span>
        <span className="shrink-0 text-ink-faint tabular-nums">{duration}</span>
      </div>
      <div
        role="progressbar"
        aria-label={t('agent.install.running', { label, version })}
        className="h-1.5 w-full overflow-hidden rounded-full bg-surface-high"
      >
        <div className="sg-install-sweep h-full w-1/3 rounded-full bg-accent" />
      </div>
      <p className="min-w-0 truncate text-xs text-ink-faint">
        {detail ?? file}
        {!detail && files ? ` · ${files}` : null}
      </p>
      {detail ? null : <p className="text-xs text-ink-faint">{t('agent.install.progress.hint')}</p>}
    </div>
  )
}
