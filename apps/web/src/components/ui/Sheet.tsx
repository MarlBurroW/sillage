import * as Dialog from '@radix-ui/react-dialog'
import { ChevronLeft, X } from 'lucide-react'
import {
  createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState,
  type ComponentPropsWithRef, type ReactNode, type RefObject,
} from 'react'
import { useTranslate } from '../../lib/i18n'
import { useExit } from '../../lib/overlay-exit'
import { useBackClosesLayers, useOverlayHistory } from '../../lib/overlay-history'
import { useSheetDrag } from '../../lib/use-sheet-drag'
import { KEYBOARD_MOVE, keyboardIsOpen, lowerKeyboard, useKeyboardOpen, usePhoneLayout } from '../../lib/viewport'
import { Button, IconButton } from './Button'
import { cx } from './cx'
import { InfoHint } from './InfoHint'

/**
 * The one window of the app: a sheet from the bottom on phones, a window in the middle of larger
 * screens. Radix Dialog under Radix's names, so its Trigger, Title, Description and Close work as
 * usual; `Content` brings the portal and the scrim with it.
 *
 *   import * as Sheet from '../ui/Sheet'
 *
 *   <Sheet.Root open={open} onOpenChange={setOpen}>
 *     <Sheet.Content width="36rem" busy={save.isPending}>
 *       <Sheet.Header title={…} hint={…} />
 *       <Sheet.Body>…</Sheet.Body>
 *       <Sheet.Footer><Sheet.Close asChild>…</Sheet.Close><Button>…</Button></Sheet.Footer>
 *     </Sheet.Content>
 *   </Sheet.Root>
 *
 * What it does by itself: follows the finger and leaves with it, stays above the keyboard and clear
 * of the clock and the home indicator, closes on Back, asks before losing what was typed, opens on
 * touch without raising the keyboard, and plays its exit even when the parent drops it at once.
 */

const OpenContext = createContext<{ open: boolean; modal: boolean; close: () => void } | null>(null)

interface Panel {
  /** A button of the window: closes it, or asks first. `false` when it stays. */
  dismiss: () => boolean
  phone: boolean
}
const PanelContext = createContext<Panel | null>(null)

/** Whether a field may take focus as it appears: see `useOpeningFocus`. */
const OpeningContext = createContext<RefObject<boolean> | null>(null)

export function Root({ open: controlled, defaultOpen = false, onOpenChange, modal = true, children }: {
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
  /** `false` leaves the page behind live: no scrim, and touching it does not close the window. */
  modal?: boolean
  children?: ReactNode
}) {
  const [own, setOwn] = useState(defaultOpen)
  const open = controlled ?? own
  const change = (next: boolean) => {
    setOwn(next)
    onOpenChange?.(next)
  }
  const latest = useRef(change)
  useLayoutEffect(() => { latest.current = change })
  const context = useMemo(() => ({ open, modal, close: () => latest.current(false) }), [open, modal])
  return (
    <OpenContext.Provider value={context}>
      <Dialog.Root open={open} onOpenChange={change} modal={modal}>{children}</Dialog.Root>
    </OpenContext.Provider>
  )
}

export const { Trigger, Title, Description, Close } = Dialog

export interface SheetContentProps extends Omit<ComponentPropsWithRef<typeof Dialog.Content>, 'forceMount'> {
  /** Height on a phone: that of the content, a steady tall one for lists, or all there is. */
  size?: 'auto' | 'tall' | 'full'
  /** Width on larger screens. */
  width?: string
  /** An action under way: nothing closes the window until it ends. */
  busy?: boolean
  /** Only its own buttons close it: a stray tap or swipe would lose what is shown or done once. */
  sticky?: boolean
  /**
   * Whether closing would lose something. Left out, the window finds out by itself: any text typed
   * in it counts, search fields aside. Say `false` where what is typed is kept or applied at once.
   */
  dirty?: boolean
  /** On touch, `field` raises the keyboard on opening: only for a window that is one field to fill. */
  initialFocus?: 'rest' | 'field'
}

export function Content(props: SheetContentProps) {
  const root = useContext(OpenContext)
  // Not left to Radix, which would render the content once more, already closed: what it showed is
  // often gone by then, and the picture of the exit must be taken before (see lib/overlay-exit.ts).
  if (!root?.open) return null
  // Inside the portal: its content only exists from the portal's second render on, and the effects
  // below need it.
  return <Dialog.Portal><OpenContent {...props} root={root} /></Dialog.Portal>
}

const TYPED = 'textarea, [contenteditable="true"], input:not([type=checkbox], [type=radio], [type=range], [type=file], [type=color], [type=search], [enterkeyhint=search], [role=searchbox], [role=combobox])'
const valueOf = (node: Element) => (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement ? node.value : node.textContent ?? '')

/**
 * Whether text was typed and not taken back. Fields that left with a step of the form still count,
 * unless they left once sent. One that stays after saving says so itself, with `data-dirty`.
 */
function useTyped(content: RefObject<HTMLElement | null>): () => boolean {
  const fields = useRef(new Map<HTMLElement, { before: string; now: string; sent?: string }>())
  useEffect(() => {
    const node = content.current
    if (!node) return
    const note = (event: Event) => {
      const field = event.target
      if (!(field instanceof HTMLElement) || !field.matches(TYPED) || field.closest('[role=search], [data-kept]')) return
      const now = valueOf(field)
      const known = fields.current.get(field)
      if (known) known.now = now
      else fields.current.set(field, { before: event.type === 'focusin' ? now : '', now })
    }
    const send = (event: Event) => {
      for (const [field, value] of fields.current) if ((event.target as Element).contains(field)) value.sent = value.now
    }
    node.addEventListener('focusin', note)
    node.addEventListener('input', note)
    node.addEventListener('submit', send)
    return () => {
      node.removeEventListener('focusin', note)
      node.removeEventListener('input', note)
      node.removeEventListener('submit', send)
    }
  }, [content])
  return useCallback(() => [...fields.current].some(([field, { before, now, sent }]) => {
    if (field.dataset.dirty) return field.dataset.dirty === 'true'
    return before.trim() !== now.trim() && (field.isConnected || sent !== now)
  }), [])
}

/** Sheets on the screen: the strip iOS leaves under the app takes their colour while there is one. */
let onScreen = 0
function useSheetStrip(phone: boolean) {
  useLayoutEffect(() => {
    if (!phone) return
    const root = document.documentElement
    if (!Number.parseFloat(root.style.getPropertyValue('--sg-viewport-gap'))) return
    onScreen += 1
    root.dataset.sheetStrip = ''
    return () => { if (--onScreen === 0) delete root.dataset.sheetStrip }
  }, [phone])
}

/**
 * The window moves with the keyboard: its new place is known at once (lib/viewport.ts), so it starts
 * from where it was seen and goes there in step with the app behind. A sheet keeps its bottom edge
 * on the keyboard all the way, its actions with it, and its height changes from the top. The field
 * being filled then scrolls clear of the header and the footer.
 */
function useKeyboardFollow(content: RefObject<HTMLElement | null>, enabled: boolean, sheet: boolean) {
  const open = useKeyboardOpen()
  const follow = useRef<() => void>(undefined)
  useEffect(() => {
    const node = content.current
    if (!node || !enabled) return
    let movement: Animation | null = null
    /** Its place in the page's layout, which neither the finger nor its entrance moves. */
    const place = () => ({ bottom: node.offsetTop + node.offsetHeight, height: node.offsetHeight })
    let settled = place()
    const observer = new ResizeObserver(() => { if (!movement) settled = place() })
    observer.observe(node)
    follow.current = () => {
      const before = movement
        ? { bottom: settled.bottom + new DOMMatrixReadOnly(getComputedStyle(node).transform).f, height: node.offsetHeight }
        : settled
      movement?.cancel()
      movement = null
      settled = place()
      const taller = settled.height - before.height
      const travel = before.bottom - settled.bottom + (sheet ? 0 : taller)
      if ((Math.abs(travel) > 24 || (sheet && Math.abs(taller) > 24)) && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        const shape = (height: number) => sheet ? { height: `${height}px`, maxHeight: `${height}px` } : {}
        const own = movement = node.animate([
          { transform: `translateY(${travel}px)`, ...shape(before.height) },
          { transform: 'none', ...shape(settled.height) },
        ], KEYBOARD_MOVE)
        void own.finished.then(() => {
          if (movement !== own) return
          movement = null
          settled = place()
          showField()
        }, () => undefined)
      }
      showField()
    }
    /** At each step of the movement: how far the content can scroll changes along the way. */
    const showField = () => {
      const field = document.activeElement
      if (!(field instanceof HTMLElement) || !node.contains(field) || !field.matches(TYPED)) return
      reveal(field, node)
      if (movement) requestAnimationFrame(showField)
    }
    const viewport = window.visualViewport
    const run = () => follow.current?.()
    // The height expected for the keyboard is corrected once the browser gives the real one.
    viewport?.addEventListener('resize', run)
    return () => { observer.disconnect(); movement?.cancel(); viewport?.removeEventListener('resize', run); follow.current = undefined }
  }, [content, enabled, sheet])
  useLayoutEffect(() => { follow.current?.() }, [open])
}

/**
 * The first control takes the focus, as in any window. Next to a title that is its info button, whose
 * tooltip would open over a window nobody has read yet: the control after it, then.
 */
function skipInfo(event: Event, layer: HTMLElement | null) {
  const controls = [...layer?.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, [tabindex]') ?? []]
    .filter((node) => node.tabIndex >= 0 && !node.matches(':disabled, [type=hidden]') && node.getClientRects().length > 0)
  if (!controls[0]?.matches('[data-info]')) return
  event.preventDefault()
  controls.find((node) => !node.matches('[data-info]'))?.focus({ preventScroll: true })
}

/** `scrollIntoView` would also scroll the page iOS keeps behind the keyboard. */
function reveal(field: HTMLElement, layer: HTMLElement) {
  for (let node = field.parentElement; node && node !== layer.parentElement; node = node.parentElement) {
    if (node.scrollHeight <= node.clientHeight + 1 || !/auto|scroll/.test(getComputedStyle(node).overflowY)) continue
    const box = node.getBoundingClientRect()
    const own = field.getBoundingClientRect()
    if (own.bottom > box.bottom - 16) node.scrollTop += Math.min(own.bottom - box.bottom + 16, own.top - box.top - 16)
    else if (own.top < box.top + 16) node.scrollTop -= box.top + 16 - own.top
    return
  }
}

function OpenContent({
  root, size = 'auto', width, busy = false, sticky = false, dirty, initialFocus = 'rest', className, style, children, ref,
  onOpenAutoFocus, onInteractOutside, onEscapeKeyDown, ...props
}: SheetContentProps & { root: { modal: boolean; close: () => void } }) {
  const phone = usePhoneLayout()
  const touch = useBackClosesLayers()
  const content = useRef<HTMLDivElement>(null)
  const scrim = useRef<HTMLDivElement>(null)
  const [asking, setAsking] = useState(false)
  const typed = useTyped(content)
  const rests = touch && initialFocus === 'rest'
  const opening = useRef(rests)

  const dismiss = (button = false) => {
    if (busy || (sticky && !button)) return false
    if (dirty ?? typed()) {
      setAsking(true)
      return false
    }
    root.close()
    return true
  }

  useSheetDrag(content, { toward: 'down', enabled: phone && !busy, onDismiss: () => dismiss(), scrim: () => scrim.current })
  useOverlayHistory(true, () => dismiss())
  useSheetStrip(phone)
  useKeyboardFollow(content, touch, phone)

  useLayoutEffect(() => {
    // A field that asked for focus before the window could refuse it: the keyboard has not moved yet.
    if (opening.current && content.current?.contains(document.activeElement) && document.activeElement?.matches(TYPED)) content.current.focus({ preventScroll: true })
    const frame = requestAnimationFrame(() => { opening.current = false })
    return () => cancelAnimationFrame(frame)
  }, [])
  useExit(() => [scrim.current, content.current])

  /** The keyboard was up when the finger came down: by the time the press counts, it may not be. */
  const typing = useRef(false)
  useEffect(() => {
    const note = () => { typing.current = keyboardIsOpen() }
    document.addEventListener('pointerdown', note, { capture: true })
    return () => document.removeEventListener('pointerdown', note, { capture: true })
  }, [])

  const latestDismiss = useRef(dismiss)
  useLayoutEffect(() => { latestDismiss.current = dismiss })
  const panel = useMemo<Panel>(() => ({ dismiss: () => latestDismiss.current(true), phone }), [phone])

  return (
    <PanelContext.Provider value={panel}>
      <OpeningContext.Provider value={opening}>
        {root.modal ? <Dialog.Overlay ref={scrim} className="sg-scrim" /> : null}
        <Dialog.Content
          tabIndex={-1}
          {...props}
          ref={(node) => {
            content.current = node
            if (typeof ref === 'function') return ref(node)
            if (ref) ref.current = node
          }}
          data-size={size}
          className={cx(phone ? 'sg-sheet' : 'sg-window', className)}
          style={width ? { ...style, '--sheet-width': width } as typeof style : style}
          onOpenAutoFocus={(event) => {
            onOpenAutoFocus?.(event)
            if (event.defaultPrevented) return
            if (!rests) return skipInfo(event, content.current)
            event.preventDefault()
            content.current?.focus({ preventScroll: true })
          }}
          onInteractOutside={(event) => {
            onInteractOutside?.(event)
            if (event.defaultPrevented) return
            const target = event.target
            // A notification is above every layer, not outside this one. Closed by this very press, it
            // has left the tray by now.
            if (busy || sticky || !root.modal || (target instanceof Element && target.closest('[data-toast], [data-toaster]'))) return event.preventDefault()
            if (event.detail.originalEvent.type === 'focusin') return
            if (touch && typing.current) {
              event.preventDefault()
              lowerKeyboard()
            } else if (dirty ?? typed()) {
              event.preventDefault()
              setAsking(true)
            }
          }}
          onEscapeKeyDown={(event) => {
            onEscapeKeyDown?.(event)
            if (busy || sticky) event.preventDefault()
          }}
        >
          {phone ? <div className="sg-grabber" data-sheet-handle aria-hidden="true" /> : null}
          {children}
        </Dialog.Content>
        <Discard open={asking} onKeep={() => setAsking(false)} onDiscard={() => { setAsking(false); root.close() }} />
      </OpeningContext.Provider>
    </PanelContext.Provider>
  )
}

/** Asked instead of closing on what was typed. */
function Discard({ open, onKeep, onDiscard }: { open: boolean; onKeep: () => void; onDiscard: () => void }) {
  const t = useTranslate()
  return (
    <Root open={open} onOpenChange={(next) => { if (!next) onKeep() }}>
      <Question title={t('sheet.discard.title')} cancelLabel={t('sheet.discard.keep')}
        action={<Button variant="danger" onClick={onDiscard}>{t('sheet.discard.confirm')}</Button>}>
        {t('sheet.discard.body')}
      </Question>
    </Root>
  )
}

/**
 * A question and its answers, the body of ConfirmDialog. On a phone the answers fill the width, one
 * under the other, the action first and Cancel nearest the thumb.
 */
export function Question({ title, action, cancelLabel, busy = false, wide = false, children }: {
  title: string
  action: ReactNode
  /** Leave out once there is nothing left to cancel. */
  cancelLabel?: string
  busy?: boolean
  /** Holds a list, which scrolls. */
  wide?: boolean
  children: ReactNode
}) {
  return (
    <Content width={wide ? '38rem' : '26rem'} size={wide ? 'full' : 'auto'} busy={busy}>
      <div className="shrink-0 px-5 pt-4 phone:pt-2 phone:text-center" data-sheet-handle>
        <Title className="text-[0.9375rem] font-semibold tracking-tight phone:text-[1.0625rem]">{title}</Title>
      </div>
      <Description asChild>
        <div className={cx('sg-sheet-body flex flex-col gap-2 py-3 text-sm text-ink-soft', !wide && 'phone:text-center')}>{children}</div>
      </Description>
      <div className="sg-question sg-sheet-end flex shrink-0 justify-end gap-2 px-4 pt-1 pb-4">
        {cancelLabel ? <Close asChild><Button variant="ghost" disabled={busy}>{cancelLabel}</Button></Close> : null}
        {action}
      </div>
    </Content>
  )
}

/** Title, what goes with it, and the way out, always at the same place. Also what a finger pulls. */
export function Header({ title, detail, hint, icon, onBack, action, busy = false, className, children }: {
  title: ReactNode
  /** One quiet line under the title: what the window is about. */
  detail?: ReactNode
  /** Behind an info icon, never a line of its own. */
  hint?: ReactNode
  icon?: ReactNode
  /** One step back inside the window. */
  onBack?: () => void
  /**
   * On a phone, words in place of the cross (`Sheet.Action`), over a sheet that is a menu: a finger
   * already closes it three ways, and a screen reader keeps a button.
   */
  action?: ReactNode
  busy?: boolean
  className?: string
  /** Controls before the close button. */
  children?: ReactNode
}) {
  const t = useTranslate()
  const panel = useContext(PanelContext)
  const touch = useBackClosesLayers()
  const menu = Boolean(action) && panel?.phone
  // Told apart from a submit: first of the form it may stand in, Enter in a field would press it.
  const close = <IconButton type="button" label={t('common.close')} disabled={busy} data-sheet-close className={menu ? 'sr-only' : undefined}
    onClick={touch ? () => { panel?.dismiss() } : undefined}><X size={18} /></IconButton>
  return (
    <header data-sheet-handle data-menu={menu ? '' : undefined} className={cx('sg-sheet-header', onBack && 'pl-1.5', className)}>
      {onBack ? <IconButton type="button" label={t('common.back')} onClick={onBack}><ChevronLeft size={20} /></IconButton> : null}
      {icon ? <span className="mr-1.5 shrink-0 text-accent">{icon}</span> : null}
      <div className="min-w-0">
        <Title className={cx('line-clamp-2 leading-snug font-semibold tracking-tight [overflow-wrap:anywhere]', panel?.phone ? 'text-[1.0625rem]' : 'text-[0.9375rem]')}>{title}</Title>
        {detail ? <div className="truncate text-xs text-ink-faint">{detail}</div> : null}
      </div>
      {hint ? <InfoHint label={typeof title === 'string' ? title : t('sheet.hint')}>{hint}</InfoHint> : null}
      <div className="ml-auto flex shrink-0 items-center gap-0.5">
        {children}
        {action}
        {touch ? close : <Close asChild>{close}</Close>}
      </div>
    </header>
  )
}

/** « Edit », « Customize »: what a sheet that is a menu offers beside its title. */
export function Action(props: ComponentPropsWithRef<'button'>) {
  return <button type="button" {...props} className={cx('sg-sheet-action type-15', props.className)} />
}

/** The part that scrolls. */
export function Body({ className, ...props }: ComponentPropsWithRef<'div'>) {
  return <div {...props} className={cx('sg-sheet-body', className)} />
}

/** Actions, always in sight: above the keyboard and the home indicator. */
export function Footer({ className, ...props }: ComponentPropsWithRef<'footer'>) {
  return <footer {...props} className={cx('sg-sheet-footer sg-sheet-end', className)} />
}

/**
 * For a field's `autoFocus`: whether it may take focus as it appears. Not while its window is
 * opening on a touch screen, where the keyboard would cover what was asked for; yes for a field
 * that appears later, from a tap inside the window.
 */
export function useOpeningFocus(): boolean {
  const opening = useContext(OpeningContext)
  // Read once: only the first render decides.
  return useState(() => !opening?.current)[0]
}
