import { Search, X } from 'lucide-react'
import { fieldAttributes } from '../../lib/field-kind'
import { useTranslate } from '../../lib/i18n'
import { keepTyping } from '../../lib/viewport'

/** Search at the top of a list, which it scrolls away with. */
export function SearchField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  const t = useTranslate()
  return (
    <label className="phone-search" role="search">
      <Search aria-hidden size={17} strokeWidth={1.9} className="shrink-0 text-ink-faint" />
      <input {...fieldAttributes('search')} type="search" aria-label={label} placeholder={label} value={value} onChange={(event) => onChange(event.target.value)} />
      {value ? <button type="button" aria-label={t('settings.search.clear')} onMouseDown={keepTyping} onClick={() => onChange('')} className="hit flex shrink-0 text-ink-faint"><X size={16} /></button> : null}
    </label>
  )
}
