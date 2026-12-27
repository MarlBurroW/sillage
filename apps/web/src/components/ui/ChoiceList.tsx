import { Check } from 'lucide-react'
import type { ReactNode } from 'react'
import { usePhoneLayout } from '../../lib/viewport'
import { CutText } from './CutText'
import { cx } from './cx'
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
}: {
  label: string
  value: T
  options: Choice<T>[]
  onChange: (value: T) => void
  /** Show hints whole where they carry the decision, such as in a narrow dialog. */
  wrapHints?: boolean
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
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm font-medium text-ink-soft">{label}</span>
      <div role="radiogroup" aria-label={label} className="flex flex-col gap-1.5">
        {options.map((option) => {
          const selected = option.value === value
          return (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => onChange(option.value)}
              className={cx(
                'flex items-center gap-2.5 rounded-md border px-3 py-2 text-left transition-colors',
                selected
                  ? 'border-accent bg-accent-wash'
                  : 'border-line hover:border-line-strong hover:bg-surface-high',
              )}
            >
              {option.icon ? (
                <span className={cx('shrink-0', selected ? 'text-accent' : 'text-ink-faint')}>
                  {option.icon}
                </span>
              ) : null}
              <span className="min-w-0 flex-1">
                <CutText text={option.label} className={cx('block text-sm', selected ? 'text-ink' : 'text-ink-soft')} />
                {option.hint ? (
                  <span className={cx('block text-xs text-ink-faint', wrapHints ? 'break-words' : 'truncate')}>{option.hint}</span>
                ) : null}
              </span>
              {/* Always reserve checkmark space to prevent selection shifting labels. */}
              <span className="w-4 shrink-0 text-accent">
                {selected ? <Check size={16} /> : null}
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
