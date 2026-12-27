import { Check } from 'lucide-react'
import type { ReactNode } from 'react'
import { ListGroup, ListRow } from '../ui'

export interface RowChoice<T extends string> {
  value: T
  title: ReactNode
  /** A line under the title. It wraps: a reason cut short explains nothing. */
  detail?: ReactNode
  icon?: ReactNode
  /** Cannot be chosen, for what `detail` says: the row stays readable. */
  blocked?: boolean
  /** Opens something rather than being chosen. */
  opens?: boolean
}

/** One choice among a few, in a sheet: rows of a group, a tick on the one in force. */
export function ChoiceRows<T extends string>({ label, choices, value, onPick }: {
  /** Names the group for a screen reader. */
  label: string
  choices: RowChoice<T>[]
  value: T | null
  onPick: (value: T) => void
}) {
  return (
    <ListGroup>
      <div role="radiogroup" aria-label={label}>
        {choices.map((choice) => {
          const chosen = choice.value === value
          return (
            <ListRow key={choice.value} role={choice.opens ? undefined : 'radio'} aria-checked={choice.opens ? undefined : chosen} aria-disabled={choice.blocked || undefined}
              data-choice={choice.value}
              icon={choice.icon ? <span className={choice.blocked ? 'opacity-45' : undefined}>{choice.icon}</span> : undefined}
              title={<span className={choice.blocked ? 'text-ink-faint' : undefined}>{choice.title}</span>}
              detail={choice.detail ? <span className="block whitespace-normal">{choice.detail}</span> : undefined}
              trailing={chosen ? <Check aria-hidden size={19} strokeWidth={2.2} className="text-accent" /> : undefined}
              onClick={() => { if (!choice.blocked) onPick(choice.value) }} />
          )
        })}
      </div>
    </ListGroup>
  )
}
