import { Check, ChevronRight, Eye, Loader, RefreshCw, SquareArrowOutUpRight, UnfoldVertical, X } from 'lucide-react'
import { Fragment, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { conversationPath, type CheckpointFile, type ConversationDto, type ReviewExcerpt, type ReviewGuideDto, type ReviewStep } from '@sillage/protocol'
import { citationOf, diffMarker, formatCitations } from '../../../lib/code-citations'
import { sendMessage } from '../../../lib/conversations'
import { parseUnifiedDiff, type DiffLine } from '../../../lib/diff'
import { languageFromPath, useHighlighterReady } from '../../../lib/highlight'
import { useTranslate } from '../../../lib/i18n'
import {
  excerptLines, readRemarks, remarkKey, requestReview, storeRemarks, sumFiles, useMarkReviewRead, useReviewFileDiff, useReviewGuide,
  type ReviewRemarks,
} from '../../../lib/review-guides'
import { uuidv4 } from '../../../lib/uuid'
import { DiffCode } from '../../DiffHunks'
import { PanelPage, usePhonePanel } from '../../phone/PanelPage'
import { Banner, Button, IconButton, ScreenButton, buttonClass, cx } from '../../ui'
import { CHANGE_KINDS, splitPath } from './change-kind'

interface Remarking {
  remarks: ReviewRemarks
  /** Absent for readers: remarks go to the owner's session. */
  save?: (path: string, line: DiffLine, comment: string) => void
}

/**
 * A guided review in place of the repository, like one turn's changes: ordered steps the reader
 * unfolds, with the lines that carry each one. The code comes from Git, never from the guide.
 */
export function ReviewGuideView({ guide, conversation, opener, onClose }: {
  guide: ReviewGuideDto
  conversation: ConversationDto
  /** First words of the reviewed turn's message. */
  opener: string | null
  onClose: () => void
}) {
  const t = useTranslate()
  const { data: detail } = useReviewGuide(guide.id)
  const { added, removed } = sumFiles(guide.files)
  const owner = conversation.isOwner
  const subject = guide.branch ?? opener
  const again = () => requestReview(guide.target)
  const phone = usePhonePanel() !== null
  const navigate = useNavigate()
  const about = <>
    {subject ? <span className={cx('min-w-0 truncate', guide.branch && 'font-mono')} title={guide.base ? t('review.against', { branch: subject, base: guide.base }) : subject}>{subject}</span> : null}
    {subject ? <span aria-hidden="true">·</span> : null}
    <span className="shrink-0">{t(guide.files.length > 1 ? 'changes.files.countMany' : 'changes.files.countOne', { count: guide.files.length })}</span>
    <Counts added={added} removed={removed} />
  </>
  const writer = guide.writerId ? conversationPath({ projectId: conversation.projectId, id: guide.writerId }) : null

  return (
    <PanelPage title={t('review.title')} detail={about} actions={<>
      {owner && guide.state === 'ready' ? <ScreenButton label={t('review.again')} onClick={again}><RefreshCw aria-hidden /></ScreenButton> : null}
      {writer ? <ScreenButton label={t('review.session.open')} onClick={() => navigate(writer)}><SquareArrowOutUpRight aria-hidden /></ScreenButton> : null}
    </>}>
    <div className="flex min-h-0 flex-1 flex-col" data-review={guide.id}>
      {phone ? null : <div className="surface flex shrink-0 items-center gap-1 border-b border-line py-1.5 pr-1.5 pl-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold">{t('review.title')}</h2>
          <p className="flex min-w-0 items-center gap-1.5 text-xs text-ink-faint">
            {about}
          </p>
        </div>
        {writer ? (
          <Link
            to={writer}
            aria-label={t('review.session.open')}
            title={t('review.session.open')}
            className={buttonClass({ variant: 'ghost', size: 'sm', className: 'w-11 px-0 md:w-9 pointer-coarse:w-11' })}
          >
            <SquareArrowOutUpRight size={14} />
          </Link>
        ) : null}
        {owner && guide.state === 'ready' ? (
          <IconButton size="sm" label={t('review.again')} onClick={again}><RefreshCw size={14} /></IconButton>
        ) : null}
        <IconButton size="sm" label={t('checkpoint.view.close')} onClick={onClose}><X size={14} /></IconButton>
      </div>}

      {guide.state === 'writing' ? (
        <p role="status" className="flex items-center gap-2 px-3 py-4 text-sm text-ink-soft">
          <Loader size={14} className="shrink-0 motion-safe:animate-spin" />
          {t('review.writing')}
        </p>
      ) : null}
      {guide.state === 'failed' ? (
        <div className="flex flex-col items-start gap-3 p-3">
          <Banner>{guide.error ?? t('review.failed')}</Banner>
          {owner ? <Button size="sm" variant="secondary" icon={<RefreshCw size={14} />} onClick={again}>{t('crash.retry')}</Button> : null}
        </div>
      ) : null}
      {guide.state === 'ready' ? (
        <Steps key={guide.id} guide={guide} conversation={conversation} stale={detail?.stale ?? false} />
      ) : null}
    </div>
    </PanelPage>
  )
}

function Steps({ guide, conversation, stale }: { guide: ReviewGuideDto; conversation: ConversationDto; stale: boolean }) {
  const t = useTranslate()
  const owner = conversation.isOwner
  const mark = useMarkReviewRead(guide)
  const [open, setOpen] = useState<ReadonlySet<number>>(() => {
    const first = guide.steps.findIndex((_, index) => !guide.read.includes(index))
    return new Set(first === -1 ? [] : [first])
  })
  const [remarks, setRemarks] = useState(() => readRemarks(guide))
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // One identifier until the send succeeds: a retry after a lost answer must not post twice.
  const attempt = useRef<string | null>(null)
  const count = Object.keys(remarks).length

  const change = (next: ReviewRemarks) => {
    attempt.current = null
    setRemarks(next)
    storeRemarks(guide, next)
  }
  const save = (path: string, line: DiffLine, comment: string) => {
    const next = { ...remarks }
    if (comment.trim()) next[remarkKey(path, line)] = { path, line, comment: comment.trim() }
    else delete next[remarkKey(path, line)]
    change(next)
  }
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
  const send = async () => {
    setSending(true)
    setError(null)
    attempt.current ??= uuidv4()
    const order = new Map(guide.files.map((file, index) => [file.path, index]))
    const citations = Object.values(remarks)
      .sort((a, b) => (order.get(a.path) ?? 0) - (order.get(b.path) ?? 0) || (a.line.after ?? a.line.before ?? 0) - (b.line.after ?? b.line.before ?? 0))
      .map(({ path, line, comment }) => ({ ...citationOf(path, [line]), comment }))
    try {
      await sendMessage(conversation.id, attempt.current, [
        t(count > 1 ? 'review.message.many' : 'review.message.one'),
        formatCitations(citations, { on: (ref) => t('citations.message.on', { ref }), before: t('citations.message.before') }),
      ].join('\n\n'))
      change({})
    } catch (err) {
      setError(err instanceof Error ? err.message : t('review.send.error'))
    } finally {
      setSending(false)
    }
  }

  return (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {stale ? (
          <div className="p-2">
            <Banner tone="caution">
              <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="min-w-0 flex-1">{t('review.stale')}</span>
                {owner ? <Button size="sm" variant="secondary" onClick={() => requestReview(guide.target)}>{t('review.again')}</Button> : null}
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
              onRead={owner && !guide.read.includes(index) ? () => markRead(index) : undefined}
              onUnread={owner && guide.read.includes(index) ? () => mark.mutate(guide.read.filter((entry) => entry !== index)) : undefined}
              remarking={{ remarks, save: owner ? save : undefined }}
            />
          ))}
        </ol>
      </div>
      <div className="surface flex shrink-0 flex-col gap-2 border-t border-line px-3 py-2">
        {error ? <Banner tone="critical">{error}</Banner> : null}
        <div className="flex min-h-9 items-center gap-2">
          <span className="flex-1 text-xs text-ink-faint tabular-nums">{t('review.progress', { read: guide.read.length, count: guide.steps.length })}</span>
          {owner && count > 0 ? (
            <Button size="sm" busy={sending} onClick={() => void send()}>
              {t(count > 1 ? 'review.send.many' : 'review.send.one', { count })}
            </Button>
          ) : null}
        </div>
      </div>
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
        <button type="button" aria-expanded={open} onClick={onToggle} className="flex min-h-11 w-full items-start gap-2.5 px-3 py-2.5 text-left hover:bg-surface-high focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent">
          <span className={cx('mt-px flex size-5 shrink-0 items-center justify-center rounded-full border text-[0.6875rem] tabular-nums', read ? 'border-transparent bg-accent text-accent-ink' : 'border-line-strong text-ink-soft')}>
            {read ? <Check size={12} aria-label={t('review.read.done')} /> : number}
          </span>
          <span className={cx('min-w-0 flex-1 text-sm leading-snug phone:type-16', read ? 'text-ink-faint' : 'font-semibold')}>{title}</span>
          {step.attention ? <Eye size={15} className="mt-0.5 shrink-0 text-caution" aria-label={t('review.attention')} /> : null}
        </button>
      </h3>
      {open ? (
        <div className="flex flex-col gap-3 px-3 pb-3.5 @min-[30rem]:pl-[2.625rem]">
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

function Counts({ added, removed }: { added: number | null; removed: number | null }) {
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

/** The lines a step quotes, and the file's whole diff on demand. */
function QuotedFile({ guideId, file, excerpts, remarking }: { guideId: string; file: CheckpointFile; excerpts: ReviewExcerpt[]; remarking: Remarking }) {
  const t = useTranslate()
  const [whole, setWhole] = useState(false)
  return (
    <div className="overflow-hidden rounded-md border border-line bg-canvas">
      <div className="flex min-h-9 items-center gap-2 border-b border-line pl-2.5 font-mono text-xs">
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
      {open ? <div className="border-t border-line/60 bg-canvas"><FileLines guideId={guideId} file={file} excerpts={null} remarking={remarking} /></div> : null}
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
      {blocks.map((lines, index) => <CodeBlock key={index} path={file.path} lines={lines} remarking={remarking} divided={index > 0} />)}
      {data.truncated && !excerpts ? <p className="sg-notice sg-notice-caution sg-notice-message px-2.5 py-1.5 text-[0.6875rem]">{t('changes.diff.truncated')}</p> : null}
    </>
  )
}

function CodeBlock({ path, lines, remarking, divided }: { path: string; lines: DiffLine[]; remarking: Remarking; divided: boolean }) {
  const t = useTranslate()
  const ready = useHighlighterReady()
  const language = ready ? languageFromPath(path) : ''
  const [editing, setEditing] = useState<string | null>(null)
  const { remarks, save } = remarking

  return (
    // A container, so that a remark keeps the visible width while the code scrolls under it.
    <div className={cx('@container overflow-x-auto', divided && 'border-t-4 border-line')}>
      <div className="w-max min-w-full font-mono text-[0.6875rem] leading-5">
        {lines.map((line, index) => {
          const key = remarkKey(path, line)
          const number = line.after ?? line.before
          const remark = remarks[key]
          const tone = editing === key ? 'bg-accent-wash' : line.kind === 'added' ? 'bg-positive/12' : line.kind === 'removed' ? 'bg-critical/12' : null
          const code = (
            <>
              <span className="w-10 shrink-0 pr-2 text-right text-ink-faint/80 select-none">{number}</span>
              <span className="pr-3 whitespace-pre text-ink-soft">{diffMarker(line)}{' '}<DiffCode text={line.text} language={language} /></span>
            </>
          )
          return (
            <Fragment key={index}>
              {save && number !== null && line.kind !== 'meta' ? (
                <button
                  type="button"
                  aria-label={t(line.after === null ? 'review.remark.onRemoved' : 'review.remark.on', { line: number })}
                  aria-expanded={editing === key}
                  onClick={() => setEditing((current) => (current === key ? null : key))}
                  className={cx('flex w-full text-left hover:bg-accent-wash focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent pointer-coarse:min-h-6', tone)}
                >
                  {code}
                </button>
              ) : <div className={cx('flex', tone)}>{code}</div>}
              {editing === key ? (
                <RemarkEditor
                  initial={remark?.comment ?? ''}
                  onCancel={() => setEditing(null)}
                  onSave={(comment) => { save?.(path, line, comment); setEditing(null) }}
                />
              ) : remark ? (
                <div className="sticky left-0 flex w-[100cqw] items-start gap-2 border-y border-line bg-surface py-1.5 pr-1 pl-2.5 font-sans text-[0.8125rem] leading-snug">
                  <span className="min-w-0 flex-1 py-1 break-words whitespace-pre-line">{remark.comment}</span>
                  <IconButton size="sm" label={t('review.remark.remove')} onClick={() => save?.(path, line, '')}><X size={14} /></IconButton>
                </div>
              ) : null}
            </Fragment>
          )
        })}
      </div>
    </div>
  )
}

function RemarkEditor({ initial, onCancel, onSave }: { initial: string; onCancel: () => void; onSave: (comment: string) => void }) {
  const t = useTranslate()
  const [text, setText] = useState(initial)
  return (
    <div className="sticky left-0 w-[100cqw] border-y border-line bg-surface p-2 font-sans">
      <textarea
        autoFocus
        rows={2}
        value={text}
        aria-label={t('review.remark.label')}
        placeholder={t('review.remark.label')}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') { event.stopPropagation(); onCancel() }
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); onSave(text) }
        }}
        className="block w-full resize-y rounded-md border border-line-strong bg-canvas px-2 py-1.5 text-base text-ink placeholder:text-ink-faint focus-visible:outline-2 focus-visible:outline-accent md:text-[0.8125rem]"
      />
      <div className="mt-1.5 flex justify-end gap-1.5">
        <Button size="sm" variant="ghost" onClick={onCancel}>{t('dialog.cancel')}</Button>
        <Button size="sm" disabled={!text.trim() && !initial} onClick={() => onSave(text)}>{t('review.remark.add')}</Button>
      </div>
    </div>
  )
}

/** Agents quote names in backticks out of habit; the rest of the guide's text stays plain. */
function GuideText({ text }: { text: string }) {
  return text.split(/`([^`\n]+)`/).map((part, index) => index % 2
    ? <code key={index} className="font-mono text-[0.92em] break-words">{part}</code>
    : part)
}
