import { ChevronRight, type LucideIcon } from 'lucide-react'
import { Children, createContext, useContext, useEffect, useId, useRef, useState, type ComponentPropsWithRef, type ReactNode } from 'react'
import { useTranslate } from '../../lib/i18n'
import { usePhoneLayout } from '../../lib/viewport'
import { wsClient } from '../../lib/ws-client'
import { Badge, cx, InfoHint } from '../ui'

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
 */
export function RequestCard({ icon: Icon, title, detail, info, pending, canAnswer, outcome, aside, error, children, ...rest }: {
  icon: LucideIcon
  title: ReactNode
  /** Why it is asked, then facts about it: one short line each. */
  detail?: ReactNode
  /** What a newcomer may wonder, behind the info icon while the request is open. */
  info?: ReactNode
  pending: boolean
  /** The viewer is the one whose answer is expected. */
  canAnswer: boolean
  /** How it ended; `positive` when the user said yes. */
  outcome?: { label: string; positive: boolean } | null
  /** Replaces the outcome when a step remains, such as signing in to an installed server. */
  aside?: ReactNode
  error?: string | null
} & Omit<ComponentPropsWithRef<'div'>, 'title'>) {
  const t = useTranslate()
  const titleId = useId()
  const unconfirmed = useContext(UnconfirmedThread)
  return (
    <div {...rest} role="group" aria-labelledby={titleId} className="sg-request" data-awaiting={(pending && canAnswer) || undefined}>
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

      {children}

      {pending && !canAnswer && !unconfirmed ? <p className="mt-2 text-xs text-ink-faint">{t('request.ownerOnly')}</p> : null}
      {error ? <p role="alert" className="mt-2 text-xs sg-notice sg-notice-critical sg-notice-message">{error}</p> : null}
    </div>
  )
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
