import type { PullRequestDetailDto, PullRequestFilesDto, PullRequestRef } from '@sillage/protocol'
import { Check, ChevronDown, ExternalLink, History, MessageSquare } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { formatDayTime, relativeDate } from '../../lib/dates'
import type { ReviewRemarks } from '../../lib/diff-remarks'
import { languageFromPath, useHighlighterReady } from '../../lib/highlight'
import { useTranslate } from '../../lib/i18n'
import { diffMarker } from '../../lib/code-citations'
import { linesAround, threadsOf, usePullComment, type PullThread } from '../../lib/pull-request-comment'
import { Markdown } from '../chat/Markdown'
import { DiffCode } from '../DiffHunks'
import { CHANGE_KINDS, splitPath } from '../panel/git/change-kind'
import { Banner, Button, Tag, TextArea, Tooltip, cx } from '../ui'
import { CHECKS, VERDICTS } from './PullDiscussion'
import { LinkedInSillage } from './PullLinks'
import { Lines } from './PullTable'
import { SIDE_LINE, SideSection } from './SideSection'

export type OnPlace = (path: string, line?: Pick<PullThread, 'line' | 'side'>) => void

/** Past these, a section of the side block says how many more there are rather than push the next one away. */
const CHECKS_SHOWN = 8
const FILES_SHOWN = 12

/**
 * What was said, oldest first, and the field to answer; at its right, on a page wide enough, what one
 * looks up while reading: the checks, the files, what of Sillage works on it.
 */
export function PullTalk({ pull, refOf, files, remarks, onPlace, onFiles }: {
  pull: PullRequestDetailDto
  refOf: PullRequestRef
  files: PullRequestFilesDto | undefined
  remarks: ReviewRemarks
  onPlace: OnPlace
  onFiles: () => void
}) {
  const t = useTranslate()
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_14.5rem] items-start gap-x-10 gap-y-6 @max-[47.5rem]/desk-body:grid-cols-1">
      <div className="flex min-w-0 flex-col gap-6">
        <Said author={pull.author} at={pull.createdAt} mark={<span>{t('pulls.opened')}</span>}>
          {pull.body ? <Text text={pull.body} reading /> : <p className="text-sm text-ink-faint">{t('pulls.noDescription')}</p>}
        </Said>
        {pull.truncated ? (
          <a href={pull.url} target="_blank" rel="noreferrer" className="ml-10 flex h-9 items-center justify-center gap-2 rounded-md border border-line text-xs text-ink-soft hover:border-line-strong hover:text-ink pointer-coarse:h-11">
            <History size={14} aria-hidden="true" />{t('pulls.older')}<ExternalLink size={12} aria-hidden="true" />
          </a>
        ) : null}
        {pull.entries.map((entry) => {
          if (entry.kind === 'thread') return <div key={entry.id} className="pl-10"><DeskThread thread={entry} refOf={refOf} files={files} onPlace={onPlace} /></div>
          if (entry.kind === 'comment') return <Said key={entry.id} author={entry.author} at={entry.at}><Text text={entry.body} /></Said>
          const { icon: Icon, tone } = VERDICTS[entry.verdict]
          return (
            <Said key={entry.id} author={entry.author} at={entry.at} mark={<span className={cx('inline-flex items-center gap-1', tone)}><Icon size={14} aria-hidden="true" />{t(`pulls.verdict.${entry.verdict}`)}</span>}>
              {entry.body ? <Text text={entry.body} /> : null}
            </Said>
          )
        })}
        <div className="pl-10"><CommentForm refOf={refOf} label={t('pulls.comment.label')} submit={t('pulls.comment.send')} /></div>
      </div>
      <aside aria-label={t('pulls.side')} className="sticky top-0 grid min-w-0 gap-6 @max-[47.5rem]/desk-body:static @max-[47.5rem]/desk-body:-order-1 @max-[47.5rem]/desk-body:grid-cols-[repeat(auto-fit,minmax(12.5rem,1fr))] @max-[47.5rem]/desk-body:gap-y-4">
        {pull.checkRuns.length > 0 ? <ChecksOf pull={pull} /> : null}
        <FilesOf pull={pull} files={files} remarks={remarks} onPlace={onPlace} onFiles={onFiles} />
        <LinkedInSillage pull={pull} refOf={refOf} />
      </aside>
    </div>
  )
}

const WORST_FIRST = { failure: 0, pending: 1, success: 2, skipped: 3 }

function ChecksOf({ pull }: { pull: PullRequestDetailDto }) {
  const t = useTranslate()
  const [all, setAll] = useState(false)
  const runs = [...pull.checkRuns].sort((a, b) => WORST_FIRST[a.state] - WORST_FIRST[b.state])
  const troubled = runs.filter((run) => run.state === 'failure' || run.state === 'pending').length
  const shown = all || runs.length <= CHECKS_SHOWN + 1 ? runs : runs.slice(0, Math.max(CHECKS_SHOWN, troubled))
  return (
    <SideSection title={t('pulls.checks')} aside={<span className="font-normal text-ink-faint tabular-nums">{t('pulls.checks.count', { done: runs.filter((run) => run.state === 'success').length, total: runs.length })}</span>}>
      {shown.map((run, index) => {
        const { icon: Icon, tone } = CHECKS[run.state]
        const state = t(`pulls.check.${run.state}`)
        const content = <><Icon size={14} aria-label={state} className={cx('shrink-0', tone)} /><span className="truncate">{run.name}</span></>
        return (
          <li key={index}>
            <Tooltip label={`${run.name}, ${state}`} side="left">
              {run.url ? <a href={run.url} target="_blank" rel="noreferrer" className={SIDE_LINE}>{content}</a> : <span className="flex h-7 min-w-0 items-center gap-2 text-13 text-ink-soft">{content}</span>}
            </Tooltip>
          </li>
        )
      })}
      {shown.length < runs.length ? <li><button type="button" className={SIDE_LINE} onClick={() => setAll(true)}><span className="pl-5.5 text-ink-faint">{t('resources.consumers.showMore', { count: runs.length - shown.length })}</span></button></li> : null}
    </SideSection>
  )
}

/** How many remarks stand on each file: those kept here, and those GitHub has. */
export function remarkCounts(pull: PullRequestDetailDto, remarks: ReviewRemarks): Map<string, number> {
  const counts = new Map<string, number>()
  for (const { path } of [...threadsOf(pull.entries), ...Object.values(remarks)]) counts.set(path, (counts.get(path) ?? 0) + 1)
  return counts
}

export function RemarkCount({ count }: { count: number | undefined }) {
  const t = useTranslate()
  if (!count) return null
  return <span className="inline-flex shrink-0 items-center gap-0.5 text-11 text-ink-faint tabular-nums" aria-label={t(count > 1 ? 'pulls.remarks.many' : 'pulls.remarks.one', { count })}><MessageSquare size={12} aria-hidden="true" />{count}</span>
}

function FilesOf({ pull, files, remarks, onPlace, onFiles }: {
  pull: PullRequestDetailDto
  files: PullRequestFilesDto | undefined
  remarks: ReviewRemarks
  onPlace: OnPlace
  onFiles: () => void
}) {
  const t = useTranslate()
  const counts = useMemo(() => remarkCounts(pull, remarks), [pull, remarks])
  const list = files?.files ?? []
  const shown = list.length <= FILES_SHOWN + 1 ? list : list.slice(0, FILES_SHOWN)
  return (
    <SideSection title={t('pulls.files')} aside={<span className="font-normal"><Lines added={pull.added} removed={pull.removed} /></span>}>
      {shown.map((file) => {
        const kind = CHANGE_KINDS[file.kind]
        return (
          <li key={file.path}>
            <Tooltip label={file.path} side="left">
              <button type="button" className={SIDE_LINE} onClick={() => onPlace(file.path)}>
                <span aria-label={t(kind.label)} className={cx('w-3.5 shrink-0 text-center font-mono text-11 font-medium', kind.tone)}>{kind.letter}</span>
                <span className="min-w-0 flex-1 truncate">{splitPath(file.path).name}</span>
                <RemarkCount count={counts.get(file.path)} />
              </button>
            </Tooltip>
          </li>
        )
      })}
      {!files || shown.length < list.length ? (
        <li><button type="button" className={SIDE_LINE} onClick={onFiles}><span className="pl-5.5 text-ink-faint">{files ? t('resources.consumers.showMore', { count: list.length - shown.length }) : t(pull.files > 1 ? 'pulls.size.many' : 'pulls.size.one', { count: pull.files })}</span></button></li>
      ) : null}
    </SideSection>
  )
}

/** The size of the interface, not the one chosen for reading a conversation. */
const COMMENT_SIZE = '[--sg-read-leading:1.4286] [--sg-read-size:0.875]'

/** A text of GitHub's, as Markdown. The description is what one came to read: at the size of a conversation. */
function Text({ text, reading = false }: { text: string; reading?: boolean }) {
  return <div className={cx('min-w-0 break-words text-ink', !reading && COMMENT_SIZE)}><Markdown text={text} /></div>
}

/** Initials rather than GitHub's picture: opening the page must not call another site. */
function Said({ author, at, mark, children }: { author: string | null; at: number; mark?: ReactNode; children?: ReactNode }) {
  const t = useTranslate()
  const name = author ?? t('pulls.ghost')
  return (
    <article className="flex min-w-0 gap-3">
      <span aria-hidden="true" className="grid size-7 shrink-0 place-items-center rounded-full bg-surface-high text-xs font-semibold text-ink-soft">{name.slice(0, 1).toLocaleUpperCase()}</span>
      <div className="min-w-0 flex-1">
        <p className="mb-1 flex min-h-7 flex-wrap items-center gap-x-2 text-xs text-ink-faint">
          <b className="text-sm font-medium text-ink">{name}</b>
          {mark}
          <Tooltip label={formatDayTime(at)}><time dateTime={new Date(at).toISOString()}>{relativeDate(at)}</time></Tooltip>
        </p>
        {children}
      </div>
    </article>
  )
}

/**
 * Remarks on one place of the code, with the lines they are about where the code is not beside them.
 * A settled one folds: it is what no longer needs reading.
 */
export function DeskThread({ thread, refOf, files, onPlace }: {
  thread: PullThread
  refOf: PullRequestRef
  files?: PullRequestFilesDto
  /** Shows its place in the files; absent where one already is there. */
  onPlace?: OnPlace
}) {
  const t = useTranslate()
  const [open, setOpen] = useState(!thread.resolved)
  // A reply left half-written comes back with its field, without the focus nobody asked for.
  const { kept } = usePullComment(refOf, thread.replyTo)
  const [answering, setAnswering] = useState<'asked' | 'kept' | null>(kept ? 'kept' : null)
  const place = thread.line === null ? thread.path : `${thread.path}:${thread.line}`
  const lines = useMemo(() => (open && onPlace ? linesAround(thread, files?.files) : []), [thread, files, open, onPlace])
  return (
    <section aria-label={place} data-pull-thread={thread.id} className="min-w-0 overflow-hidden rounded-xl border border-line bg-surface">
      {onPlace || thread.resolved ? (
        <div className="flex min-h-9 items-center gap-2 pr-2 pl-4 text-xs">
          {onPlace
            ? <Tooltip label={t('pulls.thread.show')}><button type="button" onClick={() => onPlace(thread.path, thread)} className="min-w-0 truncate rounded-xs py-1.5 text-left font-mono text-ink-soft hover:text-ink hover:underline">{place}</button></Tooltip>
            : <span className="text-ink-faint">{t('pulls.thread.earlier')}</span>}
          <span className="flex-1" />
          {thread.line === null ? <Tooltip label={t('pulls.thread.outdated.why')}><span tabIndex={0} className="rounded-xs"><Tag>{t('pulls.thread.outdated')}</Tag></span></Tooltip> : null}
          {thread.resolved ? (
            <Button size="low" variant="ghost" aria-expanded={open} icon={<Check size={14} aria-hidden="true" />} onClick={() => setOpen((value) => !value)} className="text-positive">
              {t('pulls.thread.resolved')}<ChevronDown size={12} aria-hidden="true" className={cx('transition-transform', open && 'rotate-180')} />
            </Button>
          ) : null}
        </div>
      ) : null}
      {open ? <>
        {lines.length > 0 ? <Quote path={thread.path} lines={lines} /> : onPlace ? <hr className="border-line" /> : null}
        <div className="flex flex-col gap-3 px-4 py-3">
          {thread.comments.map((comment) => <Said key={comment.id} author={comment.author} at={comment.at}><Text text={comment.body} /></Said>)}
          {thread.replyTo === null ? null : answering
            ? <div className="pl-10"><CommentForm refOf={refOf} replyTo={thread.replyTo} label={t('pulls.reply.label')} submit={t('pulls.reply.send')} autoFocus={answering === 'asked'} onDone={() => setAnswering(null)} /></div>
            : <Button size="low" variant="ghost" className="ml-8 self-start" onClick={() => setAnswering('asked')}>{t('pulls.reply.send')}</Button>}
        </div>
      </> : null}
    </section>
  )
}

function Quote({ path, lines }: { path: string; lines: ReturnType<typeof linesAround> }) {
  const ready = useHighlighterReady()
  const language = ready ? languageFromPath(path) : ''
  return (
    <div className="overflow-x-auto border-y border-line bg-canvas [scrollbar-width:thin]">
      <div className="remark-lines py-1!">
        {lines.map((line, index) => (
          <div key={index} className="remark-line" data-kind={line.kind === 'added' || line.kind === 'removed' ? line.kind : undefined}>
            <span aria-hidden="true" data-number="">{line.after ?? line.before}</span>
            <span data-sign="">{diffMarker(line)}</span>
            <span><DiffCode text={line.text} language={language} /></span>
          </div>
        ))}
      </div>
    </div>
  )
}

/** Published under the reader's name: ⌘ Enter or its button, never Enter alone. */
function CommentForm({ refOf, replyTo, label, submit, autoFocus, onDone }: {
  refOf: PullRequestRef
  replyTo?: number
  label: string
  submit: string
  autoFocus?: boolean
  onDone?: () => void
}) {
  const t = useTranslate()
  const { text, setText, send, busy, error, onKeyDown } = usePullComment(refOf, replyTo, onDone)
  return (
    <form className="flex flex-col gap-2" onSubmit={(event) => { event.preventDefault(); send() }}>
      <TextArea rows={replyTo ? 2 : 3} value={text} autoFocus={autoFocus} aria-label={label} placeholder={label} onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => { onKeyDown(event); if (event.key === 'Escape' && onDone && !text.trim()) onDone() }} />
      {error ? <Banner>{error.message}</Banner> : null}
      <div className="flex justify-end gap-2">
        {onDone ? <Button size="low" variant="ghost" type="button" onClick={() => { setText(''); onDone() }}>{t('dialog.cancel')}</Button> : null}
        <Button size={replyTo ? 'low' : 'sm'} variant="secondary" type="submit" busy={busy} disabled={!text.trim()}>{submit}</Button>
      </div>
    </form>
  )
}
