import { ChevronRight, CircleAlert, Info, TriangleAlert } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { CodeBlock } from './CodeBlock'
import { cx } from './cx'

const ICONS = {
  caution: <TriangleAlert size={14} aria-hidden="true" className="text-caution" />,
  critical: <CircleAlert size={14} aria-hidden="true" className="text-critical" />,
  info: <Info size={14} aria-hidden="true" className="text-ink-faint" />,
}

/**
 * Why a line is in the state it shows, whole, under it (`ListRow`'s `below`): the line keeps its
 * height, its place and its tag. One way out at its right, then what goes with it: the command to
 * run, or the last lines of what it wrote, folded. It leaves only when a check says so.
 *
 * It is read with the page, silently: a list of ten that failed would else say ten alerts over one
 * another as it opens. `live` is for the one that comes while somebody waits for it.
 */
export function RowCause({ tone = 'caution', icon, live = false, action, command, output, children }: {
  tone?: keyof typeof ICONS
  /** Another mark than that of its tone, for a line that is no warning: an hourglass, what is under way. */
  icon?: ReactNode
  /** Said aloud as soon as it is there: the answer to what was just pressed on this line. */
  live?: boolean
  /** One `Button size="low" variant="secondary"`. */
  action?: ReactNode
  command?: { code: string; label: string }
  output?: { text: string; label: string }
  children: ReactNode
}) {
  return (
    <>
      <div className="desk-cause">
        {icon ?? ICONS[tone]}
        <span role={live ? tone === 'critical' ? 'alert' : 'status' : undefined} data-selectable="" className="desk-cause-words">{children}</span>
        {action}
      </div>
      {command ? <CodeBlock code={command.code} label={command.label} /> : null}
      {output ? <Unfold label={output.label}><CodeBlock wrap code={output.text} label={output.label} className="max-h-48 overflow-y-auto" /></Unfold> : null}
    </>
  )
}

/** Something more, kept folded under its name until it is asked for. */
export function Unfold({ label, open: initially = false, children }: { label: string; open?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(initially)
  return (
    <div className="desk-unfold">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}><ChevronRight size={14} aria-hidden="true" className={cx(open && 'rotate-90')} />{label}</button>
      {open ? children : null}
    </div>
  )
}
