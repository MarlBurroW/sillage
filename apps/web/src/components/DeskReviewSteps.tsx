import { Check, ChevronDown, ChevronRight, Eye, FoldVertical, UnfoldVertical } from 'lucide-react'
import { useId, useMemo, useRef, useState } from 'react'
import type { CheckpointFile, ReviewExcerpt, ReviewGuideDto, ReviewStep } from '@sillage/protocol'
import { giveFocus } from '../lib/focus-ring'
import { useTranslate } from '../lib/i18n'
import { CHANGE_KINDS, splitPath } from './panel/git/change-kind'
import type { Remarking } from './RemarkableLines'
import { RemarkLines } from './RemarkLines'
import { Button, IconButton, PageNotice, Tooltip, cx } from './ui'
import { useQuotedLines, type ReviewStepsProps, type ReviewStepsState } from './use-review-steps'
import '../styles/review-steps.css'

/**
 * The steps on larger screens, one drawing for the tool panel and for the page of a pull request:
 * each caller frames them, and says how wide they are (`@container`).
 */
export function DeskReviewSteps({ guide, steps, remarking, onAgain, stale }: ReviewStepsProps & { steps: ReviewStepsState }) {
  const t = useTranslate()
  const list = useRef<HTMLOListElement>(null)
  /** The key that was pressed leaves with the step: the keyboard goes on from the next one. */
  const goTo = (index: number) => requestAnimationFrame(() => {
    const head = list.current?.children[index]?.querySelector<HTMLElement>('.review-step-head')
    head?.scrollIntoView({ block: 'nearest' })
    giveFocus(head ?? null)
  })
  return (
    <>
      {stale ? (
        <PageNotice action={onAgain ? <Button size="low" variant="secondary" onClick={onAgain}>{t('review.again')}</Button> : undefined}>{t('review.stale')}</PageNotice>
      ) : null}
      <ol ref={list} className="review-steps">
        {guide.steps.map((step, index) => {
          const read = guide.read.includes(index)
          return (
            <Step
              key={index}
              guide={guide}
              step={step}
              number={index + 1}
              read={read}
              open={steps.open.has(index)}
              onToggle={() => steps.toggle(index)}
              onRead={onAgain && !read ? () => goTo(steps.markRead(index) ?? index) : undefined}
              onUnread={onAgain && read ? () => { steps.markUnread(index); goTo(index) } : undefined}
              remarking={remarking}
            />
          )
        })}
      </ol>
    </>
  )
}

function Step({ guide, step, number, read, open, onToggle, onRead, onUnread, remarking }: {
  guide: ReviewGuideDto
  step: ReviewStep
  number: number
  read: boolean
  open: boolean
  onToggle: () => void
  onRead?: () => void
  onUnread?: () => void
  remarking: Remarking
}) {
  const t = useTranslate()
  const body = useId()
  const byPath = useMemo(() => new Map(guide.files.map((file) => [file.path, file])), [guide.files])
  const quoted = [...new Set(step.excerpts.map((excerpt) => excerpt.path))]

  return (
    <li className="review-step" data-read={read ? '' : undefined}>
      <h3>
        <button type="button" aria-expanded={open} aria-controls={open ? body : undefined} onClick={onToggle} className="review-step-head">
          <span className="review-step-number">{read ? <Check size={12} aria-label={t('review.read.done')} /> : number}</span>
          <span className="min-w-0 flex-1">{step.rest ? t('review.rest.title') : step.title}</span>
          {step.attention ? <Tooltip label={t('review.attention')}><Eye size={16} className="shrink-0 text-caution" role="img" aria-label={t('review.attention')} /></Tooltip> : null}
          <ChevronDown size={14} aria-hidden="true" className={cx('shrink-0 text-ink-faint transition-transform', open && 'rotate-180')} />
        </button>
      </h3>
      {open ? (
        <div id={body} className="review-step-body">
          <p className="review-step-text text-ink-soft">{step.rest ? t('review.rest.summary') : <GuideText text={step.summary} />}</p>
          {step.attention ? <p className="review-step-text review-step-eye"><GuideText text={step.attention} /></p> : null}
          {quoted.map((path) => {
            const file = byPath.get(path)
            return file ? <QuotedFile key={path} guideId={guide.id} file={file} excerpts={step.excerpts.filter((excerpt) => excerpt.path === path)} remarking={remarking} /> : null
          })}
          {step.files.map((path) => {
            const file = byPath.get(path)
            return file ? <CoveredFile key={path} guideId={guide.id} file={file} remarking={remarking} /> : null
          })}
          {onRead ? <div><Button size="low" variant="secondary" icon={<Check size={14} />} onClick={onRead}>{t('review.read.mark')}</Button></div> : null}
          {onUnread ? <div><Button size="low" variant="ghost" onClick={onUnread}>{t('review.read.unmark')}</Button></div> : null}
        </div>
      ) : null}
    </li>
  )
}

function FileLine({ file }: { file: CheckpointFile }) {
  const t = useTranslate()
  const kind = CHANGE_KINDS[file.kind]
  const { dir, name } = splitPath(file.path)
  return <>
    <span title={t(kind.label)} aria-label={t(kind.label)} className={cx('shrink-0 font-mono text-11 font-medium', kind.tone)}>{kind.letter}</span>
    <span className="max-w-full truncate" title={file.path}>{name}</span>
    <span className="min-w-0 flex-1 truncate text-ink-faint">{dir.replace(/\/$/, '')}</span>
    {file.added ? <span className="shrink-0 text-positive tabular-nums">+{file.added}</span> : null}
    {file.removed ? <span className="shrink-0 text-critical tabular-nums">−{file.removed}</span> : null}
  </>
}

/** The lines a step quotes, and the file's whole diff on demand. */
function QuotedFile({ guideId, file, excerpts, remarking }: { guideId: string; file: CheckpointFile; excerpts: ReviewExcerpt[]; remarking: Remarking }) {
  const t = useTranslate()
  const [whole, setWhole] = useState(false)
  return (
    <section className="review-file" aria-label={file.path}>
      <div className="review-file-head">
        <FileLine file={file} />
        <IconButton size="sm" label={t(whole ? 'review.file.excerpt' : 'review.file.whole')} aria-pressed={whole} onClick={() => setWhole((value) => !value)}>
          {whole ? <FoldVertical size={14} /> : <UnfoldVertical size={14} />}
        </IconButton>
      </div>
      <FileLines guideId={guideId} file={file} excerpts={whole ? null : excerpts} remarking={remarking} />
    </section>
  )
}

/** A file no step explains: its lines unfold where it stands. */
function CoveredFile({ guideId, file, remarking }: { guideId: string; file: CheckpointFile; remarking: Remarking }) {
  const [open, setOpen] = useState(false)
  return (
    <section className="review-file" aria-label={file.path}>
      <button type="button" aria-expanded={open} onClick={() => setOpen((value) => !value)} className="review-file-head">
        <FileLine file={file} />
        <ChevronRight size={14} aria-hidden="true" className={cx('mr-2 shrink-0 text-ink-faint transition-transform', open && 'rotate-90')} />
      </button>
      {open ? <FileLines guideId={guideId} file={file} excerpts={null} remarking={remarking} /> : null}
    </section>
  )
}

function FileLines({ guideId, file, excerpts, remarking }: { guideId: string; file: CheckpointFile; excerpts: ReviewExcerpt[] | null; remarking: Remarking }) {
  const t = useTranslate()
  const { data, error, isPending, parsed, blocks, retry } = useQuotedLines(guideId, file.path, excerpts)
  if (isPending) return <p className="review-file-say" role="status">{t('git.changes.diffLoading')}</p>
  if (error) return <PageNotice tone="critical" action={<Button size="low" variant="secondary" onClick={retry}>{t('crash.retry')}</Button>}>{error.message}</PageNotice>
  return (
    <>
      {blocks.length === 0 ? <p className="review-file-say">{t(parsed?.status === 'binary' ? 'changes.file.binary' : 'git.changes.diffEmpty')}</p> : null}
      {blocks.map((lines, index) => <RemarkLines key={index} path={file.path} lines={lines} remarking={remarking} />)}
      {data?.truncated && !excerpts ? <p className="review-file-say">{t('changes.diff.truncated')}</p> : null}
    </>
  )
}

/** Agents quote names in backticks out of habit; the rest of the guide's text stays plain. */
export function GuideText({ text }: { text: string }) {
  return text.split(/`([^`\n]+)`/).map((part, index) => index % 2
    ? <code key={index} className="font-mono text-[0.92em] break-words">{part}</code>
    : part)
}
