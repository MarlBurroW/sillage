import { Check } from 'lucide-react'
import { useId, type CSSProperties, type ReactNode } from 'react'
import { CutText, cx } from '../ui'
import { Pressable } from '../ui/Pressable'

export interface Pick<T extends string> {
  value: T
  label: string
  /** At the end of its line, in a few words: what it adds, a sample of it. */
  detail?: ReactNode
  /** Drawn in what it chooses: a font. */
  style?: CSSProperties
  /** Over its name, in a grid of three (`pictured`). */
  picture?: ReactNode
}

/**
 * One look among several, on larger screens: every one in sight, applied as soon as it is reached so
 * that the preview beside them follows. A radio group: arrows go from one to the next, Tab passes over.
 */
export function Picks<T extends string>({ label, value, options, onChange, pictured = false, still = false, mark }: {
  label: string
  value: T
  options: Pick<T>[]
  onChange: (value: T) => void
  pictured?: boolean
  /** Pictures that move rest, but for the one under the pointer. */
  still?: boolean
  /** Name of the attribute that carries each value, for what looks for one. */
  mark?: `data-${string}`
}) {
  const id = useId()
  // A value none of them has must not take the group out of Tab's way.
  const reached = options.some((option) => option.value === value) ? value : options[0]?.value
  return (
    <div role="radiogroup" aria-label={label} className="desk-picks" data-pictured={pictured ? '' : undefined} data-still={still ? '' : undefined}
      onKeyDown={(event) => {
        const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0
        if (!step || event.metaKey || event.ctrlKey || event.altKey) return
        event.preventDefault()
        const radios = [...event.currentTarget.querySelectorAll<HTMLElement>('[role=radio]')]
        const index = radios.indexOf((event.target as HTMLElement).closest<HTMLElement>('[role=radio]')!)
        const next = (index + step + options.length) % options.length
        onChange(options[next]!.value)
        radios[next]?.focus()
      }}
    >
      {options.map((option, index) => (
        <Pressable key={option.value} role="radio" aria-checked={option.value === value} aria-label={option.label} aria-describedby={option.detail ? `${id}-${index}` : undefined}
          tabIndex={option.value === reached ? 0 : -1} onClick={() => onChange(option.value)} className="desk-pick" {...(mark ? { [mark]: option.value } : {})}>
          {option.picture}
          <CutText text={option.label} className={cx(!pictured && 'max-w-3/5 flex-[1_0_auto]')}><span style={option.style}>{option.label}</span></CutText>
          {option.detail ? <span id={`${id}-${index}`} className="desk-pick-detail" style={option.style}>{option.detail}</span> : null}
          {pictured ? null : <Check size={14} aria-hidden className="desk-pick-on" />}
        </Pressable>
      ))}
    </div>
  )
}
