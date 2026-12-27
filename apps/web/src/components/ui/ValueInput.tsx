import { useState, type ClipboardEvent, type InputHTMLAttributes } from 'react'
import { cx } from './cx'
import { inputClass } from './Field'
import { useOpeningFocus } from './Sheet'
import { fieldAttributes } from '../../lib/field-kind'

interface ValueInputProps extends Pick<InputHTMLAttributes<HTMLInputElement>, 'id' | 'aria-label' | 'aria-describedby' | 'placeholder' | 'required' | 'autoFocus' | 'enterKeyHint' | 'className'> {
  value: string
  onValue: (value: string) => void
  /** Shows dots in place of the text. */
  hidden: boolean
  /** What a value of one line has to look like, and how to say it. */
  pattern?: string
  title?: string
}

/**
 * The value of a secret or of a variable. A field of one line would drop the line breaks of what is pasted, and
 * break a private key without a word: it turns into a field of several lines as soon as the value has some.
 */
export function ValueInput({ value, onValue, hidden, pattern, title, autoFocus, className, ...props }: ValueInputProps) {
  // Each of the two fields takes the focus from the other, once somebody has typed.
  const [typed, setTyped] = useState(false)
  const mayFocus = useOpeningFocus()
  const change = (next: string) => {
    setTyped(true)
    onValue(next)
  }
  const paste = (event: ClipboardEvent<HTMLInputElement>) => {
    const text = event.clipboardData.getData('text').replace(/\r\n?/g, '\n')
    // One break at the end comes with any line copied whole, and is no part of the value.
    if (!/\n[^]/.test(text)) return
    event.preventDefault()
    const { selectionStart, selectionEnd } = event.currentTarget
    change(value.slice(0, selectionStart ?? 0) + text + value.slice(selectionEnd ?? value.length))
  }
  const shared = { ...fieldAttributes('code'), ...props, value, autoFocus: (autoFocus && mayFocus) || typed }
  return value.includes('\n') ? (
    <textarea {...shared} enterKeyHint={undefined} rows={4} onChange={(event) => change(event.target.value)}
      className={cx(inputClass, 'resize-none py-2 font-mono', hidden && '[-webkit-text-security:disc]', className)} />
  ) : (
    <input {...shared} type={hidden ? 'password' : 'text'} pattern={pattern} title={title}
      onChange={(event) => change(event.target.value)} onPaste={paste} className={cx(inputClass, 'font-mono', className)} />
  )
}
