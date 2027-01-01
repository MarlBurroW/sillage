import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { MachinePreview, PreviewOpenDto } from '@sillage/protocol'
import { ExternalLink, MonitorPlay, RefreshCw, RotateCw, Server, SquareDashedMousePointer, SquareTerminal } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api, ApiRequestError } from '../../lib/api'
import { describePicked, useElementPicker } from '../../lib/element-picker'
import { openPreviewTab } from '../../lib/previews'
import { useTranslate } from '../../lib/i18n'
import { callMachine } from '../../lib/machines'
import type { RemotePanelState } from '../../lib/remote-file-space'
import { Banner, Button, IconButton, Select, StateTile } from '../ui'

type Props = RemotePanelState & {
  port: { port: number; path: string } | null
  picked?: string; onPick: (identity: string) => void
}

export default function RemotePreview({ scope, port: target, insert, tabs, choose, picked, onPick }: Props) {
  const t = useTranslate()
  const client = useQueryClient()
  const { linkId, projectId, sessionId } = scope
  const read = useQuery({
    queryKey: ['machines', 'preview', linkId, scope],
    queryFn: ({ signal }) => callMachine(client, linkId, { action: 'preview', projectId, sessionId: sessionId! }, signal),
    refetchInterval: 10_000, retry: false, gcTime: 0,
  })
  const items = read.data?.items ?? []
  const current = picked ? items.find(row => row.identity === picked) : target ? items.find(row => row.port === target.port) : items[0]
  // Keep the first choice by identity. If the service stops, a different
  // application on the same port must not silently replace it.
  useEffect(() => {
    if (!picked && current) onPick(current.identity)
  }, [picked, current, onPick])
  const label = (item: MachinePreview) => item.label ? item.label + ' · ' + item.port :
    t(item.from === 'terminal' ? 'machines.workspace.previewSource' : 'machines.workspace.previewSession', { port: item.port })
  const start = (item: MachinePreview) => api.post<PreviewOpenDto>('/api/machines/links/' + linkId + '/preview', {
    projectId, sessionId, identity: item.identity, ...(target?.port === item.port ? { path: target.path } : {}),
  })
  const separate = useMutation({
    mutationFn: (item: MachinePreview) => openPreviewTab(() => start(item)), retry: false, gcTime: 0,
  })
  const [reload, refresh] = useState(0)
  const frame = useRef<HTMLIFrameElement>(null)
  const opened = useQuery({
    queryKey: ['machines', 'preview-frame', linkId, scope, current?.identity, target?.path, reload],
    queryFn: () => start(current!), enabled: !!current, retry: false, gcTime: 0, staleTime: 0,
    refetchOnMount: 'always', refetchOnWindowFocus: false, refetchOnReconnect: false,
  })
  const page = opened.data
  const picker = useElementPicker({
    frame, origin: page ? new URL(page.address).origin : null, page: page?.url,
    onPicked: element => {
      if (!current) return
      const heading = t('preview.pick.message', { port: current.port, path: element.path, tag: element.tag })
      insert?.(describePicked(element, heading, t))
    },
  })
  return <>
    <div className="flex min-h-11 shrink-0 items-center gap-1 border-b border-line px-2 py-1 phone:py-2">
      <div className="min-w-0 flex-1">
        {items.length > 0 && <Select value={current?.identity ?? ''} placeholder={t('preview.port')}
          onChange={onPick} options={items.map(item => ({ value: item.identity, label: label(item) }))} />}
      </div>
      {current && <>
        {insert && picker.pickable && <IconButton label={t(picker.picking ? 'preview.pick.stop' : 'preview.pick')}
          aria-pressed={picker.picking} onClick={picker.toggle}><SquareDashedMousePointer size={16} /></IconButton>}
        <IconButton label={t('preview.reload')} onClick={() => refresh(value => value + 1)}><RotateCw size={16} /></IconButton>
        <IconButton label={t('preview.openTab')} disabled={separate.isPending} onClick={() => separate.mutate(current)}>
          <ExternalLink size={16} />
        </IconButton>
      </>}
      <IconButton label={t('machines.files.refresh')} disabled={read.isFetching} onClick={() => void read.refetch()}>
        <RefreshCw size={16} className={read.isFetching ? 'motion-safe:animate-spin' : undefined} />
      </IconButton>
    </div>
    {read.error && <Banner tone="caution">{read.error.message}</Banner>}
    {separate.error && <Banner tone="caution">{separate.error.message}</Banner>}
    {picker.picking && <Banner tone="info">{t('preview.pick.banner')}</Banner>}
    {read.isPending ? <Loading /> : current
      ? opened.error ? <div className="flex flex-1 flex-col items-center justify-center gap-2 p-4">
          <StateTile icon={<MonitorPlay />} title={opened.error instanceof ApiRequestError && opened.error.code === 'previews_unconfigured'
            ? t('preview.unconfigured.member') : t('preview.openFailed', { port: current.port })} />
          <Button size="sm" onClick={() => void opened.refetch()}>{t('preview.retry')}</Button>
        </div>
        : page ? <iframe key={page.url} ref={frame} data-preview-frame title={t('preview.frame', { port: current.port })} src={page.url}
            className="min-h-0 w-full flex-1 border-0 bg-white" referrerPolicy="no-referrer"
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals allow-downloads" />
          : <Loading />
      : !read.error && <div className="flex flex-1 flex-col items-center justify-center gap-3 p-4">
        <StateTile title={picked ? t('error.preview_target_gone') : target ? t('machines.workspace.previewMissing', { port: target.port })
          : t('preview.empty.title')} icon={<MonitorPlay size={22} />} />
        {!read.data?.discovery && <span className="text-sm text-ink-soft">{t('machines.workspace.previewTerm')}</span>}
        {!items.length && tabs.includes('terminals') && <Button size="sm" variant="ghost" onClick={() => choose('terminals')}>
          <SquareTerminal size={16} />{t('notifications.terminal.open')}
        </Button>}
        {items.map(item => <Button key={item.identity} variant="ghost" size="sm" onClick={() => onPick(item.identity)}>
          <Server size={16} />{label(item)}
        </Button>)}
      </div>}
  </>
}

function Loading() {
  const t = useTranslate()
  return <div role="status" className="p-3 text-sm text-ink-soft">{t('preview.loading')}</div>
}
