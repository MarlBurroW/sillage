import { Copy, Crosshair, Ellipsis, ExternalLink, MonitorPlay, MousePointerClick, RefreshCw, RotateCw, Server, Share2, Square, SquareDashedMousePointer } from 'lucide-react'
import { prefillComposer, useComposerAvailable } from '../../lib/composer-ref'
import { describePicked, useElementPicker } from '../../lib/element-picker'
import { copyText } from '../../lib/clipboard'
import { copyAndSay } from '../../lib/copy-said'
import { PreviewShareDialog } from './PreviewShareDialog'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import type { PreviewTargetDto } from '@sillage/protocol'
import { PREVIEWS_DOCS_URL, useOpenPreview, useOpenPreviewInTab, usePreviews, useStopPreview } from '../../lib/previews'
import { setPanelTab, usePanelPreviewRequest } from '../../lib/panel'
import { useTranslate } from '../../lib/i18n'
import { useCurrentUser } from '../../lib/session'
import { fieldAttributes } from '../../lib/field-kind'
import { PanelEmptyState } from '../panel/PanelEmptyState'
import { PanelPage, usePhonePanel } from '../phone/PanelPage'
import { FormDialog } from '../settings/SettingsKit'
import { Banner, Button, buttonClass, EmptyState, Field, IconButton, LoadFailed, Menu, MenuChoices, MenuItem, MenuSeparator, PageNotice, PageStrip, ScreenButton, Select, StateTile, StripButton, StripSpace } from '../ui'

/** Ports of this project's dev servers, the conversation's own first; without a project, its own alone. */
export function projectTargets(targets: PreviewTargetDto[], projectId: string | null, conversationId: string | undefined): PreviewTargetDto[] {
  return targets
    .filter((target) => projectId ? target.projectId === projectId : conversationId !== undefined && target.conversationId === conversationId)
    .sort((a, b) => Number(b.conversationId === conversationId) - Number(a.conversationId === conversationId) || a.port - b.port)
}

/** What both forms of the tool show and do: the server chosen, its page once signed in, and what acts on them. */
function usePreviewPane({ projectId, conversationId }: { projectId: string | null; conversationId?: string }) {
  const t = useTranslate()
  const query = usePreviews()
  const { data } = query
  const open = useOpenPreview()
  const openTab = useOpenPreviewInTab()
  const targets = projectTargets(data?.targets ?? [], projectId, conversationId)
  const [port, setPort] = useState<number | null>(null)
  // A port asked from the thread wins over the current choice, each time it is asked.
  const requested = usePanelPreviewRequest()
  useEffect(() => { if (requested !== null) setPort(requested.port) }, [requested])
  const [reloads, setReloads] = useState(0)
  const stop = useStopPreview()

  const chosen = port ?? targets[0]?.port ?? null
  const target = targets.find((entry) => entry.port === chosen)
  // The page asked for on this port (a terminal link's), else the one the agent points at, kept on
  // reload; the root for servers nobody described.
  const path = (requested && requested.port === chosen ? requested.path : null) ?? target?.path ?? null
  const { reset: forgetStop } = stop
  useEffect(() => { forgetStop() }, [chosen, forgetStop])

  // Sign in to the chosen port; reloading afterwards reuses the preview's own cookie. The frame
  // reads the mutation's state rather than a per-call callback, which a remount would drop.
  const ready = data !== undefined && data.mode !== 'unconfigured'
  const signIn = () => {
    if (chosen === null) return
    setReloads(0)
    open.mutate({ port: chosen, path })
  }
  useEffect(() => {
    if (ready) signIn()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chosen, ready, path])
  const opened = open.data && open.variables?.port === chosen ? open.data : null
  const frame = opened ? { url: reloads ? `${opened.address}${path?.slice(1) ?? ''}` : opened.url, address: opened.address, key: `${chosen}-${reloads}` } : null

  // Element picking talks to the page the proxy injected, on its own origin.
  const frameRef = useRef<HTMLIFrameElement>(null)
  const { pickable, picking, toggle: togglePicking } = useElementPicker({
    frame: frameRef,
    origin: frame ? new URL(frame.address).origin : null,
    page: frame?.key,
    onPicked: (picked) => prefillComposer(describePicked(picked, t('preview.pick.message', { port: chosen ?? 0, path: picked.path, tag: picked.tag }), t)),
  })

  return {
    query, targets, chosen, target, choose: setPort,
    frame, frameRef, openError: open.error, signIn,
    pickable, picking, togglePicking,
    reload: () => setReloads((count) => count + 1),
    /** The page as it is, in a tab of the browser. */
    openTab: { pending: openTab.pending, open: () => { if (chosen !== null) openTab.open(chosen, path) } },

    stopping: stop.isPending,
    stopError: stop.error,
    /** Back to the list's first server once stopped. Only for those the account may stop. */
    stop: target?.stopId ? () => stop.mutate(target, { onSuccess: () => setPort(null) }) : null,
    // Public demo links need the proxy: Desktop has no public address to hand out.
    shares: data?.mode === 'proxy',
    // No port discovery off Linux: one names the port oneself.
    byHand: data?.mode === 'direct',
  }
}
type Preview = ReturnType<typeof usePreviewPane>

/**
 * The project's dev server inside Sillage. On Server it loads through the preview host (its own
 * origin, signed in by the link); on Desktop straight from the loopback port.
 */
export function PreviewPane({ projectId, conversationId }: { projectId: string | null; conversationId?: string }) {
  const preview = usePreviewPane({ projectId, conversationId })
  const phone = usePhonePanel() !== null
  return phone ? <PhonePreview preview={preview} /> : <DeskPreview preview={preview} />
}

function targetName(target: PreviewTargetDto | undefined, port: number): string {
  return target?.title ?? target?.label ?? `:${port}`
}

function DeskPreview({ preview }: { preview: Preview }) {
  const t = useTranslate()
  const { data: me } = useCurrentUser()
  // On a project's own page, there is no message to add the element to.
  const composer = useComposerAvailable()
  const [sharing, setSharing] = useState(false)
  const [naming, setNaming] = useState(false)
  const { query, targets, chosen, target, frame, picking } = preview
  const title = t('panel.tab.preview')
  const named = naming ? <PortDialog onClose={() => setNaming(false)} onOpen={preview.choose} /> : null

  if (!query.data) return (
    <PanelPage title={title}>
      {query.isError ? <LoadFailed title={t('preview.failed')} error={query.error} icon={<MonitorPlay size={22} />} retry={query.refetch} /> : <PreviewWait />}
    </PanelPage>
  )
  if (query.data.mode === 'unconfigured') return (
    <PanelPage title={title}>
      <StateTile icon={<MonitorPlay size={22} />} title={t('preview.unconfigured.title')} text={t(me?.isAdmin ? 'preview.unconfigured.admin' : 'preview.unconfigured.member')}
        action={<span className="flex flex-wrap items-center justify-center gap-2">
          {me?.isAdmin ? <Link to="/settings/apercus" className={buttonClass({ size: 'sm', variant: 'secondary' })}>{t('preview.unconfigured.link')}</Link> : null}
          <a href={PREVIEWS_DOCS_URL} target="_blank" rel="noreferrer" className={buttonClass({ size: 'sm', variant: 'ghost' })}>{t('preview.unconfigured.docs')}</a>
        </span>} />
    </PanelPage>
  )
  if (chosen === null) return (
    <PanelPage title={title}>
      <StateTile icon={<MonitorPlay size={22} />} title={t('preview.empty.title')} text={t('preview.empty.description')}
        action={preview.byHand
          ? <Button size="sm" variant="secondary" onClick={() => setNaming(true)}>{t('preview.manual.choose')}</Button>
          : <Button size="sm" variant="secondary" onClick={() => setPanelTab('actions')}>{t('preview.empty.actions')}</Button>} />
      {named}
    </PanelPage>
  )

  // The port one named is not of the list: it stays in the menu as long as it is the one shown.
  const ports = [...targets.map((entry) => ({ value: String(entry.port), label: `${targetName(entry, entry.port)} · ${entry.port}`, hint: entry.conversationTitle ?? entry.command ?? undefined })),
    ...(target ? [] : [{ value: String(chosen), label: `:${chosen}` }])]
  return (
    <PanelPage title={title}>
      <div className="preview-body" onKeyDown={(event) => {
        if (event.key !== 'Escape' || !picking || event.defaultPrevented) return
        event.preventDefault()
        event.stopPropagation()
        preview.togglePicking()
      }}>
        <PageStrip label={title}>
          <Menu align="start" scrollable trigger={
            <StripButton icon={<Server />} label={t('preview.port')} value={target ? targetName(target, chosen) : t('preview.port')} detail={String(chosen)} on={false} opens data-preview-port={chosen} />
          }>
            <MenuChoices label={t('preview.port')} value={String(chosen)} onChange={(value) => preview.choose(Number(value))} options={ports} />
            {preview.byHand ? <><MenuSeparator /><MenuItem opensField onSelect={() => setNaming(true)}>{t('preview.manual.choose')}</MenuItem></> : null}
          </Menu>
          <StripSpace />
          {preview.pickable && composer ? (
            <IconButton label={t(picking ? 'preview.pick.stop' : 'preview.pick')} size="sm" aria-pressed={picking} onClick={preview.togglePicking}><SquareDashedMousePointer size={16} /></IconButton>
          ) : null}
          <IconButton label={t('preview.reload')} size="sm" aria-disabled={!frame || undefined} onClick={() => { if (frame) preview.reload() }}><RefreshCw size={16} /></IconButton>
          <IconButton label={t('preview.openTab')} size="sm" aria-disabled={preview.openTab.pending || undefined} onClick={() => { if (!preview.openTab.pending) preview.openTab.open() }}><ExternalLink size={16} /></IconButton>
          <Menu trigger={<IconButton label={t('toolbar.more')} size="sm"><Ellipsis size={16} /></IconButton>}>
            <MenuItem icon={<Copy size={16} />} disabled={!frame} hint={frame?.address.replace(/^https?:\/\/|\/$/g, '')} onSelect={() => { if (frame) copyAndSay(frame.address, t('preview.copied.said'), 'preview') }}>{t('preview.copy')}</MenuItem>
            {preview.shares ? <MenuItem icon={<Share2 size={16} />} onSelect={() => setSharing(true)}>{t('preview.share')}</MenuItem> : null}
            {preview.stop ? <><MenuSeparator /><MenuItem icon={<Square size={16} />} tone="critical" disabled={preview.stopping} onSelect={preview.stop}>{t('preview.stop')}</MenuItem></> : null}
          </Menu>
        </PageStrip>
        {picking ? <PageNotice tone="info" icon={<MousePointerClick size={16} aria-hidden="true" className="text-accent" />}>{t('preview.pick.banner')}</PageNotice> : null}
        {preview.stopError ? <PageNotice tone="critical">{preview.stopError.message}</PageNotice> : null}
        {preview.openError ? <LoadFailed title={t('preview.openFailed', { port: chosen })} error={preview.openError} icon={<MonitorPlay size={22} />} retry={async () => { preview.signIn() }} />
          : <div className="preview-frame">{frame ? <PreviewFrame preview={preview} port={chosen} /> : <PreviewWait />}</div>}
      </div>
      {sharing ? <PreviewShareDialog port={chosen} label={targetName(target, chosen)} onClose={() => setSharing(false)} /> : null}
      {named}
    </PanelPage>
  )
}

function PreviewWait() {
  return <p role="status" className="preview-wait">{useTranslate()('preview.loading')}</p>
}

/** The server's page. Its key changes with the port and with each reload: a page starts afresh. */
function PreviewFrame({ preview: { frame, frameRef }, port, className }: { preview: Preview; port: number; className?: string }) {
  const t = useTranslate()
  if (!frame) return null
  return (
    <iframe
      ref={frameRef}
      key={frame.key}
      data-preview-frame
      title={t('preview.frame', { port })}
      src={frame.url}
      className={className}
      // The app is the user's own code on its own origin: same-origin keeps its storage and
      // cookies working there, without reaching Sillage's.
      sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals allow-downloads"
    />
  )
}

/** A port of this computer named by hand. */
function PortDialog({ onClose, onOpen }: { onClose: () => void; onOpen: (port: number) => void }) {
  const t = useTranslate()
  const [value, setValue] = useState('')
  const port = readPort(value)
  return (
    <FormDialog open onOpenChange={(open) => { if (!open) onClose() }} title={t('preview.manual.choose')} submitLabel={t('preview.manual.open')} width="question" initialFocus="field"
      missing={port === null && { text: t('preview.manual.needsPort'), field: 'port' }}
      onSubmit={() => { if (port !== null) { onOpen(port); onClose() } }}>
      <Field label={t('preview.manual')} {...fieldAttributes('number')} name="port" placeholder="5173" value={value} onChange={(event) => setValue(event.target.value)} autoFocus />
    </FormDialog>
  )
}

function readPort(value: string): number | null {
  const port = Number(value)
  return Number.isInteger(port) && port >= 1 && port <= 65535 ? port : null
}

function PhonePreview({ preview }: { preview: Preview }) {
  const t = useTranslate()
  const { data: me } = useCurrentUser()
  const [manual, setManual] = useState('')
  const [sharing, setSharing] = useState(false)
  const { targets, chosen, target, frame, picking } = preview

  if (preview.query.data?.mode === 'unconfigured') {
    return (
      <PanelPage title={t('panel.tab.preview')}>
      <PanelEmptyState>
        <EmptyState icon={<MonitorPlay size={22} />} title={t('preview.unconfigured.title')} description={t(me?.isAdmin ? 'preview.unconfigured.admin' : 'preview.unconfigured.member')} />
        {me?.isAdmin ? <Link to="/settings/apercus" className="text-sm text-accent hover:underline">{t('preview.unconfigured.link')}</Link> : null}
        <a href={PREVIEWS_DOCS_URL} target="_blank" rel="noreferrer" className="text-sm text-accent hover:underline">{t('preview.unconfigured.docs')}</a>
      </PanelEmptyState>
      </PanelPage>
    )
  }

  if (chosen === null) {
    return (
      <PanelPage title={t('panel.tab.preview')}>
      <PanelEmptyState>
        <EmptyState icon={<MonitorPlay size={22} />} title={t('preview.empty.title')} description={t('preview.empty.description')} />
        {preview.byHand ? <ManualPort value={manual} onChange={setManual} onOpen={preview.choose} /> : null}
      </PanelEmptyState>
      </PanelPage>
    )
  }

  const choice = (
    <Select<string>
      className="min-w-0 flex-1"
      placeholder={t('preview.port')}
      value={String(chosen)}
      onChange={(value) => preview.choose(Number(value))}
      options={[...targets.map((target) => ({ value: String(target.port), label: `:${target.port} · ${target.title ?? target.label}`, hint: target.conversationTitle ?? target.command ?? undefined })),
        ...(targets.some((target) => target.port === chosen) ? [] : [{ value: String(chosen), label: `:${chosen}` }])]}
    />
  )

  return (
    <PanelPage title={t('panel.tab.preview')} detail={frame ? <span className="truncate font-mono">{frame.address}</span> : null}
      row={targets.length > 1 ? <div className="px-3 pb-2">{choice}</div> : null}
      actions={<>
        <ScreenButton label={t('preview.reload')} onClick={preview.reload}><RotateCw aria-hidden /></ScreenButton>
        <Menu trigger={<ScreenButton label={t('toolbar.more')}><Ellipsis aria-hidden /></ScreenButton>}>
          <MenuItem icon={<ExternalLink size={14} />} disabled={preview.openTab.pending} onSelect={preview.openTab.open}>{t('preview.openTab')}</MenuItem>
          <MenuItem icon={<Copy size={14} />} disabled={!frame} onSelect={() => { if (frame) void copyText(frame.address) }}>{t('preview.copy')}</MenuItem>
          {preview.pickable ? <MenuItem icon={<Crosshair size={14} />} onSelect={preview.togglePicking}>{t(picking ? 'preview.pick.stop' : 'preview.pick')}</MenuItem> : null}
          {preview.shares ? <MenuItem icon={<Share2 size={14} />} onSelect={() => setSharing(true)}>{t('preview.share')}</MenuItem> : null}
          {preview.stop ? <MenuItem icon={<Square size={14} />} tone="critical" disabled={preview.stopping} onSelect={preview.stop}>{t('preview.stop')}</MenuItem> : null}
        </Menu>
      </>}>
    <div className="flex min-h-0 flex-1 flex-col">
      {picking ? <Banner tone="info">{t('preview.pick.banner')}</Banner> : null}
      {preview.stopError ? <div className="p-3"><Banner tone="critical">{preview.stopError.message}</Banner></div> : null}
      {preview.openError ? (
        <div className="p-3"><Banner tone="critical">{preview.openError.message}</Banner><Button variant="ghost" onClick={preview.signIn}>{t('preview.retry')}</Button></div>
      ) : null}
      {sharing ? <PreviewShareDialog port={chosen} label={targetName(target, chosen)} onClose={() => setSharing(false)} /> : null}
      <div className="relative flex min-h-0 flex-1 bg-sunken">
        {frame ? <PreviewFrame preview={preview} port={chosen} className="h-full w-full border-0 bg-white" />
          : <p className="m-auto text-xs text-ink-faint">{t('preview.loading')}</p>}
      </div>
    </div>
    </PanelPage>
  )
}

/** Desktop has no port discovery off Linux: name the port yourself. */
function ManualPort({ value, onChange, onOpen }: { value: string; onChange: (value: string) => void; onOpen: (port: number) => void }) {
  const t = useTranslate()
  const port = readPort(value)
  return (
    <form className="flex items-center gap-2" onSubmit={(event) => { event.preventDefault(); if (port !== null) onOpen(port) }}>
      <input
        {...fieldAttributes('number')}
        aria-label={t('preview.manual')}
        placeholder="5173"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-9 w-24 rounded-md border border-line bg-sunken px-2 font-mono text-sm focus:border-accent focus:outline-none"
      />
      <Button type="submit" disabled={port === null}>{t('preview.manual.open')}</Button>
    </form>
  )
}
