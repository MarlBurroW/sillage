import { X } from 'lucide-react'
import { useEffect, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { useLocale, useTranslate } from '../../lib/i18n'
import { RELEASE_NOTES_PATH } from '../../lib/release-notes'
import { useTheme } from '../../lib/theme'
import { highlightsIn, type WhatsNewRange } from '../../lib/whats-new'
import { highlightImages, type Highlight } from '../../lib/whats-new-highlights'
import { Button, IconButton, Tag } from '../ui'
import * as Sheet from '../ui/Sheet'
import { Releases } from './Releases'

/**
 * What an update brings, on a computer: one page per highlighted feature, its picture at the left,
 * two sentences and the way to try it at the right, then the notes of every release in the range.
 * The keys stay under the pointer from one page to the next. Without highlights, the notes alone.
 */
export function DeskWhatsNew({ range, onClose }: { range: WhatsNewRange; onClose: () => void }) {
  const t = useTranslate()
  const navigate = useNavigate()
  const highlights = highlightsIn(range)
  const versions = range.from === null ? range.to : `${range.from} → ${range.to}`
  const leave = (to: string) => {
    onClose()
    navigate(to)
  }
  const allNotes = t('whatsNew.allNotes')
  return (
    <Sheet.Root open onOpenChange={(open) => { if (!open) onClose() }}>
      {highlights.length > 0 ? <Pages highlights={highlights} range={range} versions={versions} onClose={onClose} onLeave={leave} /> : (
        <Sheet.Content width="parts" data-whats-new="">
          <Sheet.Header title={<>{t('whatsNew.title')} <span className="font-normal tabular-nums text-ink-faint">{versions}</span></>} />
          <Sheet.Body className="desk-news-notes"><Releases range={range} /></Sheet.Body>
          <Sheet.Footer>
            <Button variant="ghost" className="desk-foot-lead" onClick={() => leave(RELEASE_NOTES_PATH)}>{allNotes}</Button>
            <Button data-first="" onClick={onClose}>{t('whatsNew.done')}</Button>
          </Sheet.Footer>
        </Sheet.Content>
      )}
    </Sheet.Root>
  )
}

function Pages({ highlights, range, versions, onClose, onLeave }: {
  highlights: Highlight[]
  range: WhatsNewRange
  versions: string
  onClose: () => void
  onLeave: (to: string) => void
}) {
  const t = useTranslate()
  const [{ index, forward }, setPage] = useState({ index: 0, forward: true })
  const total = highlights.length + 1
  const highlight = highlights[index]
  const go = (next: number) => { if (next >= 0 && next < total && next !== index) setPage({ index: next, forward: next > index }) }
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return
    event.preventDefault()
    go(index + (event.key === 'ArrowRight' ? 1 : -1))
  }
  const page = (picture: ReactNode, words: ReactNode) => (
    // A new page is a new node: what enters slides from the side it comes from.
    <section key={index} aria-roledescription={t('whatsNew.slideRole')} aria-label={t('whatsNew.slide', { index: index + 1, total })} data-forward={forward ? '' : undefined} className="desk-news-page">
      {picture}
      <div className="desk-news-words">{words}</div>
    </section>
  )
  return (
    <Sheet.Content width="browse" data-whats-new="" aria-describedby={undefined} onKeyDown={onKeyDown} className="desk-news">
      <Sheet.Title className="sr-only">{t('whatsNew.title')} {versions}</Sheet.Title>
      {highlight ? page(
        <Picture highlight={highlight} />,
        <>
          <Tag>{t('whatsNew.release', { version: highlight.version.replace(/\.0$/, '') })}</Tag>
          <h2>{t(highlight.title)}</h2>
          <p>{t(highlight.body)}</p>
          {highlight.action ? <Button variant="secondary" onClick={() => onLeave(highlight.action!.to)}>{t(highlight.action.label)}</Button> : null}
        </>,
      ) : page(
        <div className="desk-news-picture desk-news-notes scroll-y" tabIndex={0} aria-label={t('whatsNew.notes')} role="group"><Releases range={range} /></div>,
        <>
          <Tag>{t('whatsNew.release', { version: versions })}</Tag>
          <h2>{t('whatsNew.alsoTitle')}</h2>
          <p>{t('whatsNew.also')}</p>
          <Button variant="secondary" onClick={() => onLeave(RELEASE_NOTES_PATH)}>{t('whatsNew.allNotes')}</Button>
        </>,
      )}
      {/* The focus stays on its key: what the page now holds is said beside it. */}
      <p aria-live="polite" className="sr-only">{t('whatsNew.slide', { index: index + 1, total })} {highlight ? t(highlight.title) : t('whatsNew.alsoTitle')}</p>
      <Sheet.Close asChild><IconButton label={t('common.close')} className="desk-news-close"><X size={18} /></IconButton></Sheet.Close>
      <footer className="desk-news-foot">
        <span role="group" aria-label={t('whatsNew.pages')} className="desk-news-dots">
          {Array.from({ length: total }, (_, position) => (
            <button key={position} type="button" tabIndex={-1} aria-label={position < highlights.length ? t(highlights[position]!.title) : t('whatsNew.alsoTitle')} aria-current={position === index ? 'step' : undefined} onClick={() => go(position)} />
          ))}
        </span>
        {index > 0 ? <Button variant="ghost" onClick={() => go(index - 1)}>{t('whatsNew.previous')}</Button> : null}
        <Button data-first="" onClick={() => (highlight ? go(index + 1) : onClose())}>{t(highlight ? 'whatsNew.next' : 'whatsNew.done')}</Button>
      </footer>
    </Sheet.Content>
  )
}

/** The capture in the reader's theme and language, or the next best one that loads; none, its ground alone. */
function Picture({ highlight }: { highlight: Highlight }) {
  const t = useTranslate()
  const language = useLocale()
  const [theme] = useTheme()
  const images = highlightImages(highlight, theme === 'light' ? 'light' : 'dark', language)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => setAttempt(0), [theme, language])
  const image = images[attempt]
  return (
    <figure className="desk-news-picture">
      {image ? <img src={image} alt={t(highlight.alt)} onError={() => setAttempt((current) => current + 1)} /> : null}
    </figure>
  )
}
