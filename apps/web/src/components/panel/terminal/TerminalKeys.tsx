import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ClipboardPaste, Copy } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslate } from '../../../lib/i18n'
import { cx } from '../../ui'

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
  const key = (label: ReactNode, action: () => void, options: { name?: string; active?: boolean } = {}) => (
    <button
      type="button"
      aria-label={options.name}
      aria-pressed={options.active}
      // Keep focus in the terminal: the soft keyboard stays open.
      onPointerDown={(event) => event.preventDefault()}
      onClick={action}
      className={cx(
        'flex h-8 min-w-9 shrink-0 items-center justify-center rounded-md border px-2 font-mono text-xs',
        options.active ? 'border-accent bg-accent text-accent-ink' : 'border-line bg-surface text-ink active:bg-surface-high',
      )}
    >
      {label}
    </button>
  )

  return (
    <div className="hidden shrink-0 items-center gap-1 overflow-x-auto border-t border-line bg-surface-high px-1.5 py-1 pointer-coarse:flex">
      {key(t('terminal.view.key.escape'), () => onKey('\x1b'))}
      {key('Tab', () => onKey('\t'))}
      {key('Ctrl', onToggleCtrl, { active: ctrl, name: t('terminal.keys.ctrl') })}
      {key('^C', () => onKey('\x03'), { name: t('terminal.keys.interrupt') })}
      {key(<ArrowLeft size={14} />, () => onArrow('D'), { name: t('terminal.keys.left') })}
      {key(<ArrowDown size={14} />, () => onArrow('B'), { name: t('terminal.keys.down') })}
      {key(<ArrowUp size={14} />, () => onArrow('A'), { name: t('terminal.keys.up') })}
      {key(<ArrowRight size={14} />, () => onArrow('C'), { name: t('terminal.keys.right') })}
      {['/', '|', '~', '-'].map((symbol) => (
        <span key={symbol} className="contents">{key(symbol, () => onKey(symbol))}</span>
      ))}
      {key(<ClipboardPaste size={14} />, onPaste, { name: t('terminal.view.paste.action') })}
      {key(<Copy size={14} />, onCopy, { name: t('terminal.view.copy.action') })}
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
