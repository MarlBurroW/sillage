import { typingIndicator } from '../../lib/typing-indicator'
import { TypingIndicator } from './TypingIndicator'

const SIZE = 22

/** The step follows the turn across gaps between messages and calls. */
export function TurnActivity({ label, announce = true }: { label: string | null; announce?: boolean }) {
  const variant = typingIndicator.use()
  // WebKit can clamp the scroll position between removing the icon and sizing a placeholder.
  // Reserve its height throughout the turn and unmount the animation when the agent stops.
  return (
    <div
      data-turn-activity=""
      className="box-content flex items-center gap-2 py-1 text-xs text-ink-faint phone:gap-2.5 phone:type-15 phone:text-ink-soft"
      style={{ minHeight: SIZE }}
      aria-hidden={!label || undefined}
      aria-live={announce && label ? 'polite' : undefined}
    >
      {label ? <>
        <TypingIndicator variant={variant} size={SIZE} />
        <span className="font-medium phone:font-normal roomy:truncate">{label}</span>
      </> : null}
    </div>
  )
}
