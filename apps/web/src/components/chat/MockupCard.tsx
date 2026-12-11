import * as Dialog from '@radix-ui/react-dialog'
import { Check, ChevronLeft, ChevronRight, Crosshair, Maximize2, Monitor, Moon, Smartphone, Sun, X } from 'lucide-react'
import { useContext, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { prefillComposer, useComposerAvailable } from '../../lib/composer-ref'
import { describePicked, useElementPicker } from '../../lib/element-picker'
import { GlanceContext } from '../../lib/glance'
import { useTranslate } from '../../lib/i18n'
import type { MockupRef } from '../../lib/markdown'
import { MockupMessageContext, mockupUrl, useMockupFrame, useNearScreen, type MockupInfo, type Scheme } from '../../lib/mockups'
import { useTheme } from '../../lib/theme'
import { Button, IconButton, cx } from '../ui'
import { Hint } from '../ui/InfoHint'

/** Height before the page has said its own, close to a single button's. */
const FIRST_HEIGHT = 132
/** Past this the frame scrolls: a mockup is an element, and a taller one has the enlarged view. */
const MAX_HEIGHT = 640
/** Width of the phone view, and the thread width under which offering it makes no sense. */
const PHONE_WIDTH = 390
const PHONE_CHOICE_FROM = 480

/**
 * HTML mockups an agent shows in its message, live: hovering, clicking and typing work. Options
 * of one design share the card, one at a time at its real size, since several side by side in a
 * thread would each be too narrow to judge. Answering goes through the composer: the choice or
 * the picked element is written there for the reader to complete, never sent.
 */
export function MockupCard({ conversationId, items, onOpen }: {
  conversationId: string
  items: MockupRef[]
  onOpen: (path: string) => void
}) {
  const t = useTranslate()
  const message = useContext(MockupMessageContext)
  const glance = useContext(GlanceContext)
  const composer = useComposerAvailable()
  // Glanced at, it may be beside the composer of another conversation.
  const canWrite = glance?.canWrite ?? composer
  const [theme] = useTheme()
  const [index, setIndex] = useState(0)
  // Null follows the reader's own theme.
  const [chosenScheme, setChosenScheme] = useState<Scheme | null>(null)
  const [phone, setPhone] = useState(false)
  const [enlarged, setEnlarged] = useState(false)
  // A frame loaded while the message was being written had no copy to read yet.
  const [seenWriting] = useState(message?.writing ?? false)
  const readerScheme: Scheme = theme === 'light' ? 'light' : 'dark'
  const scheme = chosenScheme ?? readerScheme
  const current = Math.min(index, items.length - 1)
  const item = items[current]!
  const file = item.path.split(/[\\/]/).pop() ?? item.path

  const step = (by: number) => setIndex((current + by + items.length) % items.length)
  const onKeyDown = (event: KeyboardEvent) => {
    if (items.length < 2 || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return
    event.preventDefault()
    step(event.key === 'ArrowLeft' ? -1 : 1)
  }
  const choose = () => {
    setEnlarged(false)
    prefillComposer(t('mockup.choose.message', { label: item.label, file }))
  }

  const view = (fill: boolean) => (
    <MockupView
      fill={fill}
      url={(initial) => mockupUrl(conversationId, item.path, message?.id, initial)}
      frameKey={`${conversationId}:${message?.id ?? ''}:${item.path}`}
      label={item.label}
      scheme={scheme}
      ownBackdrop={scheme !== readerScheme}
      phone={phone}
      onPicked={canWrite ? (picked) => {
        setEnlarged(false)
        prefillComposer(describePicked(picked, t('mockup.pick.message', { label: item.label, file, tag: picked.tag }), t))
      } : undefined}
      toolbar={(info, width, pick) => (
        <div className="flex min-h-11 items-center gap-0.5 border-b border-line px-1.5 md:min-h-9 pointer-coarse:min-h-11">
          {items.length > 1 ? (
            <>
              <IconButton size="sm" label={t('mockup.previous')} onClick={() => step(-1)}><ChevronLeft size={16} /></IconButton>
              <span className="shrink-0 text-xs tabular-nums text-ink-faint" aria-live="polite">{current + 1}/{items.length}</span>
              <IconButton size="sm" label={t('mockup.next')} onClick={() => step(1)}><ChevronRight size={16} /></IconButton>
            </>
          ) : null}
          {fill ? (
            <Dialog.Title className="min-w-0 flex-1 truncate px-1.5 text-sm text-ink">{item.label}</Dialog.Title>
          ) : (
            <button type="button" onClick={() => onOpen(item.path)} title={t('mockup.open')} className="min-w-0 flex-1 truncate px-1.5 text-left text-xs font-medium text-ink-soft hover:text-ink hover:underline">
              {item.label}
            </button>
          )}
          {glance ? null : (
            // What acts on the live page. Named so the wall can bring it in apart from the rest (wall.css).
            <span data-mockup-tools className="contents">
              {info?.state === 'current' && !seenWriting ? (
                <Hint label={t('mockup.current')} content={t('mockup.currentHint')}>
                  <button type="button" className="shrink-0 px-1 text-[0.6875rem] text-ink-faint underline decoration-dotted underline-offset-2 hover:text-ink">{t('mockup.current')}</button>
                </Hint>
              ) : null}
              {info?.themed ? (
                <IconButton size="sm" label={t(scheme === 'dark' ? 'mockup.light' : 'mockup.dark')} onClick={() => setChosenScheme(scheme === 'dark' ? 'light' : 'dark')}>
                  {scheme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
                </IconButton>
              ) : null}
              {width >= PHONE_CHOICE_FROM ? (
                <IconButton size="sm" label={t(phone ? 'mockup.full' : 'mockup.phone')} aria-pressed={phone} onClick={() => setPhone(!phone)}>
                  {phone ? <Monitor size={14} /> : <Smartphone size={14} />}
                </IconButton>
              ) : null}
              {pick}
            </span>
          )}
          {fill
            ? <Dialog.Close asChild><IconButton size="sm" label={t('mockup.close')}><X size={16} /></IconButton></Dialog.Close>
            : <IconButton size="sm" label={t('mockup.enlarge')} onClick={() => setEnlarged(true)}><Maximize2 size={14} /></IconButton>}
        </div>
      )}
      footer={items.length > 1 && canWrite ? (
        <div data-mockup-footer>
          {/* On the left, under the arrows: the thread's floating controls cover the right side on phones. */}
          <div className="flex border-t border-line px-1 py-0.5">
            <Button variant="ghost" size="sm" icon={<Check size={14} />} onClick={choose}>{t('mockup.choose')}</Button>
          </div>
        </div>
      ) : null}
    />
  )

  return (
    <div data-mockup-card className="overflow-hidden rounded-md border border-line bg-surface" onKeyDown={onKeyDown}>
      {view(false)}
      <Dialog.Root open={enlarged} onOpenChange={setEnlarged}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-[80] bg-black/60" />
          {/* Desktop window chrome stays above every layer: start below it. */}
          <Dialog.Content aria-describedby={undefined} data-mockup-enlarged onKeyDown={onKeyDown}
            className="fixed inset-0 top-[var(--sg-window-bar,0px)] z-[81] flex flex-col bg-surface pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)] text-ink outline-none">
            {view(true)}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  )
}

/** One mockup's frame with its bars: in the thread at the height its page needs, or filling. */
function MockupView({ fill, url, frameKey, label, scheme, ownBackdrop, phone, onPicked, toolbar, footer }: {
  fill: boolean
  url: (initial: Scheme) => string
  frameKey: string
  label: string
  scheme: Scheme
  /** The thread behind the page is in the other scheme. */
  ownBackdrop: boolean
  phone: boolean
  onPicked?: Parameters<typeof useElementPicker>[0]['onPicked']
  toolbar: (info: MockupInfo | null, width: number, pick: ReactNode) => ReactNode
  footer: ReactNode
}) {
  const t = useTranslate()
  const stage = useRef<HTMLDivElement>(null)
  const frame = useRef<HTMLIFrameElement>(null)
  const glance = useContext(GlanceContext)
  const near = useNearScreen(stage) && glance === null
  // The address carries the theme the page starts with; later changes are told to it, since a new
  // address would reload the page.
  const [address, setAddress] = useState(() => ({ key: frameKey, src: url(scheme) }))
  if (address.key !== frameKey) setAddress({ key: frameKey, src: url(scheme) })
  const src = address.src
  const { info, tellScheme } = useMockupFrame(frame, frameKey, scheme)
  const { pickable, picking, toggle } = useElementPicker({ frame, origin: 'null', page: near ? src : undefined, onPicked: (picked) => onPicked?.(picked) })
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const node = stage.current
    if (!node) return
    const observer = new ResizeObserver(() => setWidth(node.clientWidth))
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  const height = Math.min(info?.height || FIRST_HEIGHT, MAX_HEIGHT)
  const missing = info?.state === 'missing'
  return (
    <>
      {toolbar(info, width, pickable && onPicked ? (
        <IconButton size="sm" label={t(picking ? 'mockup.pick.stop' : 'mockup.pick')} aria-pressed={picking} className={picking ? 'bg-accent/15 text-accent' : undefined} onClick={toggle}>
          <Crosshair size={14} />
        </IconButton>
      ) : null)}
      <div ref={stage} data-mockup-stage className={cx('relative flex justify-center bg-canvas', fill && 'min-h-0 flex-1')} style={fill || missing ? undefined : { height }}>
        {missing ? <p className="w-full px-3 py-3 text-xs text-ink-faint">{t('mockup.missing')}</p> : null}
        {near ? (
          <iframe
            // Its own frame per option: an open menu of one says nothing about the next.
            key={src}
            ref={frame}
            onLoad={tellScheme}
            title={t('mockup.frame', { label })}
            src={src}
            // Repeated by the policy the route sends with the page.
            sandbox="allow-scripts allow-forms"
            referrerPolicy="no-referrer"
            hidden={missing}
            className={cx('block h-full max-w-full border-0', phone && 'border-x border-line')}
            style={{
              width: phone ? PHONE_WIDTH : '100%',
              colorScheme: scheme,
              // A page that paints no background shows the thread through: right in the reader's
              // own scheme, unreadable in the other (dark ink on a dark thread), where it gets that
              // scheme's plain page instead. One that follows no theme was drawn for a white page.
              background: info && !info.themed ? '#fff' : ownBackdrop ? 'Canvas' : undefined,
            }}
          />
        ) : null}
      </div>
      {footer}
    </>
  )
}
