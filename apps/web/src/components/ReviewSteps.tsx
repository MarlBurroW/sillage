import { Check, ChevronRight, Eye, Loader, UnfoldVertical } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { CheckpointFile, ReviewExcerpt, ReviewGuideDto, ReviewStep } from '@sillage/protocol'
import { parseUnifiedDiff } from '../lib/diff'
import { useTranslate } from '../lib/i18n'
import { excerptLines, useMarkReviewRead, useReviewFileDiff } from '../lib/review-guides'
import { CHANGE_KINDS, splitPath } from './panel/git/change-kind'
import { RemarkableLines, type Remarking } from './RemarkableLines'
import { Banner, Button, IconButton, cx } from './ui'

/**
 * The ordered steps of a guided review, one unfolded at a time, with the lines that carry each: in
 * the Git panel for a session's work, on a pull request's page for someone else's.
 */
export function ReviewSteps({ guide, remarking, onAgain, stale }: {
  guide: ReviewGuideDto
  remarking: Remarking
  /** Asks for another guide; absent for those who can only read, who mark no step either. */
  onAgain?: () => void
  stale: boolean
}) {
  const t = useTranslate()
  const mark = useMarkReviewRead(guide)
  const [open, setOpen] = useState<ReadonlySet<number>>(() => {
    const first = guide.steps.findIndex((_, index) => !guide.read.includes(index))
    return new Set(first === -1 ? [] : [first])
  })
  const toggle = (index: number) => setOpen((current) => {
    const next = new Set(current)
    if (!next.delete(index)) next.add(index)
    return next
  })
  const markRead = (index: number) => {
    const read = [...guide.read, index]
    mark.mutate(read)
    const following = guide.steps.findIndex((_, at) => at > index && !read.includes(at))
    setOpen((current) => {
      const next = new Set(current)
      next.delete(index)
      if (following !== -1) next.add(following)
      return next
    })
  }
  return (
    <>
      {stale ? (
        <div className="p-2">
          <Banner tone="caution">
            <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="min-w-0 flex-1">{t('review.stale')}</span>
              {onAgain ? <Button size="sm" variant="secondary" onClick={onAgain}>{t('review.again')}</Button> : null}
            </span>
          </Banner>
        </div>
      ) : null}
      <ol>
        {guide.steps.map((step, index) => (
          <Step
            key={index}
            guide={guide}
            step={step}
            number={index + 1}
            read={guide.read.includes(index)}
            open={open.has(index)}
            onToggle={() => toggle(index)}
            onRead={onAgain && !guide.read.includes(index) ? () => markRead(index) : undefined}
            onUnread={onAgain && guide.read.includes(index) ? () => mark.mutate(guide.read.filter((entry) => entry !== index)) : undefined}
            remarking={remarking}
          />
        ))}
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
  const byPath = useMemo(() => new Map(guide.files.map((file) => [file.path, file])), [guide.files])
  const quoted = [...new Set(step.excerpts.map((excerpt) => excerpt.path))]
  const title = step.rest ? t('review.rest.title') : step.title

  return (
    <li className="border-b border-line">
      <h3>
        <button type="button" aria-expanded={open} onClick={onToggle} className="flex min-h-11 w-full items-start gap-2.5 px-3 py-2.5 text-left phone:px-4 hover:bg-surface-high focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent">
          <span className={cx('mt-px flex size-5 shrink-0 items-center justify-center rounded-full border text-[0.6875rem] tabular-nums', read ? 'border-transparent bg-accent text-accent-ink' : 'border-line-strong text-ink-soft')}>
            {read ? <Check size={12} aria-label={t('review.read.done')} /> : number}
          </span>
          <span className={cx('min-w-0 flex-1 text-sm leading-snug phone:type-16', read ? 'text-ink-faint' : 'font-semibold')}>{title}</span>
          {step.attention ? <Eye size={15} className="mt-0.5 shrink-0 text-caution" aria-label={t('review.attention')} /> : null}
        </button>
      </h3>
      {open ? (
        <div className="flex flex-col gap-3 px-3 pb-3.5 @min-[30rem]:pl-[2.625rem] phone:px-4">
          <p className="max-w-[64ch] text-sm whitespace-pre-line text-ink-soft phone:type-16">{step.rest ? t('review.rest.summary') : <GuideText text={step.summary} />}</p>
          {step.attention ? (
            <p className="flex max-w-[64ch] gap-2 border-l-2 border-caution pl-2.5 text-[0.8125rem] whitespace-pre-line phone:type-15">
              <Eye size={14} className="mt-1 shrink-0 text-caution" aria-hidden="true" />
              <span className="min-w-0"><GuideText text={step.attention} /></span>
            </p>
          ) : null}
          {quoted.map((path) => {
            const file = byPath.get(path)
            return file ? (
              <QuotedFile key={path} guideId={guide.id} file={file} excerpts={step.excerpts.filter((excerpt) => excerpt.path === path)} remarking={remarking} />
            ) : null
          })}
          {step.files.length > 0 ? (
            <div className="border-t border-line/60">
              {step.files.map((path) => {
                const file = byPath.get(path)
                return file ? <CoveredFile key={path} guideId={guide.id} file={file} remarking={remarking} /> : null
              })}
            </div>
          ) : null}
          {onRead ? <Button size="sm" variant="secondary" className="self-start" onClick={onRead}>{t('review.read.mark')}</Button> : null}
          {onUnread ? <Button size="sm" variant="ghost" className="self-start" onClick={onUnread}>{t('review.read.unmark')}</Button> : null}
        </div>
      ) : null}
    </li>
  )
}

export function Counts({ added, removed }: { added: number | null; removed: number | null }) {
  return (
    <>
      {added ? <span className="shrink-0 font-mono text-[0.6875rem] text-positive">+{added}</span> : null}
      {removed ? <span className="shrink-0 font-mono text-[0.6875rem] text-critical">-{removed}</span> : null}
    </>
  )
}

function FileName({ file }: { file: CheckpointFile }) {
  const { dir, name } = splitPath(file.path)
  return (
    <span className="min-w-0 flex-1 truncate" title={file.path}>
      <span className="text-ink-faint">{dir}</span>
      <span className="text-ink-soft">{name}</span>
    </span>
  )
}

/** On a phone, code goes from edge to edge: the margins of the text would only narrow it. */
const EDGES = 'phone:-mx-4 phone:rounded-none phone:border-x-0'

/** The lines a step quotes, and the file's whole diff on demand. */
function QuotedFile({ guideId, file, excerpts, remarking }: { guideId: string; file: CheckpointFile; excerpts: ReviewExcerpt[]; remarking: Remarking }) {
  const t = useTranslate()
  const [whole, setWhole] = useState(false)
  return (
    <div className={cx('overflow-hidden rounded-md border border-line bg-canvas', EDGES)}>
      <div className="flex min-h-9 items-center gap-2 border-b border-line pl-2.5 font-mono text-xs phone:pr-1.5 phone:pl-4">
        <FileName file={file} />
        <Counts added={file.added} removed={file.removed} />
        <IconButton size="sm" label={t(whole ? 'review.file.excerpt' : 'review.file.whole')} aria-pressed={whole} onClick={() => setWhole((value) => !value)}>
          <UnfoldVertical size={13} />
        </IconButton>
      </div>
      <FileLines guideId={guideId} file={file} excerpts={whole ? null : excerpts} remarking={remarking} />
    </div>
  )
}

function CoveredFile({ guideId, file, remarking }: { guideId: string; file: CheckpointFile; remarking: Remarking }) {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const kind = CHANGE_KINDS[file.kind]
  return (
    <div className="border-b border-line/60">
      <button type="button" aria-expanded={open} onClick={() => setOpen((value) => !value)} className="flex min-h-8 w-full items-center gap-1.5 text-left font-mono text-xs hover:bg-surface-high pointer-coarse:min-h-11">
        <ChevronRight size={12} className={cx('shrink-0 text-ink-faint transition-transform', open && 'rotate-90')} />
        <span className={cx('w-3 shrink-0 text-center text-[0.625rem] font-semibold', kind.tone)} title={t(kind.label)} aria-label={t(kind.label)}>{kind.letter}</span>
        <FileName file={file} />
        <Counts added={file.added} removed={file.removed} />
      </button>
      {open ? <div className={cx('border-t border-line/60 bg-canvas', EDGES)}><FileLines guideId={guideId} file={file} excerpts={null} remarking={remarking} /></div> : null}
    </div>
  )
}

/** Quoted lines, or the whole diff without `excerpts`. */
function FileLines({ guideId, file, excerpts, remarking }: { guideId: string; file: CheckpointFile; excerpts: ReviewExcerpt[] | null; remarking: Remarking }) {
  const t = useTranslate()
  const { data, error, isPending } = useReviewFileDiff(guideId, file.path)
  const parsed = useMemo(() => (data ? (parseUnifiedDiff(data.patch)[0] ?? null) : null), [data])
  const blocks = useMemo(() => {
    const hunks = parsed?.hunks ?? []
    return (excerpts ? excerpts.map((excerpt) => excerptLines(hunks, excerpt)) : hunks.map((hunk) => hunk.lines)).filter((lines) => lines.length > 0)
  }, [parsed, excerpts])
  const note = 'px-2.5 py-1.5 text-[0.6875rem] text-ink-faint'

  if (isPending) return <p className={note}><Loader size={11} className="inline motion-safe:animate-spin" /> {t('git.changes.diffLoading')}</p>
  if (error) return <p className="sg-notice sg-notice-critical sg-notice-message px-2.5 py-1.5 text-[0.6875rem]">{error.message}</p>
  return (
    <>
      {blocks.length === 0 ? <p className={note}>{t(parsed?.status === 'binary' ? 'changes.file.binary' : 'git.changes.diffEmpty')}</p> : null}
      {blocks.map((lines, index) => <RemarkableLines key={index} path={file.path} lines={lines} remarking={remarking} divided={index > 0} />)}
      {data.truncated && !excerpts ? <p className="sg-notice sg-notice-caution sg-notice-message px-2.5 py-1.5 text-[0.6875rem]">{t('changes.diff.truncated')}</p> : null}
    </>
  )
}

/** Agents quote names in backticks out of habit; the rest of the guide's text stays plain. */
function GuideText({ text }: { text: string }) {
  return text.split(/`([^`\n]+)`/).map((part, index) => index % 2
    ? <code key={index} className="font-mono text-[0.92em] break-words">{part}</code>
    : part)
}
