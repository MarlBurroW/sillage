import { Search, X } from 'lucide-react'
import { useRef } from 'react'
import { fieldAttributes } from '../../lib/field-kind'
import { useTranslate } from '../../lib/i18n'
import { openPalette } from '../../lib/open-palette'
import { tourAnchor } from '../tour/anchors'
import { keepTyping, lowerKeyboard } from '../../lib/viewport'
import { ScreenButton } from '../ui'

/** Everything there is to find, from anywhere in the app: the palette of a computer. */
export function SearchButton() {
  const t = useTranslate()
  return <ScreenButton label={t('shell.search')} onClick={openPalette} {...tourAnchor('palette')}><Search aria-hidden /></ScreenButton>
}

/**
 * Search in the bar of a screen, over its first row: nothing below moves as it opens. Goes among the
 * children of a `ScreenHeader`, mounted by the very press that asks for it: iOS only raises its
 * keyboard for a field focused then.
 */
export function BarSearch({ label, value, onChange, onClose, focus }: {
  label: string
  value: string
  onChange: (value: string) => void
  /** Leaves the search, and what it filtered. */
  onClose: () => void
  /** Whether it opens to be typed in, rather than being found as it was left. */
  focus: boolean
}) {
  const t = useTranslate()
  const field = useRef<HTMLInputElement>(null)
  return (
    <div role="search" className="bar-search">
      <label className="bar-search-field">
        <Search aria-hidden size={17} strokeWidth={1.9} className="shrink-0 text-ink-faint" />
        <input ref={field} {...fieldAttributes('search')} type="search" autoFocus={focus} aria-label={label} placeholder={label} value={value}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) lowerKeyboard() }}
          className="min-w-0 flex-1 self-stretch bg-transparent text-ink outline-none placeholder:text-ink-faint" />
        {value ? (
          <button type="button" aria-label={t('board.search.clear')} onMouseDown={keepTyping} onClick={() => { onChange(''); field.current?.focus({ preventScroll: true }) }}
            className="hit flex shrink-0 text-ink-faint"><X size={16} /></button>
        ) : null}
      </label>
      <ScreenButton label={t('common.close')} onClick={onClose}><X /></ScreenButton>
    </div>
  )
}
