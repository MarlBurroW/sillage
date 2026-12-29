import { WifiOff } from 'lucide-react'
import { useTranslate } from '../lib/i18n'
import { useReachable } from '../lib/use-reachable'
import { cx } from './ui'

/**
 * Says that the lists and pages on screen are those of before the cut. Over the page rather than in
 * it: nothing may move for a connection that comes back by itself. An open conversation says it in
 * its own header, so the shell keeps this one quiet there.
 */
export function OfflineNotice({ quiet }: { quiet: boolean }) {
  const t = useTranslate()
  const shown = !useReachable() && !quiet
  return (
    <div role="status" data-offline-notice={shown || undefined}
      className={cx('pointer-events-none absolute inset-x-0 bottom-[calc(max(0.75rem,var(--sg-safe-bottom))+var(--screen-bottom,0px))] z-40 flex justify-center px-4 transition-opacity duration-200', !shown && 'opacity-0')}>
      {shown ? (
        <span className="surface flex items-center gap-2 rounded-full border border-line px-3 py-1.5 text-xs text-ink-soft shadow-pop">
          <WifiOff size={13} aria-hidden className="shrink-0 text-caution roomy:size-3.5" />
          {t('signal.offline')}
        </span>
      ) : null}
    </div>
  )
}
