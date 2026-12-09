import { ChevronRight, type LucideIcon } from 'lucide-react'
import { useId, useState, type ComponentPropsWithRef, type ReactNode } from 'react'
import { useTranslate } from '../../lib/i18n'
import { Badge, InfoHint } from '../ui'

/**
 * The frame of every card a session shows when it needs the user: permission, question, MCP input,
 * plan, MCP server, skill, browser offer, sign-in, git token. One anatomy, so a person learns it once:
 *
 * - a header: the icon of what is asked, a sentence whose subject is who asks, then why;
 * - the explanation behind ⓘ, never as a paragraph;
 * - the content, aligned on the card's edge;
 * - `RequestActions`: the main answer first, the way out last.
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
  return (
    <div {...rest} role="group" aria-labelledby={titleId} className="sg-request" data-awaiting={(pending && canAnswer) || undefined}>
      <div className="flex items-start gap-2.5">
        <Icon size={16} className="mt-0.5 shrink-0 text-accent" aria-hidden />
        <div className="min-w-0 flex-1">
          <p id={titleId} className="text-sm font-medium break-words">{title}</p>
          {detail ? <div className="mt-0.5 flex flex-col gap-0.5 text-xs break-words text-ink-soft">{detail}</div> : null}
        </div>
        {aside ?? (pending
          ? info ? <span className="-my-1 pointer-coarse:-my-2"><InfoHint label={t('request.info')}>{info}</InfoHint></span> : null
          : outcome ? <Badge tone={outcome.positive ? 'positive' : 'neutral'}>{outcome.label}</Badge> : null)}
      </div>

      {children}

      {pending && !canAnswer ? <p className="mt-2 text-xs text-ink-faint">{t('request.ownerOnly')}</p> : null}
      {error ? <p role="alert" className="mt-2 text-xs sg-notice sg-notice-critical sg-notice-message">{error}</p> : null}
    </div>
  )
}

/** The answers, in a fixed order: the main one, its alternatives, then the way out. On a narrow card they fill the width. */
export function RequestActions({ children }: { children: ReactNode }) {
  return <div className="sg-request-actions mt-3 flex flex-wrap gap-2">{children}</div>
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

  const answer = async (name: Name, send: () => Promise<unknown>) => {
    setSending(name)
    setError(null)
    try {
      await send()
    } catch (err) {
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
