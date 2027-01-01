import { MAX_TERMINALS_PER_PROJECT, type MachineAction, type MachineTerminalResult } from '@sillage/protocol'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { MessageSquareQuote, Plus, RefreshCw, Search, SquareTerminal, X } from 'lucide-react'
import { useRef, useState } from 'react'
import { useTranslate } from '../../lib/i18n'
import { callMachine } from '../../lib/machines'
import type { RemotePanelState } from '../../lib/remote-file-space'
import { TerminalView, type TerminalViewHandle } from '../panel/TerminalView'
import { Banner, Button, ConfirmDialog, IconButton, Select, StateTile } from '../ui'

type Request = Extract<MachineAction, { action: 'terminal' }>['request']
type Item = Extract<MachineTerminalResult, { kind: 'terminals' }>['items'][number]

export default function RemoteTerminals({ scope, device, visible, preview, insert, picked, onPick }: RemotePanelState & {
  picked?: string; onPick: (id: string) => void
  visible: boolean; preview?: (port: number, path: string) => void
}) {
  const t = useTranslate()
  const client = useQueryClient()
  const { linkId, ...location } = scope
  const key = ['machines', 'terminals', linkId, scope]
  const [closing, confirm] = useState<Item | null>(null)
  const [search, setSearch] = useState<HTMLDivElement | null>(null)
  const [selection, selected] = useState(false)
  const view = useRef<TerminalViewHandle>(null)
  const operate = async (request: Request, signal?: AbortSignal) => {
    const { result } = await callMachine(client, linkId, { action: 'terminal', ...location, request }, signal)
    if (result.kind === 'error') throw new Error(result.code === 'limit' ? t('terminal.max', { max: MAX_TERMINALS_PER_PROJECT })
      : t(result.code === 'missing' ? 'terminal.view.gone' : 'terminal.unavailable'))
    return result
  }
  const read = useQuery({
    queryKey: key, queryFn: ({ signal }) => operate({ kind: 'list' }, signal), retry: false, staleTime: 0, gcTime: 30_000,
  })
  const mutate = useMutation({
    mutationFn: (command: Request) => operate(command), retry: false, gcTime: 0,
    onSuccess: async result => {
      await client.cancelQueries({ queryKey: key })
      client.setQueryData(key, result)
      if (result.opened) onPick(result.opened)
    },
    onError: () => { void read.refetch() },
    onSettled: () => confirm(null),
  })
  const items = read.data?.items ?? []
  const active = items.find(row => row.id === picked) ?? items.at(-1)
  const busy = read.isFetching || mutate.isPending
  const start = () => mutate.mutate({ kind: 'open' })
  const error = mutate.error ?? read.error
  return <>
    <div className="flex min-h-11 shrink-0 items-center gap-1 border-b border-line px-2 py-1 phone:py-2">
      <div className="min-w-0 flex-1">
        {active && <Select placeholder={t('panel.tab.terminals')} value={active.id} onChange={onPick}
          options={items.map(item => ({ value: item.id, label: item.title, hint: t(item.alive ? 'terminal.tab.shellAlive' : 'terminal.tab.shellDone') }))} />}
      </div>
      {active && insert && selection && <IconButton label={t('terminal.sendSelection')} onClick={() => view.current?.sendSelection()}>
        <MessageSquareQuote size={16} />
      </IconButton>}
      {active && <IconButton label={t('terminal.search.open')} onClick={() => view.current?.search()}><Search size={16} /></IconButton>}
      <IconButton label={t('machines.files.refresh')} disabled={busy} onClick={() => { mutate.reset(); void read.refetch() }}>
        <RefreshCw size={16} className={busy ? 'motion-safe:animate-spin' : undefined} />
      </IconButton>
      {active && <>
        <IconButton label={t('terminal.new')} disabled={busy} onClick={start}><Plus size={16} /></IconButton>
        <IconButton label={t('terminal.tab.close', { title: active.title })} disabled={busy} onClick={() => confirm(active)}><X size={16} /></IconButton>
      </>}
    </div>
    {error && <Banner tone="caution">{error.message}</Banner>}
    <div ref={setSearch} className="flex shrink-0 items-center gap-1 px-2 empty:hidden" />
    {active ? <div className="min-h-0 min-w-0 flex-1">
      <TerminalView ref={view} key={active.id} projectId={scope.projectId!} terminalId={active.id} visible={visible}
        machine={{ linkId, preview, insert }} searchPlace={search} takesKeys onState={state => selected(state.selection)}
        onEnded={() => { void read.refetch() }} />
    </div> : read.isPending ? <div role="status" className="p-3 text-sm text-ink-soft">{t('terminal.loading')}</div>
      : !read.error && <div className="flex flex-1 flex-col items-center justify-center gap-2 p-4">
        <StateTile title={t('terminal.empty.title')} icon={<SquareTerminal size={20} />} />
        <Button size="sm" onClick={start} busy={mutate.isPending} disabled={busy}><Plus size={16} />{t('terminal.new')}</Button>
      </div>}
    {closing && <ConfirmDialog open onOpenChange={() => confirm(null)} title={t('terminal.close.title', { title: closing.title })}
      confirmLabel={t('terminal.close.confirm')} tone="critical" busy={mutate.isPending}
      onConfirm={() => mutate.mutate({ kind: 'close', id: closing.id })}>
      <bdi>{device}</bdi>
      {closing.alive && <p>{t('terminal.close.running')}</p>}
    </ConfirmDialog>}
  </>
}
