import { ChevronRight, CircleCheck, type LucideIcon } from 'lucide-react'
import { Children, createContext, Fragment, isValidElement, useContext, useEffect, useId, useRef, useState, type ComponentPropsWithRef, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import { focusComposer } from '../../lib/composer-focus'
import { giveFocus } from '../../lib/focus-ring'
import { formatDuration } from '../../lib/format'
import { useTranslate } from '../../lib/i18n'
import { digitOf } from '../../lib/keys'
import { answers } from '../../lib/shortcuts'
import { usePhoneLayout } from '../../lib/viewport'
import { wsClient } from '../../lib/ws-client'
import { Badge, cx, InfoHint } from '../ui'
import { StepLine, StepTime } from './StepLine'

/**
 * True under a thread the server has not confirmed yet (`ChatStream.confirmed`): its owner cannot
 * answer either, for as long as that lasts, and the cards must not send them to somebody else.
 */
export const UnconfirmedThread = createContext(false)

/**
 * The frame of every card a session shows when it needs the user: permission, question, MCP input,
 * plan, MCP server, skill, browser offer, sign-in, git token. One anatomy, so a person learns it once:
 *
 * - a header: the icon of what is asked, a sentence whose subject is who asks, then why;
 * - the explanation behind ⓘ, never as a paragraph;
 * - the content, aligned on the card's edge;
 * - `RequestActions`: the main answer first, the way out last; the other way round under a thumb.
 *
 * The coloured rim means one thing, an answer is expected from the person looking, and goes once it is
 * given; nothing else in the thread may wear it. Colours live in `.sg-request` (index.css).
 *
 * Off a phone it stands where the step that asked would (`withoutAskedSteps`), and once answered it is
 * a line of the thread like the steps around it, which opens on what was asked.
 */
export function RequestCard({ icon: Icon, title, detail, info, pending, canAnswer, outcome, answered, tookMs, aside, kept = false, error, children, ...rest }: {
  icon: LucideIcon
  title: string
  /** Why it is asked, then facts about it: one short line each. */
  detail?: ReactNode
  /** What a newcomer may wonder, behind the info icon while the request is open. */
  info?: ReactNode
  pending: boolean
  /** The viewer is the one whose answer is expected. */
  canAnswer: boolean
  /** How it ended; `positive` when the user said yes. */
  outcome?: { label: string; positive: boolean } | null
  /** What was answered, in a few words, for the line it leaves. */
  answered?: string | null
  /** How long the agent waited for it, where the call that asked is not in the thread to say so. */
  tookMs?: number
  /** Replaces the outcome when a step remains, such as signing in to an installed server. */
  aside?: ReactNode
  /** Its content stays in the page once answered: it leads elsewhere, and coming back must find it whole. */
  kept?: boolean
  error?: string | null
} & Omit<ComponentPropsWithRef<'div'>, 'title'>) {
  const t = useTranslate()
  const titleId = useId()
  const unconfirmed = useContext(UnconfirmedThread)
  const phone = usePhoneLayout()
  const card = useRef<HTMLDivElement>(null)
  const giveBack = useCaretBack(card, pending && canAnswer && !phone)

  if (!phone && !pending && !kept) {
    return <PastRequest {...rest} title={title} outcome={outcome} answered={answered} tookMs={tookMs} aside={aside}>
      {says(detail) ? <div className="flex flex-col gap-0.5">{detail}</div> : null}
      {children}
      {error ? <p role="alert" className="mt-2 text-xs sg-notice sg-notice-critical sg-notice-message">{error}</p> : null}
    </PastRequest>
  }
  const content = phone ? children : <div className="sg-request-body">{children}</div>
  return (
    <div {...rest} ref={card} role="group" aria-labelledby={titleId} className="sg-request" data-awaiting={(pending && canAnswer) || undefined}
      onKeyDown={phone ? undefined : (event) => onAnswerKeys(event, giveBack)}>
      <div className="flex items-start gap-2.5">
        <Icon size={16} className="mt-0.5 shrink-0 text-accent phone:mt-px phone:size-5" aria-hidden />
        <div className="min-w-0 flex-1">
          <p id={titleId} className={cx('text-sm font-medium break-words', pending ? 'phone:type-16 phone:font-semibold' : 'phone:type-15')}>{title}</p>
          {detail ? <div className="mt-0.5 flex flex-col gap-0.5 text-xs break-words text-ink-soft phone:type-13">{detail}</div> : null}
        </div>
        {aside ?? (pending
          ? info ? <span className="-my-1 pointer-coarse:-my-2"><InfoHint label={t('request.info')}>{info}</InfoHint></span> : null
          : outcome ? <Badge tone={outcome.positive ? 'positive' : 'neutral'}>{outcome.label}</Badge> : null)}
      </div>

      {content}

      {pending && !canAnswer && !unconfirmed ? <p className="mt-2 text-xs text-ink-faint">{t('request.ownerOnly')}</p> : null}
      {error ? <p role="alert" className="mt-2 text-xs sg-notice sg-notice-critical sg-notice-message">{error}</p> : null}
    </div>
  )
}

/** Whether there is anything to open the line on: a card gives its details in a fragment that may well be empty. */
const says = (node: ReactNode): boolean => Children.toArray(node).some((child) =>
  isValidElement<{ children?: ReactNode }>(child) && child.type === Fragment ? says(child.props.children) : true)

/** A request that was answered, or that nobody can answer any more: one line, as the step it stood for. */
function PastRequest({ title, outcome, answered, tookMs, aside, children, ...rest }: {
  title: string
  outcome?: { label: string; positive: boolean } | null
  answered?: string | null
  tookMs?: number
  aside?: ReactNode
  children: ReactNode
} & Omit<ComponentPropsWithRef<'div'>, 'title'>) {
  const [open, setOpen] = useState(false)
  return (
    <StepLine {...rest} name={title} className="sg-request-past" bodyClassName="sg-request-body"
      detail={[outcome?.label, answered].filter(Boolean).join(', ')}
      end={<>
        {outcome?.positive ? <CircleCheck size={14} aria-hidden="true" className="shrink-0 text-positive" /> : null}
        {tookMs === undefined ? null : <StepTime>{formatDuration(tookMs)}</StepTime>}
      </>}
      keys={aside} open={open} onToggle={says(children) ? () => setOpen(!open) : undefined} onFound={setOpen}>{children}</StepLine>
  )
}

/**
 * Answers without the mouse: a digit points at one of them, the choices of a question first, and Enter
 * gives it, as on any button; Escape goes back to the message, which keeps what was being written.
 */
function onAnswerKeys(event: KeyboardEvent<HTMLDivElement>, giveBack: () => void) {
  const card = event.currentTarget
  // What opens from it has its own keys, wherever React says it stands.
  if (event.defaultPrevented || !(event.target instanceof Element) || !card.contains(event.target)) return
  if (event.key === 'Escape') {
    event.preventDefault()
    giveBack()
    return
  }
  if (!answers(event.nativeEvent, 'pickAnswer')) return
  const nth = digitOf(event.nativeEvent)! - 1
  const group = event.target.closest('[data-choices]') ?? card.querySelector('[data-choices]')
  const answer = group
    ? group.querySelectorAll<HTMLButtonElement>('[data-choice]:not(:disabled)')[nth]
    : card.querySelectorAll<HTMLElement>('.sg-request-actions > :is(button, a)')[nth]
  if (!answer) return
  event.preventDefault()
  giveFocus(answer, { ring: true })
  // One that is chosen stays so, but where several can be.
  if (group && (answer.role === 'checkbox' || answer.ariaChecked !== 'true')) answer.click()
}

/** After an answer the caret is back in the message, unless the reader has gone elsewhere since. */
function useCaretBack(card: RefObject<HTMLDivElement | null>, asked: boolean): () => void {
  useEffect(() => {
    const node = card.current
    if (!asked || !node) return
    const page = node.parentElement
    let inside = node.contains(document.activeElement)
    // The button that answers goes with the card, and leaves the focus to nobody; some browsers never gave it to it.
    const follow = (event: Event) => { inside = event.target instanceof Node && node.contains(event.target) }
    document.addEventListener('focusin', follow)
    document.addEventListener('pointerdown', follow)
    return () => {
      document.removeEventListener('focusin', follow)
      document.removeEventListener('pointerdown', follow)
      if (inside && page?.isConnected) focusComposer(page)
    }
  }, [asked, card])
  return () => focusComposer(card.current)
}

/**
 * The answers, given in a fixed order: the main one, its alternatives, then the way out. On a narrow
 * card they fill the width. On a phone the way out comes first, on the left, the main answer beside
 * it under the thumb, and each alternative has a line of its own.
 */
export function RequestActions({ long = false, pinned = false, children }: {
  /** The answers are sentences: on a phone the main one takes the first line alone. */
  long?: boolean
  /** On a phone they stay at the bottom of the screen for as long as the card is on it. */
  pinned?: boolean
  children: ReactNode
}) {
  const phone = usePhoneLayout()
  const answers = Children.toArray(children)
  const [main, ...others] = answers
  const out = others.pop()
  return (
    <div className={cx('sg-request-actions mt-3 flex flex-wrap gap-2', pinned && 'sg-request-pinned')} data-long={long || undefined}>
      {!phone || !out ? answers : long ? [main, out, ...others] : [out, main, ...others]}
    </div>
  )
}

/** A label shortened on a narrow card, so the answers hold on one line; the button keeps the full one as its name. */
export function NarrowLabel({ wide, narrow }: { wide: string; narrow: string }) {
  return <><span className="sg-request-wide">{wide}</span><span className="sg-request-narrow">{narrow}</span></>
}

/**
 * Content one click away: what is long to read, or only edited now and then. An invalid field
 * inside opens it, as the browser cannot point at a field that is folded.
 */
export function RequestFold({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <details className="group min-w-0" open={open} onToggle={(event) => setOpen(event.currentTarget.open)} onInvalidCapture={() => setOpen(true)}>
      <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 rounded-sm py-1 text-xs text-ink-soft hover:text-ink focus-visible:outline-2 focus-visible:outline-accent pointer-coarse:py-3 [&::-webkit-details-marker]:hidden">
        <ChevronRight size={14} className="-ml-1 shrink-0 transition-transform group-open:rotate-90" aria-hidden />
        {label}
      </summary>
      <div className="mt-1.5 flex flex-col gap-4">{children}</div>
    </details>
  )
}

/**
 * One answer at a time: the pressed button shows the progress, the others stand down. It stays so
 * after the server accepted, until the resolved event folds into the thread: the display never
 * predicts the answer.
 */
export function useRequestAnswer<Name extends string>() {
  const t = useTranslate()
  const [sending, setSending] = useState<Name | null>(null)
  const [error, setError] = useState<string | null>(null)
  /** The answer met no server: what it says of the link is over once the link is back. */
  const lost = useRef(false)
  useEffect(() => wsClient.onReachable(() => {
    if (wsClient.reachable && lost.current) setError(null)
  }), [])

  const answer = async (name: Name, send: () => Promise<unknown>) => {
    setSending(name)
    setError(null)
    lost.current = false
    try {
      await send()
    } catch (err) {
      lost.current = err instanceof TypeError
      setError(err instanceof Error ? err.message : t('request.error'))
      setSending(null)
    }
  }

  return {
    answer,
    error,
    setError,
    busy: sending !== null,
    /** State of the button that gives this answer. */
    button: (name: Name) => ({ busy: sending === name, disabled: sending !== null && sending !== name }),
  }
}
