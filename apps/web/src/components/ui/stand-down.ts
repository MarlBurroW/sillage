import { useState, type ButtonHTMLAttributes, type FocusEvent, type SyntheticEvent } from 'react'

const nothing = (event: SyntheticEvent) => {
  event.preventDefault()
  event.stopPropagation()
}

/**
 * A button that does not answer for now. `disabled` would take the focus from it, and with it the
 * keyboard's place on the page: the one just pressed keeps it while its action runs (`busy`), and
 * then when there is nothing left to do (`disabled`, until one leaves it). It says so to a screen
 * reader, and lets every press go by: a click, the Enter of its form, the keys of the menu it opens.
 */
export function useStandDown<P extends ButtonHTMLAttributes<HTMLButtonElement>>({ disabled = false, ...props }: P, busy: boolean) {
  const [held, setHeld] = useState(false)
  const off = busy || (disabled && held)
  return {
    ...props,
    // What waits for its own end is not out of use, whatever its page also says of it.
    disabled: disabled && !off,
    'aria-disabled': off || props['aria-disabled'],
    'aria-busy': busy || props['aria-busy'],
    onFocus: (event: FocusEvent<HTMLButtonElement>) => { setHeld(true); props.onFocus?.(event) },
    onBlur: (event: FocusEvent<HTMLButtonElement>) => { setHeld(false); props.onBlur?.(event) },
    ...(off ? { onClick: nothing, onPointerDown: undefined, onKeyDown: undefined } : {}),
  }
}

/** One of these, whether or not it holds the focus, to whoever looks for a control that answers. */
export const STOOD_DOWN = ':disabled, [aria-disabled="true"]'

/** Its look: the same as `disabled`, except that what is busy keeps its colours. */
export const STANDS_DOWN = 'disabled:pointer-events-none aria-disabled:pointer-events-none'
export const FADED = 'disabled:opacity-45 aria-disabled:opacity-45'
