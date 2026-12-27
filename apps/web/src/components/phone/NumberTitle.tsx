import { cx } from '../ui'

/** The bar of a card or of a pull request: its number, joined by its title once that has left the page. */
export function NumberTitle({ number, title, past }: { number: number | string | undefined; title?: string; past: boolean }) {
  return (
    <span className="flex">
      <span className="shrink-0">#{number}</span>
      <span aria-hidden className={cx('ml-2 truncate transition-opacity duration-160', !past && 'opacity-0')}>{title}</span>
    </span>
  )
}
