import * as Dialog from '@radix-ui/react-dialog'
import { ArrowRight, X } from 'lucide-react'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import notes from 'virtual:sillage-release-notes'
import { useLocale, useTranslate, type Locale } from '../../lib/i18n'
import { RELEASE_NOTES_PATH } from '../../lib/release-notes'
import { useTheme } from '../../lib/theme'
import { highlightsIn, inRange, type WhatsNewRange } from '../../lib/whats-new'
import { highlightImages, type Highlight } from '../../lib/whats-new-highlights'
import { Logo } from '../Logo'
import { ReleaseNote } from '../ReleaseNote'
import { Badge, Button, IconButton, cx } from '../ui'

const RELEASES_URL = 'https://github.com/MarlBurroW/sillage/releases'

/**
 * The window shown after an update: one slide per highlighted feature (capture on the left, two
 * sentences and a way to try it on the right; stacked on phones), then the notes of every release
 * in the range. Without highlights it is the notes alone, in a smaller window.
 */
export function WhatsNewDialog({ range, onClose }: { range: WhatsNewRange; onClose: () => void }) {
  const t = useTranslate()
  const navigate = useNavigate()
  const highlights = highlightsIn(range)
  const slides = highlights.length + 1
  const [index, setIndex] = useState(0)
  const track = useRef<HTMLDivElement>(null)
  const last = index === slides - 1
  const versions = range.from === null ? range.to : `${range.from} → ${range.to}`

  const go = (next: number) => {
    const element = track.current
    if (!element) return
    const bounded = Math.max(0, Math.min(next, slides - 1))
    const smooth = !matchMedia('(prefers-reduced-motion: reduce)').matches
    element.scrollTo({ left: bounded * element.clientWidth, behavior: smooth ? 'smooth' : 'auto' })
  }
  const leave = (to?: string) => {
    onClose()
    if (to) navigate(to)
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'ArrowRight') go(index + 1)
    else if (event.key === 'ArrowLeft') go(index - 1)
  }

  const allNotes = (
    <button
      type="button"
      onClick={() => leave(RELEASE_NOTES_PATH)}
      className="inline-flex items-center gap-1 text-sm text-ink-faint hover:text-ink"
    >
      {t('whatsNew.allNotes')}
    </button>
  )

  return (
    <Dialog.Root open onOpenChange={(open) => { if (!open) onClose() }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/60 backdrop-blur-[2px]" />
        <Dialog.Content
          aria-describedby={undefined}
          tabIndex={-1}
          onKeyDown={highlights.length ? onKeyDown : undefined}
          onOpenAutoFocus={(event) => {
            // The window speaks first: no button lit up before the reader chooses.
            event.preventDefault()
            ;(event.currentTarget as HTMLElement).focus()
          }}
          data-whats-new
          className={cx(
            'surface fixed z-50 flex flex-col overflow-hidden outline-none',
            'inset-0 sm:inset-auto sm:top-1/2 sm:left-1/2 sm:-translate-x-1/2 sm:-translate-y-1/2',
            'sm:rounded-xl sm:border sm:border-line sm:shadow-pop',
            highlights.length
              ? 'sm:h-[min(40rem,90dvh)] sm:w-[min(36rem,94vw)] md:h-[min(31rem,90dvh)] md:w-[min(56rem,94vw)]'
              : 'sm:max-h-[min(40rem,90dvh)] sm:w-[min(38rem,94vw)]',
          )}
        >
          <header className="flex items-center gap-2 border-b border-line py-2.5 pr-2.5 pl-4 pt-[max(0.625rem,env(safe-area-inset-top))]">
            <Logo size={18} className="shrink-0 text-accent" />
            <Dialog.Title className="text-[0.9375rem] font-semibold tracking-tight">{t('whatsNew.title')}</Dialog.Title>
            <span className="font-mono text-xs text-ink-faint">{versions}</span>
            <Dialog.Close asChild>
              <IconButton size="sm" label={t('common.close')} className="ml-auto">
                <X size={16} />
              </IconButton>
            </Dialog.Close>
          </header>

          {highlights.length ? (
            <>
              <div
                ref={track}
                onScroll={(event) => setIndex(Math.round(event.currentTarget.scrollLeft / event.currentTarget.clientWidth))}
                className="flex min-h-0 flex-1 snap-x snap-mandatory overflow-x-auto overflow-y-hidden overscroll-x-contain [scrollbar-width:none]"
              >
                {highlights.map((highlight, position) => (
                  <Slide
                    key={highlight.id}
                    highlight={highlight}
                    label={t('whatsNew.slide', { index: position + 1, total: slides })}
                    onTry={(to) => leave(to)}
                  />
                ))}
                <section
                  aria-roledescription={t('whatsNew.slideRole')}
                  aria-label={t('whatsNew.slide', { index: slides, total: slides })}
                  className="flex w-full shrink-0 snap-start flex-col overflow-y-auto px-5 py-4"
                >
                  <div className="mb-2 flex items-baseline justify-between gap-4">
                    <h2 className="text-lg font-semibold tracking-tight">{t('whatsNew.alsoTitle')}</h2>
                    {allNotes}
                  </div>
                  <Releases range={range} />
                </section>
              </div>
              <footer className="flex items-center gap-3 border-t border-line px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
                <div className="flex">
                  {Array.from({ length: slides }, (_, position) => (
                    <button
                      key={position}
                      type="button"
                      aria-label={position < highlights.length ? t(highlights[position]!.title) : t('whatsNew.alsoTitle')}
                      aria-current={position === index}
                      onClick={() => go(position)}
                      className={cx('group grid h-6 place-items-center', position === index ? 'w-8' : 'w-6')}
                    >
                      <span className={cx('h-[7px] rounded-full transition-[width,background-color]', position === index ? 'w-5 bg-accent' : 'w-[7px] bg-line-strong group-hover:bg-ink-faint')} />
                    </button>
                  ))}
                </div>
                <div className="ml-auto flex gap-2">
                  {/* On phones a swipe goes back. */}
                  <Button variant="ghost" className={cx('max-sm:hidden', index === 0 && 'invisible')} onClick={() => go(index - 1)}>
                    {t('whatsNew.previous')}
                  </Button>
                  <Button className="min-w-28" onClick={() => (last ? onClose() : go(index + 1))}>
                    {last ? t('whatsNew.done') : t('whatsNew.next')}
                  </Button>
                </div>
              </footer>
            </>
          ) : (
            <>
              <div className="min-h-0 flex-1 overflow-y-auto px-5 py-3">
                <Releases range={range} />
              </div>
              <footer className="flex items-center gap-3 border-t border-line px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
                {allNotes}
                <Button className="ml-auto min-w-28" onClick={onClose}>{t('whatsNew.done')}</Button>
              </footer>
            </>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function Slide({ highlight, label, onTry }: { highlight: Highlight; label: string; onTry: (to: string) => void }) {
  const t = useTranslate()
  const language = useLocale()
  const [theme] = useTheme()
  const images = highlightImages(highlight, theme === 'light' ? 'light' : 'dark', language)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => setAttempt(0), [theme, language])
  const image = images[attempt]

  return (
    <section
      aria-roledescription={t('whatsNew.slideRole')}
      aria-label={label}
      className="flex w-full shrink-0 snap-start flex-col md:flex-row"
    >
      {image ? (
        <figure
          className="relative grid min-h-0 flex-1 place-items-center overflow-hidden border-b border-line bg-sunken [container-type:size] md:flex-none md:basis-[58%] md:border-r md:border-b-0"
          style={{ backgroundImage: 'radial-gradient(110% 85% at 50% 0%, color-mix(in oklch, var(--sg-accent) 18%, transparent), transparent 70%)' }}
        >
          <img
            src={image}
            alt={t(highlight.alt)}
            onError={() => setAttempt((current) => current + 1)}
            className="max-h-[calc(100cqh-2.5rem)] max-w-[calc(100cqw-3rem)] rounded-lg border border-line shadow-pop"
          />
        </figure>
      ) : null}
      <div className="flex flex-col items-start gap-1.5 px-5 py-4 md:flex-1 md:justify-center md:px-7">
        <p className="text-[0.6875rem] font-semibold tracking-wider text-accent uppercase">
          {t('whatsNew.kicker', { version: highlight.version.replace(/\.0$/, '') })}
        </p>
        <h2 className="text-lg font-semibold tracking-tight text-balance max-sm:text-xl">{t(highlight.title)}</h2>
        <p className="text-sm leading-relaxed text-pretty text-ink-soft max-sm:text-[0.9375rem]">{t(highlight.body)}</p>
        {highlight.action ? (
          <Button variant="secondary" className="mt-2" onClick={() => onTry(highlight.action!.to)}>
            {t(highlight.action.label)}
            <ArrowRight size={15} aria-hidden />
          </Button>
        ) : null}
      </div>
    </section>
  )
}

/** Notes of every release in the range: the newest open, the others folded to their first sentence. */
function Releases({ range }: { range: WhatsNewRange }) {
  const t = useTranslate()
  const language = useLocale()
  const written = notes.filter((entry) => inRange(entry.version, range))
  // The installed release always has a row, even when its notes were not written in the repository.
  const releases = written.some((entry) => entry.version === range.to) ? written : [{ version: range.to }, ...written]
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set([range.to]))
  const foldable = releases.length > 1

  return (
    <div className="flex flex-col gap-3">
      {releases.map((entry) => (
        <ReleaseNote
          key={entry.version}
          release={{
            tag: `v${entry.version}`,
            name: `Sillage ${entry.version}`,
            publishedAt: '',
            body: notesIn(entry, language) ?? t('whatsNew.notesOnGithub', { url: `${RELEASES_URL}/tag/v${entry.version}` }),
            htmlUrl: `${RELEASES_URL}/tag/v${entry.version}`,
          }}
          badge={entry.version === range.to ? <Badge tone="positive">{t('releaseNotes.badge.installed')}</Badge> : null}
          open={!foldable || open.has(entry.version)}
          onToggle={foldable ? () => setOpen((current) => {
            const next = new Set(current)
            if (!next.delete(entry.version)) next.add(entry.version)
            return next
          }) : undefined}
        />
      ))}
    </div>
  )
}

/** The reader's language, else the other one: a release written in one language only still shows. */
function notesIn(entry: { en?: string; fr?: string }, language: Locale): string | undefined {
  return language === 'fr' ? entry.fr ?? entry.en : entry.en ?? entry.fr
}
