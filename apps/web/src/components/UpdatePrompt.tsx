import { ArrowRight, Sparkles, RefreshCw } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useRegisterSW } from 'virtual:pwa-register/react'
import { fetchDeployedVersion, parseBuildVersion, type BuildVersion } from '../lib/build-version'
import { useTranslate } from '../lib/i18n'
import { RELEASE_NOTES_PATH } from '../lib/release-notes'
import { useSilentUpdate } from '../lib/silent-update'
import { usePhoneLayout } from '../lib/viewport'
import { Button, buttonClass, cx } from './ui'

/**
 * Offer reload after installing a new version. Previously new service workers took control while
 * loaded pages continued running old code without notification. Installed PWAs resuming from memory
 * might show fixes only after complete closure. A phone applies it by itself between two visits
 * (`lib/silent-update`); elsewhere, or when it finds no such moment, offer rather than force: the
 * page may hold work a reload would lose.
 */

/**
 * Installed PWAs rarely navigate, so browsers rarely recheck service workers. Periodic checks make
 * deployed versions discoverable without closing the app, and so do returns to it: a phone runs no
 * timer in the background.
 */
const CHECK_INTERVAL_MS = 30 * 60 * 1000
const RETURN_CHECK_MS = 5 * 60 * 1000

/**
 * After this deadline restore interaction instead of leaving a dead button. Reload waits several
 * seconds for service-worker takeover; if nothing happens by then takeover failed and users must be
 * able to retry.
 */
const STALLED_MS = 15_000

const CURRENT = parseBuildVersion(__APP_VERSION__)

export function UpdatePrompt() {
  const t = useTranslate()
  const [updating, setUpdating] = useState(false)
  // "Later" folds the card into a pill rather than hiding it: the page keeps running old code
  // until it reloads, so the reminder stays. A phone starts there: the card would cover the page.
  const phone = usePhoneLayout()
  const [chosen, setFolded] = useState<boolean | null>(null)
  const folded = chosen ?? phone
  const [next, setNext] = useState<BuildVersion | null>(null)
  const stalled = useRef<number | null>(null)

  const {
    needRefresh: [needRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_url, registration) {
      if (!registration) return

      // Check immediately as well as periodically. PWAs resume without navigation; otherwise
      // updates might wait half an hour or never appear if closed sooner.
      let checkedAt = 0
      const check = () => {
        checkedAt = Date.now()
        // Out of reach, the next check does.
        registration.update().catch(() => undefined)
      }
      check()

      const timer = setInterval(check, CHECK_INTERVAL_MS)
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && Date.now() - checkedAt > RETURN_CHECK_MS) check()
      })
      // The page lives as long as the app: the interval needs no independent end but never outlives the document.
      window.addEventListener('pagehide', () => clearInterval(timer), { once: true })
    },
  })

  useEffect(() => {
    if (!needRefresh) return
    let live = true
    void fetchDeployedVersion().then((version) => {
      if (live && version) setNext(parseBuildVersion(version))
    })
    return () => {
      live = false
    }
  }, [needRefresh])

  useEffect(() => {
    return () => {
      if (stalled.current !== null) clearTimeout(stalled.current)
    }
  }, [])

  const reload = useCallback(() => {
    setUpdating(true)
    stalled.current = window.setTimeout(() => setUpdating(false), STALLED_MS)
    void updateServiceWorker(true)
  }, [updateServiceWorker])
  const asking = useSilentUpdate(needRefresh, reload)

  if (!needRefresh || !asking) return null

  // A build identical to ours (a rebuild of the same commit) says nothing worth showing.
  const named = next && (next.label !== CURRENT.label || next.detail !== CURRENT.detail) ? next : null

  if (!phone) return <DeskPrompt named={named} folded={folded} onFold={setFolded} updating={updating} onReload={reload} />

  const reloadButton = (
    <Button
      size="sm"
      onClick={reload}
      // Reload takes seconds without visible changes; pending state prevents the prompt seeming
      // inert and inviting repeated clicks.
      busy={updating}
      icon={<RefreshCw size={15} aria-hidden="true" />}
    >
      {updating ? t('update.reloading') : t('update.reload')}
    </Button>
  )

  return (
    <div
      role="status"
      data-toast
      className={cx(
        // Place at top: above the composer it covered ongoing writing. The tray it is in (Toaster)
        // puts it under the header, whose buttons stay in reach.
        'pointer-events-auto self-center',
        'sg-update-prompt',
      )}
    >
      {folded ? (
        <div className="surface flex items-center gap-1 rounded-full border border-accent/45 p-1 shadow-pop">
          <button
            type="button"
            onClick={() => setFolded(false)}
            className="flex min-h-9 items-center gap-2 rounded-full pr-2 pl-3 text-sm text-ink-soft hover:text-ink"
          >
            <span className="sg-update-dot size-2 shrink-0 rounded-full bg-accent" aria-hidden="true" />
            {named ? t('update.folded.version', { version: named.label }) : t('update.folded')}
          </button>
          <Button size="sm" onClick={reload} busy={updating} className="rounded-full" icon={<RefreshCw size={15} aria-hidden="true" />}>
            {updating ? t('update.reloading') : t('update.reload')}
          </Button>
        </div>
      ) : (
        <div
          className={cx(
            'surface w-[min(32rem,calc(100vw-1.5rem))] rounded-xl border border-accent/45 shadow-pop',
            'flex flex-col gap-3 p-4 sm:flex-row sm:items-start',
          )}
        >
          <div className="flex min-w-0 flex-1 gap-3">
            <span
              className="gradient-accent flex size-9 shrink-0 items-center justify-center rounded-full text-accent-ink"
              aria-hidden="true"
            >
              <Sparkles size={18} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[0.9375rem] leading-tight font-semibold">{t('update.title')}</p>

              {named ? (
                <p className="mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-sm">
                  <span className="font-mono text-ink-faint" title={__APP_VERSION__}>
                    {CURRENT.label}
                  </span>
                  <ArrowRight size={13} className="text-ink-faint" aria-hidden="true" />
                  <span className="sr-only">{t('update.to')}</span>
                  <span className="rounded-md bg-accent-wash px-1.5 py-0.5 font-mono font-medium text-accent">
                    {named.label}
                  </span>
                  {named.detail ? <span className="font-mono text-xs text-ink-faint">{named.detail}</span> : null}
                  {named.release ? (
                    <Link
                      to={RELEASE_NOTES_PATH}
                      onClick={() => setFolded(true)}
                      className="ml-1 text-accent underline-offset-2 hover:underline"
                    >
                      {t('update.notes')}
                    </Link>
                  ) : null}
                </p>
              ) : null}

              <p className="mt-1.5 text-sm text-ink-soft">{t('update.description')}</p>
            </div>
          </div>

          <div className="flex shrink-0 gap-2 sm:flex-col-reverse sm:items-stretch max-sm:[&>*]:flex-1">
            <Button size="sm" variant="ghost" onClick={() => setFolded(true)} disabled={updating}>
              {t('update.later')}
            </Button>
            {reloadButton}
          </div>
        </div>
      )}
    </div>
  )
}

/**
 * On a computer, a message like the others that stay until they are answered: under the bar, at the
 * right (Toaster). « Later » leaves a line of it, one press away from the reload.
 */
function DeskPrompt({ named, folded, onFold, updating, onReload }: {
  named: BuildVersion | null
  folded: boolean
  onFold: (folded: boolean) => void
  updating: boolean
  onReload: () => void
}) {
  const t = useTranslate()
  const reload = (
    <Button size="low" onClick={onReload} busy={updating} icon={<RefreshCw size={14} aria-hidden="true" />}>
      {updating ? t('update.reloading') : t('update.reload')}
    </Button>
  )
  if (folded) return (
    <div role="status" data-toast className="sg-toast desk-toast w-fit items-center self-end py-1 pr-1">
      <button type="button" onClick={() => onFold(false)} className="flex h-(--sg-control-low) min-w-0 items-center gap-2 pr-1 text-13 hover:text-ink">
        <span className="sg-update-dot size-1.5 shrink-0 rounded-full bg-accent" aria-hidden="true" />
        <span className="truncate">{named ? t('update.folded.version', { version: named.label }) : t('update.folded')}</span>
      </button>
      {reload}
    </div>
  )
  return (
    <div role="status" data-toast className="sg-toast desk-toast">
      <span className="desk-toast-icon text-accent"><Sparkles aria-hidden="true" /></span>
      <div className="min-w-0 flex-1">
        <p className="desk-toast-kind">{t('update.title')}</p>
        {named ? (
          <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 font-mono text-xs/5" title={__APP_VERSION__}>
            <span className="text-ink-faint">{CURRENT.label}</span>
            <ArrowRight size={12} className="text-ink-faint" aria-hidden="true" />
            <span className="sr-only">{t('update.to')}</span>
            <span className="font-medium text-ink">{named.label}</span>
            {named.detail ? <span className="text-ink-faint">{named.detail}</span> : null}
          </p>
        ) : null}
        <p className="mt-0.5 text-13 text-ink-soft">{t('update.description')}</p>
        <div className="desk-toast-keys">
          {reload}
          {named?.release ? <Link to={RELEASE_NOTES_PATH} onClick={() => onFold(true)} className={buttonClass({ size: 'low', variant: 'secondary' })}>{t('update.notes')}</Link> : null}
          <Button size="low" variant="ghost" onClick={() => onFold(true)} disabled={updating}>{t('update.later')}</Button>
        </div>
      </div>
    </div>
  )
}
