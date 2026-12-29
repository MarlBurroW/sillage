import { compareVersions, type BuiltinAgent, type DesktopUpdateUnsupportedReason, type UpdatePhase } from '@sillage/protocol'
import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useAgentAvailability } from '../../lib/agents'
import { api } from '../../lib/api'
import { useDesktopUpdate, type DesktopUpdates } from '../../lib/desktop-updates'
import type { MessageKey } from '../../lib/i18n'
import { useCurrentUser } from '../../lib/session'
import { useProjectContributors, useRefreshVersionInfo, useStartUpdate, useUpdateStatus, useVersionInfo } from '../../lib/system'
import { useStartWelcome, useWelcomeAgents } from '../../lib/welcome'

export const PHASE_LABEL_KEYS: Record<UpdatePhase, MessageKey> = {
  idle: 'about.update.phase.idle',
  downloading: 'about.update.phase.downloading',
  extracting: 'about.update.phase.extracting',
  switching: 'about.update.phase.switching',
  restarting: 'about.update.phase.restarting',
  failed: 'about.update.phase.failed',
}

export const UNSUPPORTED_KEYS: Record<DesktopUpdateUnsupportedReason, MessageKey> = {
  development: 'about.desktop.unsupported.development',
  package: 'about.desktop.unsupported.package',
  location: 'about.desktop.unsupported.location',
}

/**
 * The Windows app installs from here only, behind a visible installer and without a
 * password: a silent installation on quit left a closed app with no sign of the work.
 */
export const WINDOWS_APP = window.sillageDesktop?.window?.platform === 'win32'

/** The page « About » without its drawing: which version runs, what waits, how this installation updates itself, and where that stands. */
export function useAbout() {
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

  const welcomeAgents = useWelcomeAgents()
  // The list of CLIs behind them, for its state: « none installed » is only true once it was read.
  const clis = useAgentAvailability()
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
  const check = () => {
    refresh.mutate()
    void desktop?.check()
  }
  const exportDiagnostics = () => {
    setDiagnosticError(false)
    setExportingDiagnostics(true)
    void window.sillageDesktop?.diagnostics?.export().catch(() => setDiagnosticError(true)).finally(() => setExportingDiagnostics(false))
  }

  return {
    contributors, info, refresh, check, startUpdate, startNow, diagnosticError, exportingDiagnostics, exportDiagnostics, confirming, setConfirming, confirmingDesktop, setConfirmingDesktop,
    tracking, status, updating, isAdmin, desktop, desktopState, desktopProblem, desktopVersion, welcomeAgents, clis, welcomeAgent, setWelcomeAgent, startWelcome,
  }
}

/** Whether this visit already asked the app for a version the server knows and it does not. `desktop` null: nothing to ask. */
export function useFreshDesktopUpdate(desktop: DesktopUpdates | null, serverLatest: string | null) {
  const state = desktop?.state
  const status = state?.status
  // One automatic check per visit, so the screen is not stuck on a stale launch check, nor on
  // a ready update older than a release that came out since it was downloaded.
  const checkedRef = useRef(false)
  const readyVersion = state?.status === 'ready' ? state.version : null
  useEffect(() => {
    if (!desktop || checkedRef.current || !serverLatest) return
    if (status !== 'idle' && !(readyVersion && compareVersions(serverLatest, readyVersion) > 0)) return
    checkedRef.current = true
    void desktop.check()
  }, [desktop, serverLatest, status, readyVersion])
  return checkedRef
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
