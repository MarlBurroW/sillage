import type { MachineProjectAction } from '@sillage/protocol'
import { ArrowLeft, ChevronRight, Play, RefreshCw, Square, Zap } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { actionView, describeActionState } from '../../lib/actions'
import { useTranslate } from '../../lib/i18n'
import { useMachineOutput, type useProjectActions } from '../../lib/machine-actions'
import { useNow } from '../../lib/now'
import { useRovingFocus } from '../../lib/roving-focus'
import { usePhoneLayout } from '../../lib/viewport'
import { ActionSummary } from '../actions/ActionList'
import { CopyButton } from '../chat/CopyButton'
import { ToolBones } from '../panel/ToolLine'
import { Banner, IconButton, StateTile } from '../ui'

type Actions = NonNullable<ReturnType<typeof useProjectActions>>

function Run({ actions, row }: { actions: Actions; row: MachineProjectAction }) {
  const t = useTranslate()
  const { primary } = actionView(row)
  if (primary !== 'run' && primary !== 'stop') return null
  return <IconButton size="sm" label={t(primary === 'run' ? 'actions.run' : 'actions.stop') + ' · ' + row.label}
    disabled={actions.pending} onClick={() => actions.run(row, primary)}>
    {primary === 'run' ? <Play size={16} /> : <Square size={16} />}
  </IconButton>
}

export default function RemoteActions({ actions }: { actions: Actions }) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const focus = useRovingFocus<HTMLDivElement>({ rows: '.tool-line' })
  useNow()
  const { list, rows, selected } = actions
  const current = rows.find(row => row.id === selected)
  return <>
    <div className="flex shrink-0 items-center gap-2 border-b border-line px-3 py-1.5 text-sm">
      {selected && !phone ? <IconButton label={t('common.back')} onClick={actions.back}><ArrowLeft size={16} /></IconButton> : null}
      <bdi className="min-w-0 flex-1 truncate font-medium">{current?.label ?? t('machines.actions.all')}</bdi>
      {current && <Run row={current} actions={actions} />}
      {!current && <IconButton label={t('machines.files.refresh')} disabled={list.isFetching} onClick={() => void list.refetch()}>
        <RefreshCw size={16} className={list.isFetching ? 'motion-safe:animate-spin' : undefined} />
      </IconButton>}
    </div>
    {list.error ? <Banner tone="critical">{list.error.message}</Banner>
      : list.isPending ? <ToolBones rows={3} label={t('machines.loading')} />
      : current ? <Output key={current.id} actions={actions} row={current} />
      : selected ? <Banner tone="caution">{t('machines.actions.changed')}</Banner>
      : !rows.length ? <StateTile title={t('actions.empty.title')} icon={<Zap size={20} />} />
      : <div ref={focus} role="list" className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {rows.map(row => <ActionSummary key={row.id} action={row} onOpen={() => actions.open(row.id)}
          detail={row.status === 'proposed' ? t('machines.actions.review', { name: actions.device }) : undefined}
          ends={<>
            <Run row={row} actions={actions} />
            <IconButton size="sm" label={t('actions.showOutput') + ' · ' + row.label} onClick={() => actions.open(row.id)}>
              <ChevronRight size={16} />
            </IconButton>
          </>} />)}
      </div>}
  </>
}

function Output({ actions, row }: { actions: Actions; row: MachineProjectAction }) {
  const t = useTranslate()
  const { live } = actionView(row)
  const { data, error, isFetching, refetch } = useMachineOutput(actions.scope, actions.device, row.id, live)
  const screen = useRef<HTMLPreElement>(null)
  const following = useRef(true)
  // A task keeps its terminal id and revision at exit. Fetch the last
  // lines now, before switching to the slower poll for an idle command.
  const snapshot = row.revision + (live ? ':live' : ':ended')
  const previous = useRef(snapshot)
  useEffect(() => {
    if (previous.current !== snapshot) {
      previous.current = snapshot
      void refetch()
    }
  }, [refetch, snapshot])
  useEffect(() => {
    const node = screen.current
    if (node && following.current) node.scrollTop = node.scrollHeight
  }, [data?.text])
  return <>
    <div className="max-h-[35%] shrink-0 overflow-y-auto border-b border-line px-3 py-2 text-sm">
      {row.description && <p className="mb-1 wrap-anywhere">{row.description}</p>}
      <code className="block text-xs whitespace-pre-wrap wrap-anywhere">{row.subdir && row.subdir + '/ · '}{row.command}</code>
      <p className="mt-1 text-xs text-ink-soft" role="status">{row.status === 'proposed'
        ? t('machines.actions.review', { name: actions.device }) : describeActionState(row, t)}</p>
    </div>
    <div className="flex shrink-0 items-center gap-1 px-3 py-1 text-xs text-ink-soft">
      <span className="min-w-0 flex-1 truncate">{t(data?.truncated ? 'machines.actions.tail' : 'machines.actions.latest')}</span>
      {!error && data?.text && <CopyButton bare text={data.text} label={t('common.copy')} />}
      <IconButton label={t('machines.files.refresh')} disabled={isFetching} onClick={() => void refetch()}>
        <RefreshCw size={16} className={isFetching ? 'motion-safe:animate-spin' : undefined} />
      </IconButton>
    </div>
    {error ? <Banner tone="critical">{error.message}</Banner>
      : !data ? <ToolBones rows={3} label={t('machines.loading')} />
      : !data.text ? <StateTile title={t('machines.actions.empty')} />
      : <pre data-action-output="" ref={screen} tabIndex={0} aria-label={t('machines.actions.latest')}
        className="min-h-0 flex-1 overflow-auto overscroll-contain bg-sunken p-3 font-mono text-xs whitespace-pre-wrap wrap-anywhere"
        onScroll={({ currentTarget: node }) => { following.current = node.scrollHeight - node.clientHeight - node.scrollTop < 24 }}>{data.text}</pre>}
  </>
}
