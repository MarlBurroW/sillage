import * as Dialog from '@radix-ui/react-dialog'
import { ChevronLeft, X } from 'lucide-react'
import {
  createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState,
  type ComponentPropsWithRef, type ReactNode, type RefObject,
} from 'react'
import { giveFocus } from '../../lib/focus-ring'
import { useTranslate } from '../../lib/i18n'
import { modPressed } from '../../lib/keys'
import { useExit } from '../../lib/overlay-exit'
import { useBackClosesLayers, useOverlayHistory } from '../../lib/overlay-history'
import { useSheetDrag } from '../../lib/use-sheet-drag'
import { KEYBOARD_MOVE, keyboardIsOpen, lowerKeyboard, useKeyboardOpen, usePhoneLayout } from '../../lib/viewport'
import { Button, IconButton, buttonClass } from './Button'
import { cx } from './cx'
import { InfoHint } from './InfoHint'
import { STOOD_DOWN } from './stand-down'
import { TabStrip, type TabItem } from './TabStrip'

/**
 * The one window of the app: a sheet from the bottom on phones, a window in the middle of larger
 * screens. Radix Dialog under Radix's names, so its Trigger, Title, Description and Close work as
 * usual; `Content` brings the portal and the scrim with it.
 *
 *   import * as Sheet from '../ui/Sheet'
 *
 *   <Sheet.Root open={open} onOpenChange={setOpen}>
 *     <Sheet.Content width="form" busy={save.isPending}>
 *       <Sheet.Header title={…} hint={…} />
 *       <Sheet.Body>…</Sheet.Body>
 *       <Sheet.Footer missing={name ? null : { text: …, field: 'name' }}>
 *         <Sheet.Close asChild>…</Sheet.Close><Button>…</Button>
 *       </Sheet.Footer>
 *     </Sheet.Content>
 *   </Sheet.Root>
 *
 * What it does by itself: follows the finger and leaves with it, stays above the keyboard and clear
 * of the clock and the home indicator, closes on Back, asks before losing what was typed, opens on
 * touch without raising the keyboard, and plays its exit even when the parent drops it at once.
 *
 * On larger screens: one of four widths and a top that does not depend on its height, so nothing
 * moves as its content grows; the focus on the first field, then back where it came from; ⌘ or Ctrl
 * Enter for its action; and one way out for Escape, the cross and Cancel, which turns the foot into
 * the question when something would be lost.
 */

const OpenContext = createContext<{ open: boolean; modal: boolean; close: () => void; leaving: RefObject<(() => void) | null> } | null>(null)

interface Panel {
  /** A button of the window: closes it, or asks first. `false` when it stays. */
  dismiss: () => boolean
  phone: boolean
  /** Told by its foot, which then holds the question in place of its actions. */
  footed: (there: boolean) => void
}
const PanelContext = createContext<Panel | null>(null)
/** What the window asks before it loses what was typed; null as long as it has nothing to ask. */
const AskingContext = createContext<{ keep: () => void; discard: () => void } | null>(null)

/** Widths of larger screens, in rem: a question, a form, a form in two parts, something to browse. */
const WIDTHS = { question: 26, form: 30, parts: 40, browse: 56 }
export type SheetWidth = keyof typeof WIDTHS

/** Any other width goes to the nearest of the four: windows are of four sizes, not of twenty. */
function windowWidth(width: string): string {
  if (width in WIDTHS) return `${WIDTHS[width as SheetWidth]}rem`
  const asked = /^([\d.]+)rem$/.exec(width)
  if (!asked) return width
  const rem = Number(asked[1])
  return `${Object.values(WIDTHS).reduce((best, one) => Math.abs(one - rem) <= Math.abs(best - rem) ? one : best)}rem`
}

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
  /** Set by the open window where Escape, the cross and Cancel are one way out. */
  const leaving = useRef<(() => void) | null>(null)
  const context = useMemo(() => ({ open, modal, close: () => latest.current(false), leaving }), [open, modal])
  return (
    <OpenContext.Provider value={context}>
      <Dialog.Root open={open} onOpenChange={(next) => { if (!next && leaving.current) leaving.current(); else change(next) }} modal={modal}>{children}</Dialog.Root>
    </OpenContext.Provider>
  )
}

export const { Trigger, Title, Description, Close } = Dialog

export interface SheetContentProps extends Omit<ComponentPropsWithRef<typeof Dialog.Content>, 'forceMount'> {
  /** Height on a phone: that of the content, a steady tall one for lists, or all there is. */
  size?: 'auto' | 'tall' | 'full'
  /** Width on larger screens. In rem, it goes to the nearest of the four. */
  width?: SheetWidth | (string & {})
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

const FIELD = `${TYPED}, input[type=search], [role=combobox], [data-select], [role=spinbutton]`

/**
 * Where the keyboard starts in a window of a larger screen: its first field, the search of a list
 * included; else the first control of its content; else its action. Never the cross: Enter or Space,
 * pressed a moment too early, would close what one has just opened.
 */
function firstPlace(layer: HTMLElement): HTMLElement {
  const usable = (node: HTMLElement) => !node.matches(':disabled, [aria-disabled=true], [data-info], [data-sheet-close]') && node.tabIndex >= 0 && node.checkVisibility()
  const find = (from: Element | null, selector: string) => [...from?.querySelectorAll<HTMLElement>(selector) ?? []].find(usable)
  const foot = layer.querySelector('.sg-sheet-footer')
  const inside = [...layer.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, [tabindex]')]
    .find((node) => usable(node) && !node.closest('.sg-sheet-header, .sg-sheet-footer'))
  return find(layer, '[data-first]') ?? find(layer, FIELD) ?? inside ?? (foot ? actionOf(foot) ?? find(foot, 'button, a[href]') : undefined) ?? layer
}

/** Where the keyboard starts in a window that is nothing but its foot: its main action, else the button that submits it, else the last one. */
function actionOf(layer: Element): HTMLButtonElement | undefined {
  const buttons = [...layer.querySelectorAll<HTMLButtonElement>('button')].filter((node) => !node.matches(STOOD_DOWN) && node.checkVisibility())
  return buttons.find((node) => node.matches('.sg-primary')) ?? buttons.find((node) => node.type === 'submit') ?? buttons.at(-1)
}

/**
 * What ⌘ or Ctrl Enter runs: the window's main action, the dangerous one that answers its question,
 * else the button that says it submits. Found even while it is off, so that nothing runs in its
 * place: never « Cancel », nor whatever happens to stand last.
 */
function commandOf(foot: Element): HTMLButtonElement | undefined {
  const buttons = [...foot.querySelectorAll<HTMLButtonElement>('button')].filter((node) => node.checkVisibility())
  return buttons.find((node) => node.matches('.sg-primary')) ?? buttons.slice(-1).find((node) => node.matches('[data-danger]'))
    // Not `node.type`: a button that says nothing is a submit one too, and most of those close the window.
    ?? buttons.find((node) => node.getAttribute('type') === 'submit' && !node.matches('[data-ghost]'))
}

/** What had the focus last. A button turned off by the window it opens loses it before the window is drawn. */
let left: Element | null = null
if (typeof document !== 'undefined') document.addEventListener?.('focusout', (event) => { left = event.target as Element })

/**
 * What had the focus when the window opened, or what stands in for it once it is gone: its line, then
 * the page's title. A menu entry gives way to the key of its menu.
 */
function useOpener(enabled: boolean): () => HTMLElement | null {
  const [opener] = useState(() => {
    // Drawn as text by a test, there is nothing to come back to.
    if (typeof HTMLElement === 'undefined') return null
    const active = document.activeElement === document.body && left?.matches(':disabled') ? left : document.activeElement
    const menu = active?.closest('[role=menu]')
    const key = menu ? document.getElementById(menu.getAttribute('aria-labelledby') ?? '') : active
    if (!enabled || !(key instanceof HTMLElement) || key === document.body) return null
    return { key, line: key.closest<HTMLElement>('.desk-row, .desk-tr, [role=row], [role=treeitem], li') }
  })
  return () => {
    const there = (node: HTMLElement | null | undefined) => node?.isConnected && node.checkVisibility() ? node : null
    return there(opener?.key) ?? there(there(opener?.line)?.querySelector<HTMLElement>('a[href], button:not(:disabled), [tabindex]')) ?? there(document.querySelector<HTMLElement>('main h1, h1[tabindex]'))
  }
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
  onOpenAutoFocus, onCloseAutoFocus, onInteractOutside, onEscapeKeyDown, ...props
}: SheetContentProps & { root: { modal: boolean; close: () => void; leaving: RefObject<(() => void) | null> } }) {
  const phone = usePhoneLayout()
  const touch = useBackClosesLayers()
  const content = useRef<HTMLDivElement>(null)
  const scrim = useRef<HTMLDivElement>(null)
  const [asking, setAsking] = useState(false)
  const typed = useTyped(content)
  const rests = touch && initialFocus === 'rest'
  const opening = useRef(rests)
  const opener = useOpener(!phone)
  const [feet, setFeet] = useState(0)
  /** What was being filled when the window asked: it has the focus again if one goes on. */
  const asked = useRef<Element | null>(null)

  const dismiss = (button = false) => {
    if (busy || (sticky && !button)) return false
    if (dirty ?? typed()) {
      asked.current = document.activeElement
      setAsking(true)
      return false
    }
    root.close()
    return true
  }
  const keep = () => {
    setAsking(false)
    const back = asked.current
    // Once the foot has its actions again: the one pressed may have been Cancel.
    if (!phone) requestAnimationFrame(() => { if (content.current) giveFocus(back instanceof HTMLElement && back.isConnected && !back.matches('[data-sheet-close]') ? back : firstPlace(content.current)) })
  }
  const discard = () => {
    setAsking(false)
    root.close()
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
  const panel = useMemo<Panel>(() => ({
    dismiss: () => latestDismiss.current(true),
    phone,
    footed: (there) => setFeet((count) => count + (there ? 1 : -1)),
  }), [phone])

  const { leaving } = root
  useLayoutEffect(() => {
    // Pressed while the question is there, Escape goes back to what was typed: it never loses it.
    leaving.current = phone ? null : () => { if (asking) keep(); else dismiss(true) }
    return () => { leaving.current = null }
  })

  /** ⌘ or Ctrl Enter runs the window's action from anywhere in it, unless a field has a use for it. */
  const runAction = (event: KeyboardEvent) => {
    const layer = content.current
    if (!layer || asking || event.defaultPrevented || event.key !== 'Enter' || event.isComposing || !modPressed(event)) return
    // On the document: a click on its text, or a control that left, puts the focus nowhere, and the window over the page is still what one is in.
    const nowhere = root.modal && event.target === document.body && [...document.querySelectorAll('.sg-window:not([data-leaving])')].at(-1) === layer
    if (!nowhere && !(event.target instanceof Node && layer.contains(event.target))) return
    const foot = layer.querySelector('.sg-sheet-footer')
    const action = foot ? commandOf(foot) : undefined
    if (!foot || !action) return
    event.preventDefault()
    if (event.repeat) return
    if (!action.matches(':disabled, [aria-disabled=true]')) action.click()
    // Off, it says why: the shortcut goes where its reason leads.
    else foot.querySelector<HTMLElement>('.sg-sheet-missing')?.click()
  }
  const latestRun = useRef(runAction)
  useLayoutEffect(() => { latestRun.current = runAction })
  useEffect(() => {
    if (phone) return
    const run = (event: KeyboardEvent) => latestRun.current(event)
    document.addEventListener('keydown', run)
    return () => document.removeEventListener('keydown', run)
  }, [phone])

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
          style={width ? { ...style, '--sheet-width': phone || !root.modal ? width : windowWidth(width) } as typeof style : style}
          onOpenAutoFocus={(event) => {
            onOpenAutoFocus?.(event)
            if (event.defaultPrevented) return
            if (!rests && phone) return skipInfo(event, content.current)
            event.preventDefault()
            if (rests || !content.current) return content.current?.focus({ preventScroll: true })
            giveFocus(firstPlace(content.current), { still: true })
          }}
          onCloseAutoFocus={(event) => {
            onCloseAutoFocus?.(event)
            if (event.defaultPrevented || phone) return
            const back = opener()
            // Something else may have taken it on purpose as the window closed: another window, a field.
            const active = document.activeElement
            if (!back || (active && active !== document.body)) return
            event.preventDefault()
            if (back.matches('h1:not([tabindex])')) back.tabIndex = -1
            giveFocus(back)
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
          <AskingContext.Provider value={asking && !phone ? { keep, discard } : null}>
            {children}
            {asking && !phone && feet === 0 ? <DiscardFoot keep={keep} discard={discard} /> : null}
          </AskingContext.Provider>
        </Dialog.Content>
        {phone ? <Discard open={asking} onKeep={keep} onDiscard={discard} /> : null}
      </OpeningContext.Provider>
    </PanelContext.Provider>
  )
}

/** The same question on larger screens, in the window's own foot: nothing covers what it is about. */
function DiscardFoot({ keep, discard }: { keep: () => void; discard: () => void }) {
  const t = useTranslate()
  const first = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => { giveFocus(first.current) }, [])
  return (
    <div role="alertdialog" aria-label={t('sheet.discard.title')} className="sg-sheet-footer" data-asking="">
      <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink">{t('sheet.discard.title')}</span>
      {/* A ref to the button itself, which `Button` keeps to itself. */}
      <button ref={first} type="button" className={buttonClass({ variant: 'ghost' })} onClick={keep}>{t('sheet.discard.keep')}</button>
      <Button type="button" variant="danger" onClick={discard}>{t('sheet.discard.confirm')}</Button>
    </div>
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
 * under the other, the action first and Cancel nearest the thumb; elsewhere the focus is on Cancel,
 * the answer that changes nothing.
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
  const phone = usePhoneLayout()
  if (!phone) return (
    <Content width={wide ? 'parts' : 'question'} busy={busy}>
      <Header title={title} busy={busy} />
      <Description asChild>
        <div className="sg-sheet-body flex flex-col gap-2 text-sm text-ink-soft">{children}</div>
      </Description>
      <Footer>
        {cancelLabel ? <Close asChild><Button variant="ghost" disabled={busy} data-first="">{cancelLabel}</Button></Close> : null}
        {action}
      </Footer>
    </Content>
  )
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
export function Header<T extends string = string>({ title, detail, hint, icon, onBack, action, busy = false, tabs, tab = null, onTab, tabsPanel, className, children }: {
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
  /** The parts of the window, after its title; under it on a phone. `Panes` keeps the body still between them. */
  tabs?: TabItem<T>[]
  tab?: T | null
  onTab?: (tab: T) => void
  /** Id of what they show (`tabId`). */
  tabsPanel?: string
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
  const parts = tabs?.length ? <TabStrip<T> look={panel?.phone ? tabs.length > 3 ? 'chips' : 'segments' : 'bar'} label={typeof title === 'string' ? title : t('sheet.hint')} items={tabs} value={tab} onChange={onTab} panel={tabsPanel} className={panel?.phone ? undefined : 'desk-bar-tabs'} /> : null
  const bar = (
    <header data-sheet-handle data-menu={menu ? '' : undefined} className={cx('sg-sheet-header', onBack && 'pl-1.5', className)}>
      {onBack ? <IconButton type="button" label={t('common.back')} onClick={onBack}><ChevronLeft size={20} /></IconButton> : null}
      {icon ? <span className="mr-1.5 shrink-0 text-accent">{icon}</span> : null}
      <div className={parts && !panel?.phone ? 'sg-sheet-name' : 'min-w-0'}>
        <Title className={panel?.phone ? 'line-clamp-2 leading-snug font-semibold tracking-tight [overflow-wrap:anywhere] text-[1.0625rem]' : cx('text-sm font-semibold', parts ? 'truncate' : 'line-clamp-2 [overflow-wrap:anywhere]')}>{title}</Title>
        {detail ? <div className="truncate text-xs text-ink-faint">{detail}</div> : null}
      </div>
      {hint ? <InfoHint label={typeof title === 'string' ? title : t('sheet.hint')}>{hint}</InfoHint> : null}
      {panel?.phone ? null : parts}
      <div className="ml-auto flex shrink-0 items-center gap-0.5">
        {children}
        {action}
        {touch ? close : <Close asChild>{close}</Close>}
      </div>
    </header>
  )
  return panel?.phone && parts ? <>{bar}<div className="shrink-0 px-5 pt-3">{parts}</div></> : bar
}

/**
 * The parts of a window under its tabs. All are there, one in sight: the body keeps the height of the
 * tallest, and what was typed in one is still there on the way back.
 */
export function Panes<T extends string>({ value, panes, className }: { value: T; panes: Record<T, ReactNode>; className?: string }) {
  return (
    <div className="grid">
      {(Object.entries(panes) as [T, ReactNode][]).map(([id, pane]) => (
        <div key={id} inert={id !== value} className={cx('col-start-1 row-start-1 min-w-0', id !== value && 'invisible phone:hidden', className)}>{pane}</div>
      ))}
    </div>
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

/** What a form still needs before its action can run, and the field that takes it. */
export interface Missing {
  text: string
  /** Id or name of that field. */
  field?: string
}

/**
 * Actions, always in sight: above the keyboard and the home indicator. On larger screens it says at
 * its left what is `missing`, as a button that goes there, or a `status` in words. While the window
 * asks what to do with what was typed, the question takes its place.
 */
export function Footer({ className, missing, status, children, ...props }: ComponentPropsWithRef<'footer'> & { missing?: Missing | null | false; status?: ReactNode }) {
  const panel = useContext(PanelContext)
  const asking = useContext(AskingContext)
  const foot = useRef<HTMLElement>(null)
  const footed = panel?.footed
  useLayoutEffect(() => {
    footed?.(true)
    return () => footed?.(false)
  }, [footed])
  const reach = () => {
    const layer = foot.current?.closest<HTMLElement>('[role=dialog]')
    const name = missing ? missing.field : undefined
    const field = name ? layer?.querySelector<HTMLElement>(`#${CSS.escape(name)}, [name="${CSS.escape(name)}"]`) : layer ? firstPlace(layer) : null
    giveFocus(field, { ring: true })
  }
  const words = panel?.phone ? null : missing ? <button type="button" className="sg-sheet-missing" onClick={reach}>{missing.text}</button> : status
  return <>
    <footer {...props} ref={foot} hidden={asking !== null} className={cx('sg-sheet-footer sg-sheet-end', asking && 'hidden!', className)}>
      {words ? <span role="status" className="sg-sheet-says">{words}</span> : null}
      {children}
    </footer>
    {asking ? <DiscardFoot {...asking} /> : null}
  </>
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
