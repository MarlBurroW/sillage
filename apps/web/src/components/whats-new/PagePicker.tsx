import { ChevronDown } from 'lucide-react'
import { useTranslate } from '../../lib/i18n'
import type { Highlight } from '../../lib/whats-new-highlights'
import { Button, cx, Menu, MenuChoices } from '../ui'

/** Many highlights can arrive together when several releases went by since the last visit. */
export function PagePicker({ highlights, index, go, phone = false }: {
  highlights: Highlight[]
  index: number
  go: (next: number) => void
  phone?: boolean
}) {
  const t = useTranslate()
  const labels = [...highlights.map((highlight) => t(highlight.title)), t('whatsNew.alsoTitle')]
  const pages = t('whatsNew.pages')
  // Beyond a handful of pages, dots squeeze the keys off a phone or become too small to hit.
  if (labels.length > 4) {
    const current = t('whatsNew.slide', { index: index + 1, total: labels.length })
    return (
      <Menu align="start" scrollable trigger={
        <Button variant="ghost" size="sm" className="mr-auto tabular-nums roomy:-ml-3" aria-label={`${pages}, ${current}`}>
          {current}
          <ChevronDown size={14} aria-hidden />
        </Button>
      }>
        <MenuChoices label={pages} value={String(index)} onChange={(value) => go(Number(value))}
          options={labels.map((label, position) => ({ value: String(position), label }))} />
      </Menu>
    )
  }
  return (
    <span role="group" aria-label={pages} className={phone ? 'flex' : 'desk-news-dots'}>
      {labels.map((label, position) => (
        <button
          key={position}
          type="button"
          tabIndex={phone ? undefined : -1}
          aria-label={label}
          aria-current={position === index ? 'step' : undefined}
          onClick={() => go(position)}
          className={phone ? cx('group grid h-6 place-items-center', position === index ? 'w-8' : 'w-6') : undefined}
        >
          {phone ? <span className={cx('h-[7px] rounded-full transition-[width,background-color]', position === index ? 'w-5 bg-accent' : 'w-[7px] bg-line-strong group-hover:bg-ink-faint')} /> : null}
        </button>
      ))}
    </span>
  )
}
