import { Check } from 'lucide-react'
import type { KeyboardEvent } from 'react'
import type { AgentQuestion } from '@sillage/protocol'
import { giveFocus } from '../../lib/focus-ring'
import { bare } from '../../lib/keys'

/** Digits point at a choice (`RequestCard`): past nine there is none to write. */
const DIGITS = 9

/**
 * The choices of a question, on every screen but a phone's. Arrows go through them, and make the choice
 * where there is only one to make; past the last one comes the answer one writes. Enter takes the one
 * pointed at and goes on: to the next question, or to the agent.
 */
export function QuestionChoices({ question, selected, disabled, onToggle, onEnter }: {
  question: AgentQuestion
  selected: string[]
  disabled: boolean
  onToggle: (label: string) => void
  onEnter: (selected: string[]) => void
}) {
  const multi = question.multiSelect
  const labels = question.options.map((option) => option.label)
  const stop = Math.max(0, labels.findIndex((label) => selected.includes(label)))

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const group = event.currentTarget
    const choices = [...group.querySelectorAll<HTMLElement>('[data-choice]')]
    const at = choices.findIndex((choice) => choice === event.target)
    if (at === -1 || !bare(event.nativeEvent)) return
    if (event.key === 'Enter') {
      event.preventDefault()
      const label = labels[at]!
      onEnter(selected.includes(label) || (multi && selected.length > 0) ? selected : [label])
      return
    }
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
    if (!step) return
    event.preventDefault()
    const next = choices[at + step]
    if (!next) {
      if (step > 0) giveFocus(group.parentElement?.querySelector<HTMLElement>('input'), { ring: true })
      return
    }
    giveFocus(next, { ring: true })
    if (!multi && !selected.includes(labels[at + step]!)) onToggle(labels[at + step]!)
  }

  return (
    <div role={multi ? 'group' : 'radiogroup'} aria-label={question.question} data-choices="" className="ask-choices" onKeyDown={onKeyDown}>
      {question.options.map((option, index) => {
        const chosen = selected.includes(option.label)
        return (
          <button key={option.label} type="button" role={multi ? 'checkbox' : 'radio'} aria-checked={chosen} aria-keyshortcuts={index < DIGITS ? String(index + 1) : undefined} data-choice="" disabled={disabled}
            tabIndex={index === stop || multi ? 0 : -1} onClick={() => onToggle(option.label)} className="ask-choice">
            {!disabled && index < DIGITS ? <kbd aria-hidden="true">{index + 1}</kbd> : null}
            <span className="min-w-0 flex-1">
              <span className="block font-medium text-ink">{option.label}</span>
              {option.description ? <span className="block text-xs text-ink-faint">{option.description}</span> : null}
              {option.preview ? <pre className="sg-request-well mt-1.5 max-h-40 overflow-auto p-2 font-mono text-11 whitespace-pre pointer-coarse:max-h-none">{option.preview}</pre> : null}
            </span>
            <span aria-hidden="true" className="ask-mark">{chosen ? <Check size={16} /> : null}</span>
          </button>
        )
      })}
    </div>
  )
}
