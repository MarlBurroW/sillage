import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ClipboardPaste, Copy } from 'lucide-react'
import { useEffect, useRef, type ReactNode } from 'react'
import { edgeFade } from '../../../lib/edge-fade'
import { useTranslate } from '../../../lib/i18n'
import { cx } from '../../ui'

/** A held arrow repeats, like the key of a real keyboard. */
const REPEAT_AFTER_MS = 400
const REPEAT_EVERY_MS = 70

/**
 * Keys a touch keyboard lacks: Escape, Tab, Ctrl, arrows, and the symbols hidden behind its second
 * layer. Shown on coarse pointers only. Buttons never take focus, or the soft keyboard would close
 * on every press.
 */
export function TerminalKeys({
  ctrl,
  onToggleCtrl,
  onKey,
  onArrow,
  onPaste,
  onCopy,
}: {
  ctrl: boolean
  onToggleCtrl: () => void
  onKey: (sequence: string) => void
  onArrow: (direction: 'A' | 'B' | 'C' | 'D') => void
  onPaste: () => void
  onCopy: () => void
}) {
  const t = useTranslate()
  const repeat = useRef<{ timer: ReturnType<typeof setTimeout> | null; sent: boolean }>({ timer: null, sent: false })
  const stopRepeat = () => {
    if (repeat.current.timer !== null) clearTimeout(repeat.current.timer)
    repeat.current.timer = null
  }
  useEffect(() => stopRepeat, [])
  const startRepeat = (action: () => void) => {
    stopRepeat()
    repeat.current.sent = false
    const again = () => {
      repeat.current.sent = true
      action()
      repeat.current.timer = setTimeout(again, REPEAT_EVERY_MS)
    }
    repeat.current.timer = setTimeout(again, REPEAT_AFTER_MS)
  }

  const key = (label: ReactNode, action: () => void, options: { name?: string; active?: boolean; repeats?: boolean } = {}) => (
    <button
      type="button"
      aria-label={options.name}
      aria-pressed={options.active}
      // Keep focus in the terminal: the soft keyboard stays open.
      onPointerDown={(event) => {
        event.preventDefault()
        if (options.repeats) startRepeat(action)
      }}
      // A finger that starts to scroll the row cancels the press.
      onPointerUp={stopRepeat}
      onPointerCancel={stopRepeat}
      onPointerLeave={stopRepeat}
      onClick={() => {
        // The click that ends a repeated press would send one more.
        if (options.repeats && repeat.current.sent) repeat.current.sent = false
        else action()
      }}
      className={cx(
        'flex h-(--sg-control) phone:h-10 min-w-11 shrink-0 items-center justify-center rounded-md border px-2 font-mono text-xs',
        options.active ? 'border-accent bg-accent text-accent-ink' : 'border-line bg-surface text-ink active:bg-surface-high',
      )}
    >
      {label}
    </button>
  )

  return (
    <div className="hidden shrink-0 border-t border-line bg-surface-high pointer-coarse:block">
      <div ref={edgeFade} className="edge-fade flex items-center gap-1 px-1.5 py-1">
        {key(t('terminal.view.key.escape'), () => onKey('\x1b'))}
        {key('Tab', () => onKey('\t'))}
        {key('Ctrl', onToggleCtrl, { active: ctrl, name: t('terminal.keys.ctrl') })}
        {key('^C', () => onKey('\x03'), { name: t('terminal.keys.interrupt') })}
        {key(<ArrowLeft size={14} />, () => onArrow('D'), { name: t('terminal.keys.left'), repeats: true })}
        {key(<ArrowDown size={14} />, () => onArrow('B'), { name: t('terminal.keys.down'), repeats: true })}
        {key(<ArrowUp size={14} />, () => onArrow('A'), { name: t('terminal.keys.up'), repeats: true })}
        {key(<ArrowRight size={14} />, () => onArrow('C'), { name: t('terminal.keys.right'), repeats: true })}
        {['/', '|', '~', '-'].map((symbol) => (
          <span key={symbol} className="contents">{key(symbol, () => onKey(symbol))}</span>
        ))}
        {key(<ClipboardPaste size={14} />, onPaste, { name: t('terminal.view.paste.action') })}
        {key(<Copy size={14} />, onCopy, { name: t('terminal.view.copy.action') })}
      </div>
    </div>
  )
}

/** What Ctrl turns a typed character into, or null when it has no control code. */
export function controlCode(char: string): string | null {
  if (char.length !== 1) return null
  const upper = char.toUpperCase()
  const code = upper.charCodeAt(0)
  if (code >= 64 && code <= 95) return String.fromCharCode(code - 64)
  if (char === ' ') return '\x00'
  if (char === '?') return '\x7f'
  return null
}
