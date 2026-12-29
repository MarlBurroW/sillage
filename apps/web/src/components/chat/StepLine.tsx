import { ChevronRight } from 'lucide-react'
import { useEffect, useRef, type ComponentPropsWithRef, type ReactNode } from 'react'
import { CutText, cx } from '../ui'

/**
 * One line of a thread, on every screen but a phone's: what the agent did, thought, planned or asked,
 * and what a turn changed. They are all drawn alike, 36 px high, their arrow on the edge of the prose
 * and their name 22 px further in, and those that follow each other touch. What it holds opens under
 * it; one that holds nothing is not a button. The calls themselves have their own markup (ToolCall),
 * on the same measures (styles/desk-thread.css).
 */
export function StepLine({ name, icon, detail, mono = false, end, keys, open = false, onToggle, onFound, label, className, bodyClassName, children, ...props }: Omit<ComponentPropsWithRef<'div'>, 'title'> & {
  name: string
  /** Where the name does not say it: a warning. */
  icon?: ReactNode
  /** Cut when there is no room, and whole in a tooltip then. */
  detail?: string | null
  mono?: boolean
  /** At the end of the line: figures, how it went, how long. */
  end?: ReactNode
  /** Buttons of its own, after `end`. */
  keys?: ReactNode
  open?: boolean
  onToggle?: () => void
  /**
   * What it holds stays in the page while it is closed, so that the search of the conversation finds it
   * there (ThreadSearch), and opens it with this. The setter itself, or another function that lasts.
   */
  onFound?: (open: true) => void
  /** What the button does, when its name alone would not say it. */
  label?: string
  bodyClassName?: string
}) {
  const body = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const node = body.current
    if (!node || !onFound) return
    const reveal = () => {
      // At once: the search goes to its match as soon as this returns, before the next render.
      node.hidden = false
      onFound(true)
    }
    node.addEventListener('reveal', reveal)
    return () => node.removeEventListener('reveal', reveal)
  }, [onFound])
  const words = <>
    {onToggle ? <ChevronRight size={14} aria-hidden="true" className="step-arrow" /> : null}
    {icon}
    <span className="step-name">{name}</span>
    {detail ? <CutText text={detail} className={cx('step-detail', mono && 'font-mono')} /> : <span className="flex-1" />}
    {end}
  </>
  return (
    <div {...props} className={cx('step', className)}>
      <div className="step-top">
        {onToggle
          ? <button type="button" className="step-line" aria-expanded={open} aria-label={label} onClick={onToggle}>{words}</button>
          : <div className="step-line" data-still="">{words}</div>}
        {keys ? <div className="step-keys">{keys}</div> : null}
      </div>
      {children && (open || onFound) ? <div ref={body} hidden={!open} data-folded={open ? undefined : ''} className={cx('step-body', bodyClassName)}>{children}</div> : null}
    </div>
  )
}

/** How long it took, on the same right edge from line to line. */
export const StepTime = ({ children }: { children: ReactNode }) => <span className="step-time">{children}</span>

/**
 * What a step leaves to somebody: a script to read again, a session to resume, an account to sign in
 * to. One frame, one sentence, one neutral button, under the step it is about.
 */
export function ThreadStrip({ icon, tone, title, action, children, ...props }: Omit<ComponentPropsWithRef<'div'>, 'title'> & {
  /** At 16 px. */
  icon: ReactNode
  tone?: 'caution' | 'critical' | 'accent'
  title?: ReactNode
  action?: ReactNode
}) {
  return (
    <div {...props} className="thread-strip" data-tone={tone}>
      <span aria-hidden="true" className="thread-strip-icon">{icon}</span>
      <div className="thread-strip-words">
        {title ? <p className="font-medium text-ink">{title}</p> : null}
        {children}
      </div>
      {action ? <div className="thread-strip-keys">{action}</div> : null}
    </div>
  )
}

/** Something that happened between two messages, across the thread. */
export function ThreadRule({ icon, children, ...props }: ComponentPropsWithRef<'div'> & { icon?: ReactNode }) {
  return <div {...props} className="thread-rule">{icon}<span className="min-w-0">{children}</span></div>
}

/** A line about the step above it: why it went through, that a script was read. Whole, on as many lines as it takes. */
export function ThreadNote({ icon, children, ...props }: ComponentPropsWithRef<'div'> & { icon: ReactNode }) {
  return <div {...props} className="thread-note">{icon}<span className="min-w-0 flex-1">{children}</span></div>
}
