import type { MachineProjectAction, ProjectActionDto } from '@sillage/protocol'
import { Eye, Play, Plus, ScrollText, Settings2, Square, SquareTerminal } from 'lucide-react'
import { useEffect, type ReactElement } from 'react'
import { actionView, useActions, useRunAction } from '../../lib/actions'
import { useTranslate } from '../../lib/i18n'
import { setPanelOpen, setPanelTab, showTerminal } from '../../lib/panel'
import { pushToast } from '../../lib/toasts'
import { Menu, MenuItem, MenuSeparator, cx } from '../ui'
import { useActionDialogs } from './ActionList'

/**
 * The project's actions from a key of a page's bar, without going to the panel. `trigger` is that
 * key, which the bar draws itself (`BarKey.wrap`).
 */
export function ActionsLauncher({ projectId, conversationId, trigger }: {
  projectId: string
  conversationId?: string
  trigger: ReactElement
}) {
  const t = useTranslate()
  const { data } = useActions()
  // Beside the menu: they would close with it.
  const { handlers, create, dialogs, failure } = useActionDialogs(projectId)
  const actions = (data ?? []).filter((action) => action.projectId === projectId)
  // The window is gone by the time it answers: what it could not do is said on its own.
  useEffect(() => {
    if (failure) pushToast({ kind: 'said', about: `actions:${projectId}`, text: failure.message }, { ttlMs: 6000 })
  }, [failure, projectId])

  return (
    <>
      <Menu trigger={trigger} align="end">
        {actions.map((action) => <LaunchItem key={action.id} action={action} conversationId={conversationId} onReview={handlers.onReview} />)}
        {actions.length > 0 ? <>
          <MenuSeparator />
          <MenuItem icon={<Settings2 size={16} />} onSelect={() => { setPanelTab('actions'); setPanelOpen(true) }}>{t('actions.launcher.manage')}</MenuItem>
        </> : <MenuItem icon={<Plus size={16} />} onSelect={create}>{t('actions.new')}</MenuItem>}
      </Menu>
      {dialogs}
    </>
  )
}

const ITEM_ICONS = { review: <Eye size={16} />, run: <Play size={16} />, stop: <ScrollText size={16} />, output: <SquareTerminal size={16} /> } as const

/**
 * One press starts an action, shows what one that runs says, or opens a proposal to read. It never
 * stops anything: whoever presses the name of a service at work may only want to see it. Stopping has
 * a line of its own under it, which says so.
 */
function LaunchItem({ action, conversationId, onReview }: { action: ProjectActionDto; conversationId?: string; onReview: (action: ProjectActionDto) => void }) {
  const run = useRunAction()
  const view = actionView(action)
  // The menu is gone by the time it answers: what it could not do is said on its own.
  const ask = (op: 'run' | 'stop' | 'logs') => run.mutate({ action, op, conversationId }, {
    onError: (error) => pushToast({ kind: 'said', about: `action:${action.id}`, text: `${action.label} : ${error.message}` }, { ttlMs: 6000 }),
  })
  return <ActionChoice action={action} onStop={() => ask('stop')} onSelect={() => {
    if (view.primary === 'review') onReview(action)
    else if (view.primary === 'run') ask('run')
    // A service of systemd has a journal; anything else runs in a terminal.
    else if (action.service) ask('logs')
    else if (action.lastRun) showTerminal(action.lastRun.terminalId)
  }} />
}

export function ActionChoice({ action, onSelect, onStop, disabled }: {
  action: ProjectActionDto | MachineProjectAction; onSelect: () => void; onStop: () => void; disabled?: boolean
}) {
  const t = useTranslate()
  const view = actionView(action)
  const state = action.status === 'proposed' ? ['actions.badge.proposed', 'text-caution'] as const : view.live ? ['actions.badge.running', 'text-accent'] as const : view.failed ? ['actions.badge.failed', 'text-critical'] as const : null
  return (
    <>
      <MenuItem icon={ITEM_ICONS[view.primary]} disabled={disabled} onSelect={onSelect}>
        <span className="min-w-0 truncate">{action.label}</span>
        {state ? <span className={cx('ml-auto pl-6 text-xs', state[1])}>{t(state[0])}</span> : null}
      </MenuItem>
      {view.primary === 'stop' ? <MenuItem icon={<Square size={16} />} disabled={disabled} onSelect={onStop}><span className="min-w-0 truncate">{t('actions.stopNamed', { label: action.label })}</span></MenuItem> : null}
    </>
  )
}
