import { Info, X } from 'lucide-react'
import { createContext, useContext, useRef, type ReactNode, type RefObject } from 'react'
import { useTranslate } from '../lib/i18n'
import { closeLayers, useBackClosesLayers } from '../lib/overlay-history'
import { useExit } from '../lib/overlay-exit'
import { dismissToast } from '../lib/toasts'
import { useSheetDrag } from '../lib/use-sheet-drag'
import { usePhoneLayout } from '../lib/viewport'
import { IconButton, cx } from './ui'

/** What the Toaster decides for the notification it shows. */
interface ToastPlace {
  /** Phones: one banner under the header, a tap opens it, a finger pushes it away. */
  phone: boolean
  /** Phones: read by now, it waits as a pill until it is tapped. */
  folded: boolean
  /** Notifications waiting behind this one. */
  others: number
  onUnfold: () => void
  onHeld: (held: boolean) => void
}
export const ToastPlaceContext = createContext<ToastPlace>({ phone: false, folded: false, others: 0, onUnfold: () => {}, onHeld: () => {} })

const TONES = {
  accent: { edge: 'border-accent/40', icon: 'text-accent', title: 'text-accent' },
  positive: { edge: 'border-positive/40', icon: 'text-positive', title: 'text-positive' },
  neutral: { edge: 'border-line', icon: 'text-ink-faint', title: 'text-ink-faint' },
  critical: { edge: 'border-critical/50', icon: 'text-critical', title: 'text-ink' },
} as const

export interface ToastFrameProps {
  id: string
  tone?: keyof typeof TONES
  icon: ReactNode
  /** What happened, as a short label. */
  title: string
  /** What it is about. */
  headline: ReactNode
  detail?: ReactNode
  /** What a tap on the banner does on a phone, which leaves out the button that says it. */
  open?: { label: string; run: () => void }
  /** Image shown in place of the icon in a phone's banner. */
  thumbnail?: string | null
  /** Answers given from the notification itself, on every screen. */
  answers?: ReactNode
  /** Large screens: under the text, files and the row of buttons. */
  children?: ReactNode
}

/** One notification: a card at the side of a large screen, a banner or its pill on a phone. */
export function ToastFrame(props: ToastFrameProps) {
  const { phone, folded } = useContext(ToastPlaceContext)
  if (!phone) return <ToastCorner {...props} />
  return folded ? <ToastPill {...props} /> : <ToastBanner {...props} />
}

/** The finger sends it away: to the right, and with `up` upwards or to the left as well. */
function useSwipeAway(ref: RefObject<HTMLElement | null>, id: string, { up, enabled, onHeld }: { up: boolean; enabled: boolean; onHeld?: (held: boolean) => void }) {
  const away = (to: string) => () => {
    ref.current?.style.setProperty('--toast-to', to)
    dismissToast(id)
  }
  useSheetDrag(ref, { toward: 'up', enabled: enabled && up, onDismiss: away('0 -120%'), onDragging: onHeld })
  useSheetDrag(ref, { toward: 'right', enabled, onDismiss: away('120% 0'), onDragging: onHeld })
  // From the corner of a large screen, only the nearest edge.
  useSheetDrag(ref, { toward: 'left', enabled: enabled && up, onDismiss: away('-120% 0'), onDragging: onHeld })
}

function ToastBanner({ id, tone = 'accent', icon, title, headline, open, thumbnail, answers }: ToastFrameProps) {
  const t = useTranslate()
  const { others, onHeld } = useContext(ToastPlaceContext)
  const frame = useRef<HTMLDivElement>(null)
  useExit(() => [frame.current])
  useSwipeAway(frame, id, { up: true, enabled: true, onHeld })
  const look = TONES[tone]
  return (
    <div ref={frame} role="status" data-toast className={cx('sg-toast surface pointer-events-auto relative w-full overflow-clip rounded-2xl border shadow-pop', look.edge)}>
      {/* The whole banner is the button, under the words so that they are read as text. */}
      {open ? <button type="button" aria-label={open.label} onClick={open.run} className="absolute inset-0 rounded-2xl active:bg-surface-high/60" /> : null}
      <div className="pointer-events-none relative flex min-h-14 items-center gap-3 py-1.5 pr-1 pl-3.5">
        {thumbnail
          ? <img src={thumbnail} alt="" className="size-10 shrink-0 rounded-md border border-line object-cover" />
          : <span className={cx('shrink-0', look.icon)}>{icon}</span>}
        <div className="min-w-0 flex-1">
          <p className={cx('truncate text-xs font-medium', look.title)}>{title}</p>
          {headline ? <div className="mt-0.5 line-clamp-2 text-sm leading-snug font-medium text-ink">{headline}</div> : null}
        </div>
        {others > 0 ? <span className="shrink-0 rounded-full bg-surface-high px-2 py-0.5 text-xs tabular-nums text-ink-soft">{t('toast.others', { count: others })}</span> : null}
        <IconButton label={t('common.close')} onClick={() => dismissToast(id)} className="pointer-events-auto"><X size={16} /></IconButton>
      </div>
      {answers ? <div className="relative px-3.5 pb-3 empty:hidden">{answers}</div> : null}
    </div>
  )
}

function ToastPill({ id, tone = 'accent', icon, title }: ToastFrameProps) {
  const t = useTranslate()
  const { others, onUnfold } = useContext(ToastPlaceContext)
  const frame = useRef<HTMLButtonElement>(null)
  useExit(() => [frame.current])
  useSwipeAway(frame, id, { up: true, enabled: true })
  const look = TONES[tone]
  return (
    <button ref={frame} type="button" data-toast data-toast-folded onClick={onUnfold}
      className="sg-toast surface pointer-events-auto relative flex min-h-9 max-w-full items-center gap-2 self-center rounded-full border border-line-strong px-3.5 text-xs font-medium text-ink-soft shadow-pop before:absolute before:-inset-2 active:bg-surface-high">
      <span className={cx('shrink-0 [&_svg]:size-3.5', look.icon)}>{icon}</span>
      <span className="truncate">{others > 0 ? t('toast.waiting', { count: others + 1 }) : title}</span>
    </button>
  )
}

function ToastCorner({ id, tone = 'accent', icon, title, headline, detail, children }: ToastFrameProps) {
  const t = useTranslate()
  const touch = useBackClosesLayers()
  const frame = useRef<HTMLDivElement>(null)
  useExit(() => [frame.current])
  useSwipeAway(frame, id, { up: false, enabled: touch })
  const look = TONES[tone]
  return (
    <div ref={frame} role="status" data-toast className="sg-toast desk-toast">
      <span className={cx('desk-toast-icon', look.icon)}>{icon}</span>
      <div className="min-w-0 flex-1">
        <p className="desk-toast-kind">{title}</p>
        {headline ? <div className="desk-toast-line">{headline}</div> : null}
        {detail ? <div className="desk-toast-detail">{detail}</div> : null}
        {children}
      </div>
      <IconButton size="sm" label={t('common.close')} onClick={() => dismissToast(id)}>
        <X size={16} />
      </IconButton>
    </div>
  )
}

/** One line that leaves by itself: nothing to open, nothing to close. */
export function SaidToast({ text }: { text: string }) {
  const frame = useRef<HTMLDivElement>(null)
  useExit(() => [frame.current])
  const phone = usePhoneLayout()
  return (
    <div ref={frame} role="status" data-toast data-toast-said className={cx('sg-toast', phone ? 'surface pointer-events-auto flex items-center gap-3 rounded-xl border border-line p-3.5 shadow-pop' : 'desk-toast')}>
      <Info size={phone ? 18 : 16} aria-hidden="true" className={cx('shrink-0 text-ink-faint', !phone && 'mt-0.5')} />
      <p className={phone ? 'text-sm text-ink' : undefined}>{text}</p>
    </div>
  )
}

/**
 * Runs what a notification leads to. Pages open under the layers in the way, so these close first;
 * one that asks before losing its text holds the page until it has its answer.
 */
export function leaveWith(id: string, go: () => void, { page = true }: { page?: boolean } = {}): void {
  const run = () => {
    dismissToast(id)
    go()
  }
  if (page) closeLayers(run)
  else run()
}
