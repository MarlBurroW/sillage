import { useEffect, useRef, useState } from 'react'
import { Compass, ExternalLink, Code2, Globe, MousePointerClick, RefreshCw, ScrollText } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { DEFAULT_ONBOARDING, type DesktopUpdateUnsupportedReason, type UpdatePhase } from '@sillage/protocol'
import { ReleaseNote } from '../components/ReleaseNote'
import { TOUR_REPLAY_PATH } from '../components/tour/steps'
import { Badge, Banner, Button, Card, CardBody, CardHeader, ConfirmDialog } from '../components/ui'
import { api } from '../lib/api'
import { useDesktopUpdate, type DesktopUpdates } from '../lib/desktop-updates'
import { locale, useTranslate, type MessageKey } from '../lib/i18n'
import { RELEASE_NOTES_PATH } from '../lib/release-notes'
import { useCurrentUser } from '../lib/session'
import { useUpdateOnboarding, useUserSettings } from '../lib/user-settings'
import {
  useProjectContributors,
  useRefreshVersionInfo,
  useStartUpdate,
  useUpdateStatus,
  useVersionInfo,
} from '../lib/system'
import { SectionHeader } from './SettingsPage'

const PHASE_LABEL_KEYS: Record<UpdatePhase, MessageKey> = {
  idle: 'about.update.phase.idle',
  downloading: 'about.update.phase.downloading',
  extracting: 'about.update.phase.extracting',
  switching: 'about.update.phase.switching',
  restarting: 'about.update.phase.restarting',
  failed: 'about.update.phase.failed',
}

const UNSUPPORTED_KEYS: Record<DesktopUpdateUnsupportedReason, MessageKey> = {
  development: 'about.desktop.unsupported.development',
  package: 'about.desktop.unsupported.package',
  location: 'about.desktop.unsupported.location',
}

/**
 * The Windows app installs from here only, behind a visible installer and without a
 * password: a silent installation on quit left a closed app with no sign of the work.
 */
const WINDOWS_APP = window.sillageDesktop?.window?.platform === 'win32'

export function AboutSection() {
  const t = useTranslate()
  const contributors = useProjectContributors()
  const { data: user } = useCurrentUser()
  const { data: info } = useVersionInfo()
  const refresh = useRefreshVersionInfo()
  const startUpdate = useStartUpdate()
  const [diagnosticError, setDiagnosticError] = useState(false)
  const [exportingDiagnostics, setExportingDiagnostics] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [confirmingDesktop, setConfirmingDesktop] = useState(false)
  const [tracking, setTracking] = useState(false)
  const { data: status } = useUpdateStatus(tracking)

  const { data: settings } = useUserSettings()
  const replay = useUpdateOnboarding()
  const navigate = useNavigate()
  const isAdmin = user?.isAdmin ?? false
  const updating = tracking && status !== undefined && status.phase !== 'failed'
  const desktop = useDesktopUpdate()
  // Display desktop progress even before the server receives GitHub release information.
  const desktopState = desktop?.state
  const desktopProblem = desktopState?.status === 'error' || desktopState?.status === 'unsupported'
  const desktopVersion =
    desktopState && (desktopState.status === 'downloading' || desktopState.status === 'ready' || desktopState.status === 'installing')
      ? desktopState.version
      : null

  // An update may have started on another device: if the server
  // reports one in progress at mount time, attach to it.
  const probedRef = useRef(false)
  useEffect(() => {
    if (probedRef.current || tracking) return
    probedRef.current = true
    void api
      .get<{ phase: UpdatePhase }>('/api/system/update/status')
      .then((current) => {
        if (current.phase !== 'idle' && current.phase !== 'failed') setTracking(true)
      })
      // Server unreachable or session expired: the screen remains usable without tracking.
      .catch(() => undefined)
  }, [tracking])

  useRestartWatch(tracking, status?.targetVersion ?? null)

  const startNow = () => {
    setConfirming(false)
    startUpdate.mutate(undefined, { onSuccess: () => setTracking(true) })
  }

  return (
    <div className="flex flex-col gap-4">
      <SectionHeader title={t('about.title')} description={t('about.description')} />

      <Card>
        <CardHeader title={t('about.project.title')} />
        <CardBody className="flex flex-col gap-4 text-sm">
          <div className="flex flex-wrap gap-x-6 gap-y-2">
            <a href="https://marlburrow.github.io/sillage/" target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center gap-2 text-accent hover:underline">
              <Globe size={16} aria-hidden="true" />
              {t('about.website')}
              <ExternalLink size={13} aria-hidden="true" />
            </a>
            <a href="https://github.com/MarlBurroW/sillage" target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center gap-2 text-accent hover:underline">
              <Code2 size={16} aria-hidden="true" />
              {t('about.github')}
              <ExternalLink size={13} aria-hidden="true" />
            </a>
          </div>
          <div className="border-t border-line pt-4">
            <h3 className="font-medium">{t('about.contributors.title')}</h3>
            <p className="mt-1 text-ink-soft">{t('about.contributors.description')}</p>
            {contributors.isPending ? <p className="mt-2 text-ink-faint" role="status">{t('about.contributors.loading')}</p> : null}
            {contributors.isError || contributors.data?.unavailable ? <p className="mt-2 text-ink-faint" role="status">{t('about.contributors.unavailable')}</p> : null}
            <ul className="mt-2 flex flex-wrap gap-x-6">
              {(contributors.data?.logins ?? []).map((login) => (
                <li key={login}>
                  <a href={`https://github.com/${login}`} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center gap-2 text-accent hover:underline">
                    {login}<ExternalLink size={13} aria-hidden="true" />
                  </a>
                </li>
              ))}
            </ul>
            <a href="https://github.com/MarlBurroW/sillage/graphs/contributors" target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center gap-2 text-accent hover:underline">
              {t('about.contributors.all')}<ExternalLink size={13} aria-hidden="true" />
            </a>
          </div>
        </CardBody>
      </Card>

      {window.sillageDesktop?.diagnostics ? (
        <Card>
          <CardHeader title={t('about.diagnostics.title')} description={t('about.diagnostics.description')} />
          <CardBody>
            <Button variant="secondary" disabled={exportingDiagnostics} onClick={() => {
              setDiagnosticError(false)
              setExportingDiagnostics(true)
              void window.sillageDesktop?.diagnostics?.export().catch(() => setDiagnosticError(true)).finally(() => setExportingDiagnostics(false))
            }}>{t('about.diagnostics.export')}</Button>
            {diagnosticError ? <Banner>{t('about.diagnostics.error')}</Banner> : null}
          </CardBody>
        </Card>
      ) : null}

      {/* Replay onboarding here: reopen at the first step without undoing anything. */}
      <Card>
        <CardHeader title={t('about.tour.title')} description={t('about.tour.description')} />
        <CardBody className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            icon={<Compass size={15} />}
            disabled={replay.isPending}
            onClick={() => replay.mutate({ ...DEFAULT_ONBOARDING, pending: true, answers: settings?.onboarding.answers ?? DEFAULT_ONBOARDING.answers })}
          >
            {t('about.tour.replay')}
          </Button>
          {/* The bubbles need a conversation to point at: a personal one can always be started. */}
          <Button
            variant="secondary"
            icon={<MousePointerClick size={15} />}
            disabled={replay.isPending}
            onClick={() => {
              replay.mutate({ ...(settings?.onboarding ?? DEFAULT_ONBOARDING), interfaceTourPending: true })
              navigate(TOUR_REPLAY_PATH)
            }}
          >
            {t('about.tour.interface')}
          </Button>
        </CardBody>
      </Card>

      <Card>
        <CardHeader title={t('about.version.card')} />
        <CardBody className="flex flex-col gap-2 text-sm">
          <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5">
            <dt className="text-ink-faint">{t('about.version.installed')}</dt>
            <dd className="font-medium">{info?.version ?? __APP_VERSION__}</dd>
            <dt className="text-ink-faint">{t('about.version.latest')}</dt>
            <dd className="flex items-center gap-2">
              {info?.latest ?? '·'}
              {info?.updateAvailable ? (
                <Badge tone="accent">{t('about.badge.updateAvailable')}</Badge>
              ) : null}
            </dd>
            <dt className="text-ink-faint">{t('about.build')}</dt>
            <dd>
              <time dateTime={__BUILD_TIME__}>
                {new Date(__BUILD_TIME__).toLocaleString(locale())}
              </time>
            </dd>
          </dl>

          {info?.checkError ? (
            <p className="text-xs text-ink-faint">
              {info.checkError === 'rate_limited'
                ? t('about.check.rateLimited')
                : t('about.check.failed')}
            </p>
          ) : null}

          <div className="flex flex-wrap gap-1">
            {isAdmin ? (
              <Button
                variant="ghost"
                onClick={() => {
                  refresh.mutate()
                  void desktop?.check()
                }}
                disabled={refresh.isPending}
              >
                <RefreshCw size={14} className={refresh.isPending ? 'animate-spin' : undefined} />
                {t('about.check.now')}
              </Button>
            ) : null}
            {/* Every version's notes, not only those of an update: what the installed one brought too. */}
            <Button variant="ghost" icon={<ScrollText size={14} />} onClick={() => navigate(RELEASE_NOTES_PATH)}>
              {t('settings.section.releaseNotes')}
            </Button>
          </div>
        </CardBody>
      </Card>

      {/* Above the release notes: below them the progress sat off-screen and the
          disabled button looked like nothing was happening. */}
      {tracking && status ? (
        <Card>
          <CardHeader
            title={
              status.phase === 'failed'
                ? t('about.update.failed.title')
                : t('about.update.title', { version: status.targetVersion ?? '' })
            }
            description={t(PHASE_LABEL_KEYS[status.phase])}
          />
          <CardBody className="flex flex-col gap-2">
            {status.phase === 'failed' && status.error ? (
              <Banner>{status.error}</Banner>
            ) : null}
            <pre className="max-h-48 overflow-y-auto rounded-md bg-surface-high px-3 py-2 font-mono text-xs whitespace-pre-wrap">
              {status.log.join('\n')}
            </pre>
            {status.phase === 'restarting' ? (
              <p className="text-xs text-ink-faint">{t('about.restarting.message')}</p>
            ) : null}
            {status.phase === 'failed' ? (
              <div>
                <Button onClick={() => setConfirming(true)}>{t('about.retry')}</Button>
              </div>
            ) : null}
          </CardBody>
        </Card>
      ) : null}

      {info?.updateAvailable || desktopVersion || desktopProblem ? (
        <Card>
          <CardHeader
            title={desktopVersion || info?.latest
              ? t('about.news.title', { version: desktopVersion ?? info?.latest ?? '' })
              : t('about.desktop.title')}
            description={t('about.news.description')}
          />
          <CardBody className="flex flex-col gap-4">
            {info?.channel === 'docker' ? (
              <div className="flex flex-col gap-2 text-sm">
                <p className="text-ink-soft">{t('about.docker.instructions')}</p>
                <pre className="overflow-x-auto rounded-md bg-surface-high px-3 py-2 font-mono text-xs">
                  docker pull ghcr.io/marlburrow/sillage:{info.latest}
                </pre>
              </div>
            ) : info?.channel === 'installer' ? (
              isAdmin ? (
                <div>
                  <Button onClick={() => setConfirming(true)} disabled={updating}>
                    {t('about.update.action', { version: info.latest ?? '' })}
                  </Button>
                </div>
              ) : (
                <p className="text-sm text-ink-faint">{t('about.update.askAdmin')}</p>
              )
            ) : info?.channel === 'desktop' || desktop ? (
              desktop ? (
                <DesktopUpdateAction
                  desktop={desktop}
                  serverLatest={info?.updateAvailable ? info.latest : null}
                  onInstall={() => setConfirmingDesktop(true)}
                />
              ) : (
                <p className="text-sm text-ink-faint">{t('about.desktop.instructions')}</p>
              )
            ) : (
              <p className="text-sm text-ink-faint">{t('about.manual.instructions')}</p>
            )}

            {/* Release notes come directly from GitHub, in English. */}
            {info?.releases.map((release) => <ReleaseNote key={release.tag} release={release} />)}
          </CardBody>
        </Card>
      ) : null}

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t('about.confirm.title', { version: info?.latest ?? '' })}
        confirmLabel={t('about.confirm.action')}
        onConfirm={startNow}
        busy={startUpdate.isPending}
      >
        <p>{t('about.confirm.body')}</p>
      </ConfirmDialog>

      {desktopState?.status === 'ready' ? (
        <ConfirmDialog
          open={confirmingDesktop}
          onOpenChange={setConfirmingDesktop}
          title={t('about.desktop.confirm.title')}
          confirmLabel={t('about.desktop.install')}
          onConfirm={() => {
            setConfirmingDesktop(false)
            void desktop?.install()
          }}
        >
          <p>{t('about.desktop.confirm.body', { version: desktopState.version })}</p>
          {desktopState.installOnQuit || WINDOWS_APP ? null : <p>{t('about.desktop.confirm.password')}</p>}
        </ConfirmDialog>
      ) : null}
    </div>
  )
}

/**
 * Desktop downloads automatically; offer installation when ready or retry on failure.
 * `serverLatest` is the newer version the server saw on GitHub, if any. The app checks
 * on its own schedule and reads GitHub's release feed, which can lag the API by minutes:
 * when it has nothing to show for a version the server already lists, say so and
 * offer a new check instead of promising a download that is not happening.
 */
function DesktopUpdateAction({
  desktop,
  serverLatest,
  onInstall,
}: {
  desktop: DesktopUpdates
  serverLatest: string | null
  onInstall: () => void
}) {
  const t = useTranslate()
  const state = desktop.state
  const status = state?.status
  // One automatic check per visit, so the screen is not stuck on a stale launch check.
  const checkedRef = useRef(false)
  useEffect(() => {
    if (checkedRef.current || !serverLatest || status !== 'idle') return
    checkedRef.current = true
    void desktop.check()
  }, [desktop, serverLatest, status])
  if (!state) return null
  const download = (
    <a href="https://github.com/MarlBurroW/sillage/releases/latest" target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm text-accent hover:underline">
      {t('about.desktop.download')}<ExternalLink size={14} />
    </a>
  )
  switch (state.status) {
    case 'unsupported':
      return <div className="flex flex-col items-start gap-2"><p className="text-sm text-ink-faint">{t(UNSUPPORTED_KEYS[state.reason])}</p>{download}</div>
    case 'checking':
      return <p className="text-sm text-ink-faint">{t('about.desktop.checking')}</p>
    case 'idle':
      if (!serverLatest || !checkedRef.current || state.checkedAt === null) {
        return <p className="text-sm text-ink-faint">{t('about.desktop.pending')}</p>
      }
      return (
        <div className="flex flex-col items-start gap-2 text-sm">
          <p className="text-ink-soft">{t('about.desktop.notFound', { version: serverLatest })}</p>
          {download}
          <Button variant="secondary" onClick={() => void desktop.check()}>
            {t('about.retry')}
          </Button>
        </div>
      )
    case 'downloading':
      return (
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between text-sm text-ink-soft">
            <span>{t('about.desktop.downloading', { version: state.version })}</span>
            <span className="font-mono text-xs">{state.percent} %</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-sunken">
            <div className="h-full bg-accent transition-[width]" style={{ width: `${state.percent}%` }} />
          </div>
        </div>
      )
    case 'ready':
      return (
        <div className="flex flex-col items-start gap-3 text-sm">
          <p className="text-ink-soft">
            {t(
              state.installOnQuit ? 'about.desktop.ready' : WINDOWS_APP ? 'about.desktop.readyRestart' : 'about.desktop.readyPassword',
              { version: state.version },
            )}
          </p>
          <Button onClick={onInstall}>{t('about.desktop.install')}</Button>
        </div>
      )
    case 'installing':
      return (
        <p className="text-sm text-ink-soft">
          {t(WINDOWS_APP ? 'about.desktop.installingWindows' : 'about.desktop.installing', { version: state.version })}
        </p>
      )
    case 'error':
      return (
        <div className="flex flex-col items-start gap-2 text-sm">
          <Banner>{t('about.desktop.failed', { message: state.message })}</Banner>
          {state.macPermission ? <p className="text-ink-soft">{t('about.desktop.macPermission')}</p> : null}
          <p className="text-ink-faint">{t('about.desktop.manual')}</p>
          {download}
          <Button variant="secondary" onClick={() => void desktop.check()}>
            {t('about.retry')}
          </Button>
        </div>
      )
  }
}

/**
 * Poll the public health route until the target version responds, then reload to serve
 * the updated frontend. The target is latched from the first status that names it, not
 * read from the `restarting` phase: that phase lasts half a second before the server
 * exits, so the 1 s status poll usually misses it, and the restarted server then answers
 * `idle` with no target, which left the page waiting forever on a finished update.
 */
function useRestartWatch(tracking: boolean, targetVersion: string | null) {
  const [target, setTarget] = useState<string | null>(null)
  useEffect(() => {
    if (targetVersion) setTarget(targetVersion)
  }, [targetVersion])
  useEffect(() => {
    if (!tracking || !target) return
    const timer = setInterval(() => {
      void fetch('/api/health', { cache: 'no-store' })
        .then((res) => (res.ok ? (res.json() as Promise<{ version?: string }>) : null))
        .then((health) => {
          if (health?.version === target) window.location.reload()
        })
        .catch(() => undefined)
    }, 2000)
    return () => clearInterval(timer)
  }, [tracking, target])
}
