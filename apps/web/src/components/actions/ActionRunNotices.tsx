import { CircleCheck, CircleSlash, CircleX, ExternalLink, ScrollText, SquareTerminal } from 'lucide-react'
import { useEffect } from 'react'
import { useMatch } from 'react-router-dom'
import { actionView, markRunAnnounced, unwatchRun, useActions, useRunAction, useWatchedRuns } from '../../lib/actions'
import { useTranslate, type MessageKey } from '../../lib/i18n'
import { showTerminal } from '../../lib/panel'
import { useJump } from '../../lib/phone-nav'
import { projectViewOf, projectViewPath } from '../../lib/project-view'
import { dismissToast, pushToast, type ActionRunNotice } from '../../lib/toasts'
import { leaveWith, ToastFrame } from '../ToastFrame'
import { Button, buttonClass } from '../ui'
import { formatDuration } from '../../lib/format'

/** A service still up after this long started as intended: stop following it. */
const SERVICE_WATCH_MS = 60_000
/** Long enough to reach for the link, short enough not to linger over the page it opened. */
const STARTED_TTL_MS = 15_000
/** A success needs nothing from the reader. */
const SUCCESS_TTL_MS = 6_000
/** Durations come from polling, a couple of seconds off: below this they would mislead. */
const SHOWN_DURATION_MS = 5_000

/**
 * Reports how the runs this tab launched ended (`useRunAction` follows them). Launching no longer
 * opens the panel, so the end of a task behind a closed panel has to be told: success briefly,
 * failure until dismissed, each with its output one click away.
 */
export function ActionRunNotices() {
  const runs = useWatchedRuns()
  const { data: actions, dataUpdatedAt } = useActions()

  useEffect(() => {
    if (!actions || runs.length === 0) return
    const now = Date.now()
    for (const run of runs) {
      // A list fetched before the launch does not know its terminal yet.
      if (dataUpdatedAt < run.startedAt) continue
      const action = actions.find((candidate) => candidate.id === run.actionId)
      if (!action) {
        unwatchRun(run.actionId)
        continue
      }
      const base = { kind: 'actionRun', actionId: action.id, projectId: action.projectId, label: action.label, durationMs: now - run.startedAt } as const
      // A service has started once it listens: its address is then worth offering, saving a trip to
      // the Actions menu. A fixed address is known from the launch, before the server answers or
      // fails, so only a found port counts. The watch goes on: a crash in the first minute replaces
      // this notice with its failure.
      const href = action.kind === 'service' && !run.announced ? actionView(action).href : null
      if (href && (action.service?.ports ?? action.lastRun?.ports ?? []).length > 0) {
        markRunAnnounced(run.actionId)
        pushToast({ ...base, outcome: 'serviceStarted', href, exitCode: null, terminalId: run.terminalId ?? action.lastRun?.terminalId ?? null }, { ttlMs: STARTED_TTL_MS })
      }

      if (run.terminalId) {
        const last = action.lastRun
        // Closed or replaced elsewhere: nothing left to report on.
        if (!last || last.terminalId !== run.terminalId) {
          unwatchRun(run.actionId)
          continue
        }
        if (last.alive) {
          // A service without systemd runs in a terminal; staying up is what it should do.
          if (action.kind === 'service' && now - run.startedAt > SERVICE_WATCH_MS) unwatchRun(run.actionId)
          continue
        }
        unwatchRun(run.actionId)
        const outcome: ActionRunNotice['outcome'] =
          last.exitCode === null ? 'interrupted' : action.kind === 'service' ? (last.exitCode === 0 ? 'serviceStopped' : 'serviceFailed') : last.exitCode === 0 ? 'succeeded' : 'failed'
        pushToast(
          { ...base, outcome, exitCode: last.exitCode, terminalId: last.terminalId },
          outcome === 'succeeded' ? { ttlMs: SUCCESS_TTL_MS } : undefined,
        )
        continue
      }

      const state = action.service?.state
      if (state === 'failed' || state === 'inactive') {
        unwatchRun(run.actionId)
        pushToast({ ...base, outcome: state === 'failed' ? 'serviceFailed' : 'serviceStopped', exitCode: null, terminalId: null })
      } else if (!state || now - run.startedAt > SERVICE_WATCH_MS) {
        unwatchRun(run.actionId)
      }
    }
  }, [actions, dataUpdatedAt, runs])

  return null
}

const TITLES: Record<ActionRunNotice['outcome'], MessageKey> = {
  succeeded: 'actions.notice.succeeded',
  failed: 'actions.notice.failed',
  interrupted: 'actions.notice.interrupted',
  serviceFailed: 'actions.notice.serviceFailed',
  serviceStopped: 'actions.notice.serviceStopped',
  serviceStarted: 'actions.notice.serviceStarted',
}

/** Toast for an action run's end, in the shape of the other toasts. */
export function ActionRunToast({ id, notice }: { id: string; notice: ActionRunNotice }) {
  const t = useTranslate()
  const navigate = useJump()
  const projectRoute = useMatch('/p/:projectId/*')
  const { data: actions } = useActions()
  const { mutate: run } = useRunAction()
  const ok = notice.outcome === 'succeeded' || notice.outcome === 'serviceStarted'
  const stopped = notice.outcome === 'interrupted' || notice.outcome === 'serviceStopped'
  const outputLabel = t(notice.remote || notice.terminalId ? 'actions.notice.output' : 'actions.notice.logs')

  const open = () => leaveWith(id, () => {
    if (notice.remote) {
      navigate(notice.remote.path)
      return
    }
    // The panel shows the current project's terminals.
    if (projectRoute?.params.projectId !== notice.projectId) {
      navigate(projectViewPath(notice.projectId, projectViewOf(notice.projectId)))
    }
    if (notice.terminalId) {
      showTerminal(notice.terminalId)
      return
    }
    const action = actions?.find((candidate) => candidate.id === notice.actionId)
    if (action) run({ action, op: 'logs' })
  })

  const address = notice.href ? (
    <a
      href={notice.href}
      target="_blank"
      rel="noreferrer"
      onClick={() => dismissToast(id)}
      className="sg-primary inline-flex h-11 min-w-0 items-center justify-center gap-1.5 rounded-md px-3 text-sm font-medium whitespace-nowrap md:h-9 pointer-coarse:h-11"
    >
      <ExternalLink size={14} className="shrink-0" />
      <span className="truncate">{t('actions.notice.openApp')}</span>
    </a>
  ) : null

  return (
    <ToastFrame
      id={id}
      tone={ok ? 'positive' : stopped ? 'neutral' : 'critical'}
      icon={ok ? <CircleCheck size={18} /> : stopped ? <CircleSlash size={18} /> : <CircleX size={18} />}
      title={t(TITLES[notice.outcome], { code: notice.exitCode ?? '' })}
      headline={notice.remote ? notice.remote.device + ' · ' + notice.label : notice.label}
      detail={notice.durationMs >= SHOWN_DURATION_MS
        ? t('actions.notice.after', { duration: formatDuration(Math.round(notice.durationMs / 1000) * 1000) })
        : null}
      open={{ label: outputLabel, run: open }}
      answers={address}
    >
      <div className="desk-toast-keys">
        {notice.href ? (
          <a href={notice.href} target="_blank" rel="noreferrer" onClick={() => dismissToast(id)} className={buttonClass({ size: 'low' })}>
            <ExternalLink size={14} aria-hidden />
            {t('actions.notice.openApp')}
          </a>
        ) : null}
        <Button
          size="low"
          variant={ok || notice.href ? 'ghost' : 'secondary'}
          icon={notice.remote || notice.terminalId ? <SquareTerminal size={14} /> : <ScrollText size={14} />}
          onClick={open}
        >
          {outputLabel}
        </Button>
      </div>
    </ToastFrame>
  )
}
