import * as Dialog from '@radix-ui/react-dialog'
import { ChevronLeft, ChevronRight, Copy, Download, Maximize, RotateCw, Share, X, ZoomIn, ZoomOut } from 'lucide-react'
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import { useTranslate } from '../../lib/i18n'
import { watchStage, type Stage } from '../../lib/image-stage'
import { AT_REST, MAX_ZOOM, MIN_ZOOM, type View } from '../../lib/image-view'
import { useBackClosesLayers, useOverlayHistory } from '../../lib/overlay-history'
import { usePhoneLayout } from '../../lib/viewport'
import { cx } from '../ui/cx'

export interface ViewerImage { src: string; alt: string; width?: number; height?: number }

export function ImageGallery({ images, buttonClassName, maxHeight = 320, className = 'max-h-80 rounded-md border border-line object-contain' }: { images: ViewerImage[]; buttonClassName?: string; maxHeight?: number; className?: string }) {
  const t = useTranslate()
  const [selected, setSelected] = useState<number | null>(null)
  return <>
    {images.map((image, index) => <button key={index} type="button" className={cx('max-w-full cursor-zoom-in', buttonClassName)} aria-label={t('image.open', { name: image.alt })} onClick={(event) => { event.currentTarget.focus(); setSelected(index) }}>
      <ImagePreview key={image.src} image={image} className={className} maxHeight={maxHeight} />
    </button>)}
    {selected !== null && <ImageViewer images={images} initialIndex={selected} onClose={() => setSelected(null)} />}
  </>
}

function ImagePreview({ image, className, maxHeight }: { image: ViewerImage; className: string; maxHeight: number }) {
  const t = useTranslate()
  const [failed, setFailed] = useState(false)
  if (failed) return <span role="alert" className="block p-3 text-xs sg-notice sg-notice-critical">{t('image.loadError')}</span>
  return <img src={image.src} alt={image.alt} loading="lazy" width={image.width} height={image.height}
    style={image.width && image.height ? { width: Math.min(image.width, maxHeight * image.width / image.height), height: 'auto', aspectRatio: `${image.width} / ${image.height}` } : image.src.includes('/events/') ? { width: 224, height: 168 } : undefined}
    className={className} onError={() => setFailed(true)} />
}

/** How the viewer comes and goes, in step with the picture growing out of its thumbnail. */
const FLIGHT_MS = 300

interface ViewerProps { images: ViewerImage[]; initialIndex: number; onClose: () => void }

export function ImageViewer(props: ViewerProps) {
  const leave = useRef(() => {})
  return <Dialog.Root open onOpenChange={(open) => { if (!open) leave.current() }}>
    {/* Inside the portal: its content only exists from the portal's second render on. */}
    <Dialog.Portal><Viewer {...props} leaveRef={leave} /></Dialog.Portal>
  </Dialog.Root>
}

function Viewer({ images, initialIndex, onClose, leaveRef }: ViewerProps & { leaveRef: RefObject<() => void> }) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const touch = useBackClosesLayers()
  const [opener] = useState(() => document.activeElement)
  const [index, setIndex] = useState(initialIndex)
  const [angle, setAngle] = useState(0)
  const [zoom, setZoom] = useState(1)
  const [leaving, setLeaving] = useState(false)
  /** Phones: a tap leaves the picture alone on the screen, or brings the bars back. */
  const [bare, setBare] = useState(false)
  const [dimensions, setDimensions] = useState('')
  const [failed, setFailed] = useState(false)
  const image = images[index]!
  const root = useRef<HTMLDivElement>(null)
  const shade = useRef<HTMLDivElement>(null)
  const surface = useRef<HTMLDivElement>(null)
  const track = useRef<HTMLDivElement>(null)
  const api = useRef<Stage>(null)
  const latest = useRef({ images, index, angle, leave: () => {} })

  const thumbnail = () => (index === initialIndex && opener instanceof HTMLElement ? opener.matches('img') ? opener : opener.querySelector('img') : null)
  const leave = () => {
    if (leaving) return
    setLeaving(true)
    const stage = api.current
    const view = stage?.view()
    if (shade.current) Object.assign(shade.current.style, { transition: '', opacity: '0' })
    const back = angle % 360 === 0 ? overThumbnail(surface.current, thumbnail()) : null
    if (back) stage?.glide(back, { ms: FLIGHT_MS })
    // Pulled down with no thumbnail to go back to: it goes on the way it was going.
    else if (view && view.y > 0 && view.zoom < 1) stage?.glide({ ...view, y: view.y + window.innerHeight * 0.6 }, { ms: FLIGHT_MS })
    else root.current?.animate({ opacity: [1, 0] }, { duration: 180, fill: 'forwards' })
    setTimeout(onClose, matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : back || (view && view.zoom < 1) ? FLIGHT_MS - 40 : 170)
  }
  useLayoutEffect(() => {
    latest.current = { images, index, angle, leave }
    leaveRef.current = leave
  })
  useOverlayHistory(!leaving, leave)

  useLayoutEffect(() => {
    if (!surface.current || !track.current) return
    const node = surface.current
    const watched = watchStage({
      stage: node,
      track: track.current,
      current: () => node.querySelector<HTMLElement>('[data-current]'),
      picture: () => {
        const picture = node.querySelector<HTMLElement>('[data-current] img')
        const [width, height] = [picture?.offsetWidth ?? 1, picture?.offsetHeight ?? 1]
        const scale = turnedScale(node, picture, latest.current.angle)
        return latest.current.angle % 180 ? { width: height * scale, height: width * scale } : { width, height }
      },
      has: (step) => latest.current.images[latest.current.index + step] !== undefined,
      onTurned: (step) => flushSync(() => show(latest.current.index + step)),
      onZoom: setZoom,
      onTap: () => setBare((value) => !value),
      onPull: (share) => {
        if (shade.current) {
          shade.current.style.transition = share > 0 ? 'none' : ''
          shade.current.style.opacity = share > 0 ? String(1 - share * 0.8) : ''
        }
        root.current?.toggleAttribute('data-pulled', share > 0)
      },
      onLeave: () => latest.current.leave(),
    })
    api.current = watched.stage
    return watched.stop
  }, [])

  const show = (next: number) => {
    setIndex(next)
    setAngle(0)
    setZoom(1)
    setFailed(false)
    setDimensions('')
  }
  /** From the buttons and the keys: past the last one comes the first. */
  const go = (step: 1 | -1) => {
    if (images[index + step]) return api.current?.turn(step)
    api.current?.rest()
    show((index + step + images.length) % images.length)
  }

  // It leaves its place in the page while it is on the stage, and finds it again on the way back.
  useLayoutEffect(() => {
    const thumb = opener instanceof HTMLElement ? opener.matches('img') ? opener : opener.querySelector('img') : null
    if (!thumb) return
    thumb.style.visibility = index === initialIndex ? 'hidden' : ''
    return () => { thumb.style.visibility = '' }
  }, [opener, index, initialIndex])

  const flown = useRef(false)
  const onLoad = (picture: HTMLImageElement) => {
    setDimensions(`${picture.naturalWidth} × ${picture.naturalHeight}`)
    if (flown.current) return
    flown.current = true
    const from = overThumbnail(surface.current, thumbnail())
    if (from) api.current?.glide(AT_REST, { from, ms: FLIGHT_MS + 40 })
    else track.current?.animate({ opacity: [0, 1] }, 200)
  }
  // Already in the browser's cache, or loaded beside the last one: no event will say so.
  useLayoutEffect(() => {
    const picture = surface.current?.querySelector<HTMLImageElement>('[data-current] img')
    if (picture?.complete && picture.naturalWidth) onLoad(picture)
  })

  const bars = cx('sg-shade transition-opacity duration-200 group-data-pulled:opacity-0', (leaving || (phone && bare)) && 'opacity-0', phone && bare && 'pointer-events-none')
  const count = images.length > 1 ? <span className="shrink-0 px-1 text-xs tabular-nums">{index + 1} / {images.length}</span> : null

  return (
    /* Desktop window chrome stays above every layer: start below it so the close button remains reachable. */
    <Dialog.Content ref={root} aria-describedby={undefined}
      className={cx('group fixed inset-0 top-[var(--sg-window-bar,0px)] z-50 flex touch-none flex-col overflow-clip outline-none', phone ? 'text-white' : 'text-ink')}
      onInteractOutside={(event) => { if (event.target instanceof Element && event.target.closest('[data-toast], [data-toaster]')) event.preventDefault() }}
      onCloseAutoFocus={(event) => { event.preventDefault(); if (opener instanceof HTMLElement && !(touch && opener.matches('input, textarea'))) opener.focus({ preventScroll: true }) }}
      onKeyDown={(event) => {
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          event.preventDefault()
          if (images.length > 1) go(event.key === 'ArrowLeft' ? -1 : 1)
        }
      }}>
      <div ref={shade} className="sg-shade absolute inset-0 bg-black transition-opacity duration-300" />
      <header className={cx(bars, 'z-10 flex shrink-0 items-center gap-2',
        phone ? 'absolute inset-x-0 top-0 bg-linear-to-b from-black/75 to-transparent pt-safe pr-[max(0.25rem,var(--sg-safe-right))] pb-4 pl-[max(1rem,var(--sg-safe-left))]' : 'relative border-b border-line bg-surface px-3 py-2')}>
        <Dialog.Title className="min-w-0 flex-1 truncate text-sm">{image.alt || t('image.title')}</Dialog.Title>
        {images.length > 1 && !phone ? <>
          <Action label={t('image.previous')} onClick={() => go(-1)}><ChevronLeft size={20} /></Action>
          {count}
          <Action label={t('image.next')} onClick={() => go(1)}><ChevronRight size={20} /></Action>
        </> : count}
        <Action label={t('image.close')} onClick={leave}><X size={20} /></Action>
      </header>
      <div ref={surface} className="relative min-h-0 flex-1 touch-none overflow-clip select-none" data-image-stage>
        <div ref={track} className="absolute inset-0">
          {images.map((entry, at) => Math.abs(at - index) > 1 ? null : (
            // The gap is the one image-stage.ts slides across.
            <div key={at} data-current={at === index ? '' : undefined} className="absolute inset-0 flex items-center justify-center"
              style={{ left: `calc(${(at - index) * 100}% + ${(at - index) * 16}px)`, right: 'auto', width: '100%', cursor: at === index && zoom > 1 ? 'grab' : 'zoom-in', willChange: at === index ? 'transform' : undefined }}>
              {at === index && failed ? <p role="alert" className="p-4 text-white">{t('image.loadError')}</p> : (
                <Picture image={entry} angle={at === index ? angle : 0} current={at === index} onLoad={onLoad} onError={() => setFailed(true)} />
              )}
            </div>
          ))}
        </div>
      </div>
      <Toolbar image={image} phone={phone} touch={touch} zoom={zoom} failed={failed} dimensions={dimensions} stage={api}
        onRotate={() => { api.current?.rest(); setAngle((value) => value + 90) }} onFit={() => { api.current?.rest(); setAngle(0) }}
        actual={() => { const picture = surface.current?.querySelector<HTMLImageElement>('[data-current] img'); setAngle(0); if (picture) api.current?.zoomTo(picture.naturalWidth / picture.offsetWidth) }}
        className={bars} />
    </Dialog.Content>
  )
}

/** Where the picture would have to be on its stage to cover its thumbnail, or null without one in sight. */
function overThumbnail(surface: HTMLElement | null, thumbnail: HTMLElement | null): View | null {
  const picture = surface?.querySelector<HTMLElement>('[data-current] img')
  const to = thumbnail?.getBoundingClientRect()
  if (!surface || !picture?.offsetWidth || !to?.width || to.bottom < 0 || to.top > window.innerHeight) return null
  const stage = surface.getBoundingClientRect()
  return {
    zoom: to.width / picture.offsetWidth,
    x: to.left + to.width / 2 - stage.left - stage.width / 2,
    y: to.top + to.height / 2 - stage.top - stage.height / 2,
  }
}

/** A picture turned on its side fits again: what was its width is now its height. */
function turnedScale(stage: HTMLElement | null, picture: HTMLElement | null, angle: number): number {
  if (angle % 180 === 0 || !stage || !picture?.offsetWidth) return 1
  const natural = picture instanceof HTMLImageElement ? picture.naturalWidth / picture.offsetWidth : 1
  return Math.min(Math.max(1, natural), stage.clientWidth / picture.offsetHeight, stage.clientHeight / picture.offsetWidth)
}

function Picture({ image, angle, current, onLoad, onError }: { image: ViewerImage; angle: number; current: boolean; onLoad: (picture: HTMLImageElement) => void; onError: () => void }) {
  const picture = useRef<HTMLImageElement>(null)
  const [scale, setScale] = useState(1)
  useLayoutEffect(() => { setScale(turnedScale(picture.current?.closest<HTMLElement>('[data-image-stage]') ?? null, picture.current, angle)) }, [angle])
  return <img ref={picture} src={image.src} alt={image.alt} draggable={false} className="max-h-full max-w-full object-contain transition-[rotate,scale] duration-250 ease-out select-none motion-reduce:transition-none"
    style={{ rotate: `${angle}deg`, scale: String(scale) }}
    onLoad={(event) => { if (current) onLoad(event.currentTarget) }} onError={() => { if (current) onError() }} />
}

function Action({ label, onClick, children, disabled }: { label: string; onClick: () => void; children: ReactNode; disabled?: boolean }) {
  // Retain focus while copying so keyboard navigation continues.
  return <button type="button" aria-label={label} title={label} aria-disabled={disabled || undefined} onClick={() => { if (!disabled) onClick() }} className="flex size-11 shrink-0 items-center justify-center rounded-md hover:bg-surface-high/40 focus-visible:outline-accent active:opacity-60 aria-disabled:opacity-40">{children}</button>
}

function Toolbar({ image, phone, touch, zoom, failed, dimensions, stage, onRotate, onFit, actual, className }: {
  image: ViewerImage
  phone: boolean
  touch: boolean
  zoom: number
  failed: boolean
  dimensions: string
  stage: RefObject<Stage | null>
  onRotate: () => void
  onFit: () => void
  actual: () => void
  className: string
}) {
  const t = useTranslate()
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const [shown, setShown] = useState(image.src)
  if (shown !== image.src) { setShown(image.src); setStatus('') }
  // The system's own sheet saves to Photos, which a download on an iPhone does not.
  const shares = useMemo(() => touch && typeof navigator.canShare === 'function' && navigator.canShare({ files: [new File([], 'image.png', { type: 'image/png' })] }), [touch])

  const blob = async () => {
    const response = await fetch(image.src)
    if (!response.ok) throw new Error('Image unavailable')
    return response.blob()
  }
  const nameOf = (data: Blob) => {
    const ext = data.type.split('/')[1]?.replace('jpeg', 'jpg').replace('svg+xml', 'svg') || 'png'
    const name = image.alt.split('/').pop() || 'image'
    return /\.(png|jpe?g|gif|webp|avif|svg)$/i.test(name) ? name : `image.${ext}`
  }
  const save = (data: Blob) => {
    const url = URL.createObjectURL(data)
    const link = document.createElement('a')
    link.download = nameOf(data)
    link.href = url
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
    setStatus(t('image.downloaded'))
  }
  const download = async () => {
    setBusy(true)
    try {
      const data = await blob()
      if (!shares) return save(data)
      try {
        await navigator.share({ files: [new File([data], nameOf(data), { type: data.type })] })
      } catch (error) {
        // Closed without choosing is an answer; refused, the file can still be downloaded.
        if (!(error instanceof DOMException && error.name === 'AbortError')) save(data)
      }
    } catch { setStatus(t('image.downloadError')) } finally { setBusy(false) }
  }
  const copy = () => {
    // Pass the promise immediately because Safari requires a user gesture at write time.
    setBusy(true)
    const png = async () => {
      const data = await blob()
      if (data.type === 'image/png') return data
      const bitmap = await createImageBitmap(data)
      try {
        const canvas = document.createElement('canvas')
        canvas.width = bitmap.width; canvas.height = bitmap.height
        canvas.getContext('2d')!.drawImage(bitmap, 0, 0)
        return await new Promise<Blob>((resolve, reject) => canvas.toBlob((result) => result ? resolve(result) : reject(new Error('PNG')), 'image/png'))
      } finally { bitmap.close() }
    }
    try {
      navigator.clipboard.write([new ClipboardItem({ 'image/png': png() })])
        .then(() => setStatus(t('image.copied')), () => setStatus(t('image.copyError')))
        .finally(() => setBusy(false))
    } catch { setStatus(t('image.copyError')); setBusy(false) }
  }
  return <footer className={cx(className, 'z-10 flex shrink-0 flex-wrap items-center justify-center',
    phone ? 'absolute inset-x-0 bottom-0 gap-6 bg-linear-to-t from-black/75 to-transparent pt-6 pb-[max(0.5rem,var(--sg-safe-bottom))]' : 'relative gap-1 border-t border-line bg-surface p-2 pb-[max(0.5rem,var(--sg-safe-bottom))]')}>
    {/* Fingers zoom by themselves on a phone. */}
    {phone ? null : <>
      <Action label={t('image.zoomOut')} onClick={() => stage.current?.zoomBy(1 / 1.25)} disabled={zoom <= MIN_ZOOM}><ZoomOut size={20} /></Action>
      <span className="w-12 text-center text-xs tabular-nums">{Math.round(zoom * 100)}%</span>
      <Action label={t('image.zoomIn')} onClick={() => stage.current?.zoomBy(1.25)} disabled={zoom >= MAX_ZOOM}><ZoomIn size={20} /></Action>
      <Action label={t('image.fit')} onClick={onFit}><Maximize size={20} /></Action>
      <Action label={t('image.actual')} onClick={actual}>1:1</Action>
    </>}
    <Action label={t('image.rotate')} onClick={onRotate}><RotateCw size={20} /></Action>
    <Action label={t('image.copy')} onClick={copy} disabled={busy || failed || !navigator.clipboard?.write || typeof ClipboardItem === 'undefined'}><Copy size={20} /></Action>
    <Action label={t(shares ? 'image.share' : 'image.download')} onClick={() => void download()} disabled={busy || failed}>{shares ? <Share size={20} /> : <Download size={20} />}</Action>
    {phone ? null : <span className="px-2 text-xs text-ink-soft">{dimensions}</span>}
    <span role="status" className={phone ? 'absolute bottom-full w-full text-center text-xs empty:hidden' : 'w-full text-center text-xs text-ink-soft empty:hidden'}>{status || (touch ? '' : t('image.hint'))}</span>
  </footer>
}
