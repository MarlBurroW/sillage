import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Calendar, ChevronRight, ExternalLink, Code2, Globe, Gauge, MessageCircleHeart, Package, Play, RefreshCw, ScrollText, Sparkles } from 'lucide-react'
import { agentLabel } from '../lib/agent-identities'
import { useStartWelcome, useWelcomeAgents } from '../lib/welcome'
import { AgentIcon } from '../components/AgentIcon'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { compareVersions, type BuiltinAgent, type DesktopUpdateUnsupportedReason, type UpdatePhase } from '@sillage/protocol'
import { ReleaseNote } from '../components/ReleaseNote'
import { HeaderAction, SettingsGroup, SettingsHeader, SettingsRow } from '../components/settings/SettingsKit'
import { Badge, Banner, Button, ClampedBlock, ConfirmDialog, IconButton, Select } from '../components/ui'
import { api } from '../lib/api'
import { useDesktopUpdate, type DesktopUpdates } from '../lib/desktop-updates'
import { formatDateTime } from '../lib/dates'
import { useTranslate, type MessageKey } from '../lib/i18n'
import { RELEASE_NOTES_PATH } from '../lib/release-notes'
import { useCurrentUser } from '../lib/session'
import {
  useProjectContributors,
  useRefreshVersionInfo,
  useStartUpdate,
  useUpdateStatus,
  useVersionInfo,
} from '../lib/system'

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
  // Polled while confirming too: the dialog counts the sessions an update would interrupt, live.
  const { data: status } = useUpdateStatus(tracking || confirming)

  const navigate = useNavigate()
  const welcomeAgents = useWelcomeAgents()
  const [chosenWelcomeAgent, setWelcomeAgent] = useState<BuiltinAgent | null>(null)
  const welcomeAgent = chosenWelcomeAgent && welcomeAgents.includes(chosenWelcomeAgent) ? chosenWelcomeAgent : (welcomeAgents[0] ?? null)
  const startWelcome = useStartWelcome()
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
  // A newer release can replace a ready update: close a confirmation the version changed under.
  useEffect(() => {
    if (desktopState?.status !== 'ready') setConfirmingDesktop(false)
  }, [desktopState?.status])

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

  // `?update=1`: the update notification's button, which asks here like the page's own button.
  const [params, setParams] = useSearchParams()
  const askedUpdate = params.get('update') === '1'
  useEffect(() => {
    if (!askedUpdate || !info) return
    if (isAdmin && info.channel === 'installer' && info.updateAvailable && !updating) setConfirming(true)
    const next = new URLSearchParams(params)
    next.delete('update')
    setParams(next, { replace: true })
  }, [askedUpdate, info, isAdmin, updating, params, setParams])

  const startNow = () => {
    setConfirming(false)
    startUpdate.mutate(undefined, { onSuccess: () => setTracking(true) })
  }

  return (
    <div className="flex flex-col gap-4">
      <SettingsHeader
        title={t('about.title')}
        description={t('about.description')}
        action={isAdmin ? (
          <HeaderAction
            variant="secondary"
            icon={<RefreshCw size={14} className={refresh.isPending ? 'motion-safe:animate-spin' : undefined} />}
            label={t('about.check.now')}
            onClick={() => {
              refresh.mutate()
              void desktop?.check()
            }}
            disabled={refresh.isPending}
          />
        ) : null}
      />

      <SettingsGroup title={t('about.version.card')}>
        <SettingsRow icon={<Package size={16} />} title={t('about.version.installed')} status={<span data-selectable className="text-sm font-medium text-ink">{info?.version ?? __APP_VERSION__}</span>} />
        <SettingsRow
          icon={<Sparkles size={16} />}
          title={<>
            <span className="truncate">{t('about.version.latest')}</span>
            {info?.updateAvailable ? <Badge tone="accent">{t('about.badge.updateAvailable')}</Badge> : null}
          </>}
          detail={info?.checkError ? t(info.checkError === 'rate_limited' ? 'about.check.rateLimited' : 'about.check.failed') : null}
          status={<span className="text-sm text-ink">{info?.latest ?? '·'}</span>}
        />
        <SettingsRow icon={<Calendar size={16} />} title={t('about.build')}
          status={<time dateTime={__BUILD_TIME__} className="text-sm text-ink">{formatDateTime(__BUILD_TIME__)}</time>} />
        {/* Every version's notes, not only those of an update: what the installed one brought too. */}
        <SettingsRow icon={<ScrollText size={16} />} title={t('settings.section.releaseNotes')}>
          <IconButton size="sm" label={t('settings.section.releaseNotes')} onClick={() => navigate(RELEASE_NOTES_PATH)}><ChevronRight size={15} /></IconButton>
        </SettingsRow>
      </SettingsGroup>

      {/* Above the release notes: below them the progress sat off-screen and the
          disabled button looked like nothing was happening. */}
      {tracking && status ? (
        <SettingsGroup
          plain
          title={
            status.phase === 'failed'
              ? t('about.update.failed.title')
              : t('about.update.title', { version: status.targetVersion ?? '' })
          }
          action={status.phase === 'failed' ? <Button size="sm" onClick={() => setConfirming(true)}>{t('about.retry')}</Button> : null}
        >
          <p role="status" className="text-sm text-ink-soft">{t(PHASE_LABEL_KEYS[status.phase])}</p>
          {status.phase === 'failed' && status.error ? (
            <Banner>{status.error}</Banner>
          ) : null}
          <ClampedBlock max="12rem" title={t('about.update.title', { version: status.targetVersion ?? '' })} className="rounded-md bg-surface-high px-3 py-2 font-mono text-xs">
            <pre className="[font:inherit] whitespace-pre-wrap">{status.log.join('\n')}</pre>
          </ClampedBlock>
          {status.phase === 'restarting' ? (
            <p className="text-xs text-ink-faint">{t('about.restarting.message')}</p>
          ) : null}
        </SettingsGroup>
      ) : null}

      {info?.updateAvailable || desktopVersion || desktopProblem ? (
        <SettingsGroup
          plain
          title={desktopVersion || info?.latest
            ? t('about.news.title', { version: desktopVersion ?? info?.latest ?? '' })
            : t('about.desktop.title')}
          hint={t('about.news.description')}
        >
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
        </SettingsGroup>
      ) : null}

      {/* The welcome conversation again: an agent goes over the setup with the person, undoing nothing. */}
      <SettingsGroup title={t('about.tour.title')} hint={t('about.tour.description')}>
        {/* An agent sets Sillage up in a conversation; it needs a CLI ready to work, chosen when there are several. */}
        <SettingsRow icon={<MessageCircleHeart size={16} />} title={t('about.tour.welcome')}>
          <div className="flex items-center gap-2">
            {welcomeAgent && welcomeAgents.length > 1 ? (
              <Select<BuiltinAgent>
                placeholder={t('about.tour.welcomeAgent')}
                value={welcomeAgent}
                onChange={setWelcomeAgent}
                options={welcomeAgents.map((agent) => ({ value: agent, label: agentLabel(agent), icon: <AgentIcon agent={agent} size={14} /> }))}
                className="w-44"
              />
            ) : null}
            <IconButton
              size="sm"
              label={welcomeAgent ? t('about.tour.welcomeWith', { agent: agentLabel(welcomeAgent) }) : t('about.tour.welcome')}
              disabled={!welcomeAgent || startWelcome.isPending}
              onClick={() => welcomeAgent && startWelcome.mutate(welcomeAgent)}
              data-start-welcome
            >
              <Play size={15} />
            </IconButton>
          </div>
        </SettingsRow>
      </SettingsGroup>

      {window.sillageDesktop?.diagnostics ? (
        <SettingsGroup>
          <SettingsRow icon={<Gauge size={16} />} title={t('about.diagnostics.title')} hint={t('about.diagnostics.description')}>
            <Button size="sm" variant="secondary" disabled={exportingDiagnostics} onClick={() => {
              setDiagnosticError(false)
              setExportingDiagnostics(true)
              void window.sillageDesktop?.diagnostics?.export().catch(() => setDiagnosticError(true)).finally(() => setExportingDiagnostics(false))
            }}>{t('about.diagnostics.export')}</Button>
          </SettingsRow>
          {diagnosticError ? <li className="px-5 py-3"><Banner>{t('about.diagnostics.error')}</Banner></li> : null}
        </SettingsGroup>
      ) : null}

      <SettingsGroup title={t('about.project.title')}>
        <SettingsRow icon={<Globe size={16} />} title={<ExternalAnchor href="https://usesillage.dev/">{t('about.website')}</ExternalAnchor>} />
        <SettingsRow icon={<Code2 size={16} />} title={<ExternalAnchor href="https://github.com/MarlBurroW/sillage">{t('about.github')}</ExternalAnchor>} />
      </SettingsGroup>

      <SettingsGroup plain title={t('about.contributors.title')} hint={t('about.contributors.description')}>
        <div className="flex flex-col gap-1 text-sm">
          {contributors.isPending ? <p className="text-ink-faint" role="status">{t('about.contributors.loading')}</p> : null}
          {contributors.isError || contributors.data?.unavailable ? <p className="text-ink-faint" role="status">{t('about.contributors.unavailable')}</p> : null}
          <ul className="flex flex-wrap gap-x-6">
            {(contributors.data?.logins ?? []).map((login) => (
              <li key={login}>
                <ExternalAnchor href={`https://github.com/${login}`}>{login}</ExternalAnchor>
              </li>
            ))}
          </ul>
          <ExternalAnchor href="https://github.com/MarlBurroW/sillage/graphs/contributors">{t('about.contributors.all')}</ExternalAnchor>
        </div>
      </SettingsGroup>

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t('about.confirm.title', { version: info?.latest ?? '' })}
        confirmLabel={t('about.confirm.action')}
        onConfirm={startNow}
        busy={startUpdate.isPending}
      >
        <p>{t('about.confirm.body')}</p>
        {status?.workingSessions ? (
          <p className="font-medium text-ink" data-update-working>{t(status.workingSessions === 1 ? 'about.confirm.working.one' : 'about.confirm.working.many', { count: status.workingSessions })}</p>
        ) : null}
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

/** A link leaving Sillage, with the mark that says so. */
function ExternalAnchor({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="inline-flex min-h-11 w-fit items-center gap-2 text-accent hover:underline md:min-h-8">
      {children}<ExternalLink size={13} aria-hidden="true" />
    </a>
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
  // One automatic check per visit, so the screen is not stuck on a stale launch check, nor on
  // a ready update older than a release that came out since it was downloaded.
  const checkedRef = useRef(false)
  const readyVersion = state?.status === 'ready' ? state.version : null
  useEffect(() => {
    if (checkedRef.current || !serverLatest) return
    if (status !== 'idle' && !(readyVersion && compareVersions(serverLatest, readyVersion) > 0)) return
    checkedRef.current = true
    void desktop.check()
  }, [desktop, serverLatest, status, readyVersion])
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
