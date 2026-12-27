import { Copy, Crosshair, Ellipsis, ExternalLink, MonitorPlay, RotateCw, Share2, Square } from 'lucide-react'
import { prefillComposer } from '../../lib/composer-ref'
import { describePicked, useElementPicker } from '../../lib/element-picker'
import { copyText } from '../../lib/clipboard'
import { PreviewShareDialog } from './PreviewShareDialog'
import { StopPreviewButton } from './StopPreviewButton'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import type { PreviewTargetDto } from '@sillage/protocol'
import { PREVIEWS_DOCS_URL, useOpenPreview, useOpenPreviewInTab, usePreviews, useStopPreview } from '../../lib/previews'
import { usePanelPreviewRequest } from '../../lib/panel'
import { useTranslate } from '../../lib/i18n'
import { useCurrentUser } from '../../lib/session'
import { fieldAttributes } from '../../lib/field-kind'
import { PanelEmptyState } from '../panel/PanelEmptyState'
import { PanelPage, usePhonePanel } from '../phone/PanelPage'
import { Banner, Button, EmptyState, IconButton, Menu, MenuItem, ScreenButton, Select } from '../ui'

/** Ports of this project's dev servers, the conversation's own first. */
export function projectTargets(targets: PreviewTargetDto[], projectId: string | undefined, conversationId: string | undefined): PreviewTargetDto[] {
  return targets
    .filter((target) => target.projectId === (projectId ?? null))
    .sort((a, b) => Number(b.conversationId === conversationId) - Number(a.conversationId === conversationId) || a.port - b.port)
}

/**
 * The project's dev server inside Sillage. On Server it loads through the preview host (its own
 * origin, signed in by the link); on Desktop straight from the loopback port.
 */
export function PreviewPane({ projectId, conversationId }: { projectId?: string; conversationId?: string }) {
  const t = useTranslate()
  const { data } = usePreviews()
  const { data: me } = useCurrentUser()
  const open = useOpenPreview()
  const openTab = useOpenPreviewInTab()
  const targets = projectTargets(data?.targets ?? [], projectId, conversationId)
  const [port, setPort] = useState<number | null>(null)
  // A port asked from the thread wins over the current choice, each time it is asked.
  const requested = usePanelPreviewRequest()
  useEffect(() => { if (requested !== null) setPort(requested.port) }, [requested])
  const [manual, setManual] = useState('')
  const [reloads, setReloads] = useState(0)
  const [copied, setCopied] = useState(false)
  const [sharing, setSharing] = useState(false)
  const [stopError, setStopError] = useState<string | null>(null)
  const phone = usePhonePanel() !== null
  const stop = useStopPreview()

  const chosen = port ?? targets[0]?.port ?? null
  const chosenTarget = targets.find((target) => target.port === chosen)
  // The page asked for on this port (a terminal link's), else the one the agent points at, kept on
  // reload; the root for servers nobody described.
  const chosenPath = (requested && requested.port === chosen ? requested.path : null) ?? chosenTarget?.path ?? null
  useEffect(() => { setStopError(null) }, [chosen])

  // Sign in to the chosen port; reloading afterwards reuses the preview's own cookie. The frame
  // reads the mutation's state rather than a per-call callback, which a remount would drop.
  const ready = data !== undefined && data.mode !== 'unconfigured'
  useEffect(() => {
    if (chosen === null || !ready) return
    setReloads(0)
    open.mutate({ port: chosen, path: chosenPath })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chosen, ready, chosenPath])
  const opened = open.data && open.variables?.port === chosen ? open.data : null
  const frame = opened ? { url: reloads ? `${opened.address}${chosenPath?.slice(1) ?? ''}` : opened.url, address: opened.address, key: `${chosen}-${reloads}` } : null

  // Element picking talks to the page the proxy injected, on its own origin.
  const frameRef = useRef<HTMLIFrameElement>(null)
  const { pickable, picking, toggle: togglePicking } = useElementPicker({
    frame: frameRef,
    origin: frame ? new URL(frame.address).origin : null,
    page: frame?.key,
    onPicked: (picked) => prefillComposer(describePicked(picked, t('preview.pick.message', { port: chosen ?? 0, path: picked.path, tag: picked.tag }), t)),
  })

  if (data?.mode === 'unconfigured') {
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

  const direct = data?.mode === 'direct'
  if (chosen === null) {
    return (
      <PanelPage title={t('panel.tab.preview')}>
      <PanelEmptyState>
        <EmptyState icon={<MonitorPlay size={22} />} title={t('preview.empty.title')} description={t('preview.empty.description')} />
        {direct ? <ManualPort value={manual} onChange={setManual} onOpen={(value) => setPort(value)} /> : null}
      </PanelEmptyState>
      </PanelPage>
    )
  }

  const reopen = () => {
    setReloads(0)
    open.mutate({ port: chosen, path: chosenPath })
  }

  const copyAddress = () => {
    if (frame) void copyText(frame.address).then((ok) => { if (ok) { setCopied(true); setTimeout(() => setCopied(false), 1500) } })
  }
  const choice = (
    <Select<string>
      className="min-w-0 flex-1"
      placeholder={t('preview.port')}
      value={String(chosen)}
      onChange={(value) => setPort(Number(value))}
      options={[...targets.map((target) => ({ value: String(target.port), label: `:${target.port} · ${target.title ?? target.label}`, hint: target.conversationTitle ?? target.command ?? undefined })),
        ...(targets.some((target) => target.port === chosen) ? [] : [{ value: String(chosen), label: `:${chosen}` }])]}
    />
  )

  return (
    <PanelPage title={t('panel.tab.preview')} detail={frame ? <span className="truncate font-mono">{frame.address}</span> : null}
      row={targets.length > 1 ? <div className="px-3 pb-2">{choice}</div> : null}
      actions={<>
        <ScreenButton label={t('preview.reload')} onClick={() => setReloads((count) => count + 1)}><RotateCw aria-hidden /></ScreenButton>
        <Menu trigger={<ScreenButton label={t('toolbar.more')}><Ellipsis aria-hidden /></ScreenButton>}>
          <MenuItem icon={<ExternalLink size={14} />} disabled={openTab.pending} onSelect={() => openTab.open(chosen, chosenPath)}>{t('preview.openTab')}</MenuItem>
          <MenuItem icon={<Copy size={14} />} disabled={!frame} onSelect={copyAddress}>{t('preview.copy')}</MenuItem>
          {pickable ? <MenuItem icon={<Crosshair size={14} />} onSelect={togglePicking}>{t(picking ? 'preview.pick.stop' : 'preview.pick')}</MenuItem> : null}
          {data?.mode === 'proxy' ? <MenuItem icon={<Share2 size={14} />} onSelect={() => setSharing(true)}>{t('preview.share')}</MenuItem> : null}
          {chosenTarget?.stopId ? <MenuItem icon={<Square size={14} />} tone="critical" disabled={stop.isPending} onSelect={() => {
            setStopError(null)
            stop.mutate(chosenTarget, { onSuccess: () => setPort(null), onError: (error) => setStopError(error.message) })
          }}>{t('preview.stop')}</MenuItem> : null}
        </Menu>
      </>}>
    <div className="flex min-h-0 flex-1 flex-col">
      {phone ? null : <div className="flex shrink-0 flex-col gap-1.5 border-b border-line px-2 py-1.5">
        <div className="flex items-center gap-1">
          {targets.length > 0 ? choice : <span className="flex-1 px-1 font-mono text-xs text-ink-soft">:{chosen}</span>}
          <IconButton label={t('preview.reload')} size="sm" onClick={() => setReloads((count) => count + 1)}><RotateCw size={14} /></IconButton>
          <IconButton label={t('preview.openTab')} size="sm" disabled={openTab.pending} onClick={() => openTab.open(chosen, chosenPath)}>
            <ExternalLink size={15} />
          </IconButton>
          <IconButton label={copied ? t('preview.copied') : t('preview.copy')} size="sm" disabled={!frame}
            onClick={copyAddress}>
            <Copy size={14} />
          </IconButton>
          {pickable ? (
            <IconButton label={picking ? t('preview.pick.stop') : t('preview.pick')} size="sm" aria-pressed={picking}
              className={picking ? 'bg-accent/15 text-accent' : undefined} onClick={togglePicking}>
              <Crosshair size={14} />
            </IconButton>
          ) : null}
          {/* Public demo links need the proxy: Desktop has no public address to hand out. */}
          {data?.mode === 'proxy' ? (
            <IconButton label={t('preview.share')} size="sm" onClick={() => setSharing(true)}><Share2 size={14} /></IconButton>
          ) : null}
          {/* Back to the list's first server once stopped: the button stays under the pointer to
              clear forgotten demos one after another. */}
          {chosenTarget ? <StopPreviewButton target={chosenTarget} onStopped={() => setPort(null)} onError={setStopError} /> : null}
        </div>
        {frame ? <p className="truncate px-1 font-mono text-2xs text-ink-faint" title={frame.address}>{frame.address}</p> : null}
      </div>}
      {picking ? <Banner tone="info">{t('preview.pick.banner')}</Banner> : null}
      {stopError ? <div className="p-3"><Banner tone="critical">{stopError}</Banner></div> : null}
      {open.error ? (
        <div className="p-3"><Banner tone="critical">{open.error.message}</Banner><Button variant="ghost" onClick={reopen}>{t('preview.retry')}</Button></div>
      ) : null}
      {sharing ? <PreviewShareDialog port={chosen} label={chosenTarget?.title ?? chosenTarget?.label ?? `:${chosen}`} onClose={() => setSharing(false)} /> : null}
      <div className="relative flex min-h-0 flex-1 bg-sunken">
        {frame ? (
          <iframe
            ref={frameRef}
            key={frame.key}
            data-preview-frame
            title={t('preview.frame', { port: chosen })}
            src={frame.url}
            className="h-full w-full border-0 bg-white"
            // The app is the user's own code on its own origin: same-origin keeps its storage and
            // cookies working there, without reaching Sillage's.
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals allow-downloads"
          />
        ) : <p className="m-auto text-xs text-ink-faint">{t('preview.loading')}</p>}
      </div>
    </div>
    </PanelPage>
  )
}

/** Desktop has no port discovery off Linux: name the port yourself. */
function ManualPort({ value, onChange, onOpen }: { value: string; onChange: (value: string) => void; onOpen: (port: number) => void }) {
  const t = useTranslate()
  const port = Number(value)
  const valid = Number.isInteger(port) && port >= 1 && port <= 65535
  return (
    <form className="flex items-center gap-2" onSubmit={(event) => { event.preventDefault(); if (valid) onOpen(port) }}>
      <input
        {...fieldAttributes('number')}
        aria-label={t('preview.manual')}
        placeholder="5173"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-9 w-24 rounded-md border border-line bg-sunken px-2 font-mono text-sm focus:border-accent focus:outline-none"
      />
      <Button type="submit" disabled={!valid}>{t('preview.manual.open')}</Button>
    </form>
  )
}
