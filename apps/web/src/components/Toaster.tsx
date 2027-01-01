import { FileText, Monitor } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { useLocation, useNavigate } from 'react-router-dom'
import { showOverWall } from '../lib/activity'
import type { InAppNotification, NotificationRecordRef } from '@sillage/protocol'
import { useDecisions } from '../lib/decisions'
import { useTranslate } from '../lib/i18n'
import { lessMotion } from '../lib/less-motion'
import { type MachineRequest, dismissDecisionToasts, dismissSaidBy, dismissToast, pushToast, saidBy, sessionOnScreen, useToasts } from '../lib/toasts'
import { closeLayers } from '../lib/overlay-history'
import { useJump } from '../lib/phone-nav'
import { usePhoneLayout } from '../lib/viewport'
import { wsClient } from '../lib/ws-client'
import { Button } from './ui'
import { ActionRunToast } from './actions/ActionRunNotices'
import { CardLaunchToast } from './board/CardLaunchToast'
import { AppUpdatedToast } from './whats-new/AppUpdatedToast'
import { describeNotification, openNotificationTarget } from './notifications/describe'
import { NotificationActionButtons } from './notifications/NotificationActionButtons'
import { NeverAskToast } from './chat/NeverAskToast'
import { UnsentToast } from './chat/UnsentToast'
import { attachmentUrl } from './notifications/NotificationContent'
import { leaveWith, SaidToast, ToastFrame, ToastPlaceContext } from './ToastFrame'

/** Summarize beyond this count: screen-covering stacks are unreadable. */
const VISIBLE = 2
/** Long enough to read a banner; after that it folds, since it covers what the reader came for. */
const READ_MS = 6_000

/**
 * App toasts, under the header on phones. On larger screens one that waits for the reader stands at
 * the top right under the page's bar, where it covers no key and no Send; one that leaves by itself,
 * at the bottom right. Only actionable decisions, CLIs
 * waiting elsewhere and the end of action runs this tab launched belong here. Servers target
 * visible tabs and send system notifications to other devices.
 *
 * Out of the app's own layer, above every window: a request that arrives while a form is open can
 * be answered, and answering it is not a press outside the form (`data-toaster`).
 */
export function Toaster({ children }: {
  /** The prompt to reload on a new version, which shares the place on phones. */
  children?: ReactNode
}) {
  const all = useToasts()
  const { pathname, search } = useLocation()
  const session = sessionOnScreen(pathname, search)
  const toasts = useMemo(() => all.filter((toast) => !saidBy(session, toast.notification)), [all, session])
  const phone = usePhoneLayout()
  const { data: pending } = useDecisions('pending')
  useEffect(() => wsClient.onNotify((notification, record) => pushToast(notification, { record })), [])
  // Remove decisions resolved elsewhere through tabs, phones, or deadlines.
  useEffect(() => {
    if (pending) dismissDecisionToasts(new Set(pending.map((decision) => decision.id)))
  }, [pending])

  // The server tells only who does not follow a session; one just opened may be told all the same.
  useEffect(() => { if (session) dismissSaidBy(session) }, [all, session])

  if (phone) return <Tray phone toasts={toasts}>{children}</Tray>
  return (
    <>
      <Tray toasts={toasts.filter((toast) => !toast.passing)}>{children}</Tray>
      <Tray passing toasts={toasts.filter((toast) => toast.passing)} />
    </>
  )
}

/** One stack of notifications, at its own place. */
function Tray({ phone = false, passing = false, toasts, children }: { phone?: boolean; passing?: boolean; toasts: ReturnType<typeof useToasts>; children?: ReactNode }) {
  const t = useTranslate()
  const tray = useRef<HTMLElement>(null)
  const newest = toasts.at(-1)
  const { folded, onUnfold, onHeld } = useFolding(tray, phone && newest && !newest.passing ? `${newest.id} ${newest.at}` : null)
  const place = useMemo(
    () => ({ phone, folded, others: phone ? toasts.length - 1 : 0, onUnfold, onHeld }),
    [phone, folded, toasts.length, onUnfold, onHeld],
  )
  const shown = toasts.slice(phone ? -1 : -VISIBLE).reverse()
  const hidden = phone ? 0 : toasts.length - shown.length
  useClosingUp(tray, phone)
  useUnderBar(tray, phone, newest?.id)
  useUnderBars(tray, !phone && !passing)

  return createPortal(
    <section ref={tray} data-toaster data-passing={passing ? '' : undefined} className="sg-tray" aria-label={toasts.length > 0 ? t('toast.region') : undefined}
      // What keeps a modal window from hiding this from assistive technology; each toast announces itself.
      aria-live="off">
      {children}
      <ToastPlaceContext.Provider value={place}>
        {shown.map((toast) =>
          toast.notification.kind === 'machineRequest' ? (
            <MachineToast key={toast.id} id={toast.id} notice={toast.notification} />
          ) : toast.notification.kind === 'actionRun' ? (
            <ActionRunToast key={toast.id} id={toast.id} notice={toast.notification} />
          ) : toast.notification.kind === 'cardLaunch' ? (
            <CardLaunchToast key={toast.id} id={toast.id} notice={toast.notification} />
          ) : toast.notification.kind === 'appUpdated' ? (
            <AppUpdatedToast key={toast.id} id={toast.id} notice={toast.notification} />
          ) : toast.notification.kind === 'unsent' ? (
            <UnsentToast key={toast.id} id={toast.id} notice={toast.notification} />
          ) : toast.notification.kind === 'said' ? (
            <SaidToast key={`${toast.id} ${toast.at}`} text={toast.notification.text} />
          ) : toast.notification.kind === 'neverAsk' ? (
            <NeverAskToast key={toast.id} id={toast.id} />
          ) : (
            <ToastCard key={toast.id} id={toast.id} notification={toast.notification} record={toast.record} />
          ),
        )}
      </ToastPlaceContext.Provider>
      {hidden > 0 ? <p className="desk-toast desk-toast-more">{t('toast.more', { count: hidden })}</p> : null}
    </section>,
    document.body,
  )
}

/**
 * On a phone a banner says its piece, then waits as a pill: it must stay until answered
 * (lib/toasts.ts), and must not stay in the way. Opened again from the pill, it folds at the next
 * touch elsewhere. `key` names the banner, null for one that leaves by itself.
 */
function useFolding(tray: RefObject<HTMLElement | null>, key: string | null) {
  const [folded, setFolded] = useState(false)
  const [reopened, setReopened] = useState(false)
  const [held, setHeld] = useState(false)
  // A new one unfolds the place, whatever was there.
  const [known, setKnown] = useState(key)
  if (key !== known) {
    setKnown(key)
    if (!reopened) setFolded(false)
  }

  useEffect(() => {
    if (!key || folded || reopened || held) return
    const timer = setTimeout(() => {
      // Someone is on one of its buttons with a keyboard.
      if (!tray.current?.contains(document.activeElement)) setFolded(true)
    }, READ_MS)
    return () => clearTimeout(timer)
  }, [tray, key, folded, reopened, held])

  useEffect(() => {
    if (!reopened) return
    const onPress = (event: PointerEvent) => {
      if (event.target instanceof Node && tray.current?.contains(event.target)) return
      setReopened(false)
      setFolded(true)
    }
    document.addEventListener('pointerdown', onPress, { capture: true })
    return () => document.removeEventListener('pointerdown', onPress, { capture: true })
  }, [tray, reopened])

  const onUnfold = useCallback(() => { setFolded(false); setReopened(true) }, [])
  return { folded: key !== null && folded, onUnfold, onHeld: setHeld }
}

/**
 * On a phone, right under the bar of the page, whatever its height: a conversation's holds two rows
 * of buttons, which a banner must not cover.
 */
function useUnderBar(tray: RefObject<HTMLElement | null>, phone: boolean, newest: string | undefined) {
  const { pathname } = useLocation()
  useLayoutEffect(() => {
    if (!phone) return void tray.current?.style.removeProperty('--tray-bar')
    const measure = () => {
      const bar = [...document.querySelectorAll('.app-main header')].map((node) => node.getBoundingClientRect())
        .find(({ top, width, height }) => height > 0 && width > window.innerWidth / 2 && top < window.innerHeight / 8)
      if (bar && bar.bottom < window.innerHeight / 3) tray.current?.style.setProperty('--tray-bar', `${bar.bottom}px`)
      else tray.current?.style.removeProperty('--tray-bar')
    }
    measure()
    // The page just opened may still be loading.
    const later = setTimeout(measure, 500)
    return () => clearTimeout(later)
  }, [tray, phone, newest, pathname])
}

/**
 * On a larger screen: under all that stands at the top where the notifications go, whatever the page.
 * Its bar, the line its tabs take on a narrow one, the line of filters or figures under it, the bar
 * of a session opened over the wall. A height known in advance only holds for the first of these.
 */
const BARS = '[data-window-top], .desk-strip, .wall-band, .browser-bar, .git-head'
/** The desktop app has a bar of its own over the page, and a window over the wall starts a little lower. */
const APART = 48

function useUnderBars(tray: RefObject<HTMLElement | null>, on: boolean) {
  const { pathname, search } = useLocation()
  useLayoutEffect(() => {
    const node = tray.current
    if (!node || !on) return
    const followed = new Set<Element>()
    const measure = () => {
      if (node.childElementCount === 0) return
      const { left, right } = node.getBoundingClientRect()
      const bars = [...document.querySelectorAll(BARS)].filter((bar) => bar.checkVisibility({ visibilityProperty: true }))
      let bottom = 0
      for (const box of bars.map((bar) => bar.getBoundingClientRect()).sort((one, other) => one.top - other.top)) {
        // One against the next from the top of the window: a line of filters further down is the page's own.
        if (box.height > 0 && box.left < right && box.right > left && box.top <= bottom + APART) bottom = Math.max(bottom, box.bottom)
      }
      if (bottom > 0) node.style.setProperty('--tray-bar', `${bottom}px`)
      else node.style.removeProperty('--tray-bar')
      for (const bar of bars) {
        if (followed.has(bar)) continue
        followed.add(bar)
        sizes.observe(bar)
      }
    }
    // Its own size too: a notification that comes, or the panel that pushes it aside.
    const sizes = new ResizeObserver(measure)
    sizes.observe(node)
    sizes.observe(document.body)
    measure()
    // The page just opened may still be loading.
    const later = setTimeout(measure, 500)
    return () => { clearTimeout(later); sizes.disconnect() }
  }, [tray, on, pathname, search])
}

/** When one leaves, the others slide to their new place instead of jumping there. */
function useClosingUp(tray: RefObject<HTMLElement | null>, phone: boolean) {
  const places = useRef(new Map<Element, number>())
  useLayoutEffect(() => {
    const node = tray.current
    if (!node) return
    const still = lessMotion()
    const next = new Map<Element, number>()
    for (const toast of node.querySelectorAll<HTMLElement>(':scope > [data-toast]:not([data-leaving])')) {
      const top = node.offsetTop + toast.offsetTop
      const before = places.current.get(toast)
      if (before !== undefined && before !== top && !still) {
        toast.animate({ transform: [`translateY(${before - top}px)`, 'none'] }, { duration: phone ? 260 : 200, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' })
      }
      next.set(toast, top)
    }
    places.current = next
  })
}

function MachineToast({ id, notice }: { id: string; notice: MachineRequest }) {
  const jump = useJump()
  const t = useTranslate()
  const label = t(notice.readOnly ? 'notifications.notice.session' : 'signal.awaiting.go')
  const phone = usePhoneLayout()
  const navigate = useNavigate()
  const onWall = useLocation().pathname === '/wall' && !phone
  const status = notice.readOnly ? t('signal.awaiting') + ' · ' + t('machines.authorized') : t('signal.awaiting.you')
  const title = phone ? notice.device + ' · ' + status : status
  const open = () => leaveWith(id, () => {
    if (onWall) showOverWall(notice.conversationId, navigate)
    else jump(notice.path)
  }, { page: true })
  return <ToastFrame id={id} icon={<Monitor size={18} />} title={title} headline={notice.title}
    detail={[notice.device, notice.project].filter(Boolean).join(' · ')} open={{ label, run: open }}>
    <div className="desk-toast-keys"><Button size="low" variant="secondary" onClick={open}>{label}</Button></div>
  </ToastFrame>
}

function ToastCard({ id, notification, record }: { id: string; notification: InAppNotification; record?: NotificationRecordRef }) {
  const t = useTranslate()
  const navigate = useJump()
  const view = describeNotification(notification, t, record?.id)
  // Facts from a newer server: the system notification and the history still carry its text.
  if (!view) return null
  const Icon = view.icon
  const thumbnail = record?.attachments?.find((file) => file.inlineImage)
  const firstFile = record?.attachments?.[0]
  const open = () => leaveWith(id, () => openNotificationTarget(view.target, navigate), { page: 'to' in view.target })
  // A decision with many options answers from its dialog: a toast is no place for a row of six.
  const answers = record?.actions.length ? (
    <NotificationActionButtons notificationId={record.id} actions={record.actions} result={null} resolved={false} maxReplies={3}
      onActed={() => dismissToast(id)} onOpen={() => closeLayers(() => dismissToast(id))} />
  ) : null

  return (
    <ToastFrame
      id={id}
      icon={<Icon size={18} />}
      title={view.title}
      headline={view.headline}
      detail={view.detail}
      open={{ label: view.openLabel, run: open }}
      thumbnail={thumbnail ? attachmentUrl(thumbnail) : null}
      answers={answers}
    >
      {/* The first file as a shortcut, an image shown: what a run produced is often the point.
          The history holds the text and the other files. */}
      {thumbnail ? (
        <a href={attachmentUrl(thumbnail)} target="_blank" rel="noreferrer" className="mt-2 block w-fit">
          <img src={attachmentUrl(thumbnail)} alt={thumbnail.filename} className="max-h-24 rounded-md border border-line object-contain" />
        </a>
      ) : firstFile ? (
        <a href={attachmentUrl(firstFile)} target="_blank" rel="noreferrer" className="mt-2 flex w-fit max-w-full items-center gap-2 rounded-md border border-line bg-sunken px-2 py-1 text-xs hover:text-accent">
          <FileText size={14} className="shrink-0 text-ink-faint" /><span className="truncate">{firstFile.filename}</span>
        </a>
      ) : null}
      <div className="desk-toast-keys">
        <Button size="low" variant="secondary" onClick={open}>{view.openLabel}</Button>
        {answers}
        <Button size="low" variant="ghost" onClick={() => dismissToast(id)}>
          {t('toast.later')}
        </Button>
      </div>
    </ToastFrame>
  )
}
