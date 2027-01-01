import type { CSSProperties, ReactNode } from 'react'
import { CutText, Tooltip, cx, useFinePointer } from '../ui'
import { radioKeys } from './radio-keys'
import './start.css'

export interface Pill<T extends string> {
  value: T
  label: string
  /** 16 px: a logo in `currentColor`, a project's mark, an icon. */
  mark: ReactNode
  /** The colour it is lit in once chosen, the accent otherwise. */
  tone?: string
  /** What there is to know before choosing it, a line each: under the pointer, or a finger that rests. */
  facts?: (string | null | undefined)[]
  /** What it takes before it can be used: an icon at its end, and the words for it. */
  needs?: { icon: ReactNode; say: string }
  /** Works, with something to read about it. */
  doubt?: boolean
}

/**
 * What one starts with, on a line above the field: an agent, a project, where a project comes from.
 * A group of radio buttons, so that the choice is one Tab stop and the arrows change it. They wrap
 * in the middle, whatever their number.
 */
export function Pills<T extends string>({ label, pills, value, onChange, end, ...data }: {
  label: string
  pills: Pill<T>[]
  value: T | null
  onChange: (value: T) => void
  /** After the last one, when the list goes on elsewhere. */
  end?: ReactNode
} & Record<`data-${string}`, string | undefined>) {
  const fine = useFinePointer()
  // A value that is not on the line (an agent since removed) leaves it reachable all the same.
  const stop = pills.some((pill) => pill.value === value) ? value : pills[0]?.value
  return (
    <div className="start-pills" {...data}>
      <div role="radiogroup" aria-label={label} className="contents" onKeyDown={radioKeys(pills.map((pill) => pill.value), onChange)}>
        {pills.map(({ value: own, label: name, mark, tone, facts, needs, doubt }) => {
          const said = facts?.filter((fact) => fact) as string[] | undefined
          return (
            <Tooltip key={own} disabled={!said?.length} label={fine ? <Facts name={name} facts={said ?? []} /> : [name, ...(said ?? [])].join(', ')}>
              <button
                type="button"
                role="radio"
                aria-checked={own === value}
                aria-label={needs ? `${name}, ${needs.say}` : name}
                tabIndex={own === stop ? 0 : -1}
                data-choice={own}
                data-off={needs ? '' : undefined}
                // A press on one leaves the caret in the field: one was writing, and goes on.
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => onChange(own)}
                className="start-pill"
                style={tone ? { '--start-tone': tone } as CSSProperties : undefined}
              >
                <span className="start-pill-mark">{mark}</span>
                {/* Its facts start with the name; without any, a cut one says itself. */}
                {said?.length ? <span className="truncate">{name}</span> : <CutText text={name} />}
                {needs ? <span aria-hidden="true" className="start-pill-needs">{needs.icon}</span> : null}
                {doubt && !needs ? <span aria-hidden="true" className="start-pill-doubt" /> : null}
              </button>
            </Tooltip>
          )
        })}
      </div>
      {end}
    </div>
  )
}

function Facts({ name, facts }: { name: string; facts: string[] }) {
  return (
    <span className="flex flex-col gap-0.5">
      <span className="font-medium">{name}</span>
      {facts.map((fact, index) => <span key={fact} className={cx(index > 0 && 'text-ink-soft')}>{fact}</span>)}
    </span>
  )
}
