import { Check } from 'lucide-react'
import type { ReactNode } from 'react'
import { usePhoneLayout } from '../../lib/viewport'
import { CutText } from './CutText'
import { cx } from './cx'
import { FieldLabel } from './Field'
import { ListRow } from './ListRow'

export interface Choice<T extends string> {
  value: T
  label: string
  hint?: string
  icon?: ReactNode
}

/**
 * Expanded choices for small explained option sets. Selects hide options and prevent comparison; a
 * few visible rows save opening. Dropdowns become preferable beyond roughly six choices. Use
 * radio-group semantics, not pressed buttons, so screen readers announce mutual exclusion. On a
 * phone they are the rows of a block, a tick on the one in force, and their hints are never cut.
 */
export function ChoiceList<T extends string>({
  label,
  value,
  options,
  onChange,
  wrapHints = false,
  across = false,
  explain,
}: {
  label: string
  value: T
  options: Choice<T>[]
  onChange: (value: T) => void
  /** Show hints whole where they carry the decision, such as in a narrow dialog. */
  wrapHints?: boolean
  /** Side by side on larger screens: an either-or, or names that need no explaining. */
  across?: boolean
  /** What the choice changes, behind the info mark of its label, on larger screens. */
  explain?: ReactNode
}) {
  const phone = usePhoneLayout()
  if (phone) return (
    <div>
      <span className="mb-1.5 block text-sm font-medium text-ink-soft">{label}</span>
      <div role="radiogroup" aria-label={label} className="list-group">
        {options.map((option) => (
          <ListRow key={option.value} role="radio" aria-checked={option.value === value} onClick={() => onChange(option.value)} icon={option.icon} title={option.label}
            detail={option.hint ? <span className="break-words whitespace-normal">{option.hint}</span> : undefined}
            trailing={option.value === value ? <Check aria-hidden size={19} strokeWidth={2.2} className="text-accent" /> : undefined} />
        ))}
      </div>
    </div>
  )
  const current = options.findIndex((option) => option.value === value)
  return (
    <div>
      <FieldLabel hint={explain}>{label}</FieldLabel>
      <div role="radiogroup" aria-label={label} className={across ? 'grid grid-cols-2 gap-2' : 'flex flex-col gap-2'}
        onKeyDown={(event) => {
          const step = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 0
          const next = options[(current + step + options.length) % options.length]
          if (!step || !next) return
          event.preventDefault()
          onChange(next.value)
          event.currentTarget.querySelectorAll<HTMLElement>('[role=radio]')[options.indexOf(next)]?.focus()
        }}>
        {options.map((option, index) => (
          <button key={option.value} type="button" role="radio" aria-checked={index === current} tabIndex={index === Math.max(0, current) ? 0 : -1} onClick={() => onChange(option.value)} className="desk-choice">
            {option.icon ? <span className="desk-choice-icon">{option.icon}</span> : null}
            <span className="min-w-0 flex-1">
              {across ? <span className="desk-choice-name">{option.label}</span> : <CutText text={option.label} className="desk-choice-name" />}
              {option.hint ? <span className={cx('desk-choice-hint', wrapHints ? 'break-words' : 'truncate')}>{option.hint}</span> : null}
            </span>
            {/* Always reserve checkmark space to prevent selection shifting labels. */}
            <span aria-hidden="true" className="w-4 shrink-0 text-accent">{index === current ? <Check size={16} /> : null}</span>
          </button>
        ))}
      </div>
    </div>
  )
}
