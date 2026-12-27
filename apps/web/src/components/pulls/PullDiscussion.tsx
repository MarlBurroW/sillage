import type { PullRequestDetailDto, PullRequestEntryDto, PullRequestRef } from '@sillage/protocol'
import { Check, CircleCheck, CircleDashed, CircleSlash, CircleX, Clock, ExternalLink, FileDiff, MessageSquare, SendHorizontal } from 'lucide-react'
import { useState, type ChangeEvent, type KeyboardEvent, type ReactNode } from 'react'
import { usePullCommentDraft } from '../../lib/card-drafts'
import { formatDayTime, relativeDate } from '../../lib/dates'
import { useTranslate } from '../../lib/i18n'
import { remarksKeyOf, useCommentPullRequest } from '../../lib/pull-request-inbox'
import { useCurrentUser } from '../../lib/session'
import { returnPublishes, usePhoneLayout } from '../../lib/viewport'
import { Markdown } from '../chat/Markdown'
import { Banner, Button, cx } from '../ui'

export type PullThread = Extract<PullRequestEntryDto, { kind: 'thread' }>

const VERDICTS = {
  commented: { icon: MessageSquare, tone: 'text-ink-faint' },
  approved: { icon: CircleCheck, tone: 'text-positive' },
  changesRequested: { icon: FileDiff, tone: 'text-caution' },
  dismissed: { icon: CircleSlash, tone: 'text-ink-faint' },
} as const

/** What was said, oldest first, and the field to answer. */
export function PullDiscussion({ pull, refOf, onFile }: {
  pull: PullRequestDetailDto
  refOf: PullRequestRef
  onFile: (path: string) => void
}) {
  const t = useTranslate()
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 px-4 pb-6 md:px-6">
      {pull.checkRuns.length > 0 ? <Checks pull={pull} /> : null}
      <Said author={pull.author} at={pull.createdAt}>
        {pull.body ? <Text text={pull.body} /> : <p className="text-sm text-ink-faint">{t('pulls.noDescription')}</p>}
      </Said>
      {pull.truncated ? (
        <a href={pull.url} target="_blank" rel="noreferrer" className="text-sm text-accent hover:underline">{t('pulls.older')}</a>
      ) : null}
      {pull.entries.map((entry) => {
        if (entry.kind === 'thread') return <Thread key={entry.id} thread={entry} refOf={refOf} onFile={onFile} />
        if (entry.kind === 'comment') return <Said key={entry.id} author={entry.author} at={entry.at}><Text text={entry.body} /></Said>
        const { icon: Icon, tone } = VERDICTS[entry.verdict]
        return (
          <Said key={entry.id} author={entry.author} at={entry.at} mark={<span className={cx('inline-flex items-center gap-1', tone)}><Icon size={13} />{t(`pulls.verdict.${entry.verdict}`)}</span>}>
            {entry.body ? <Text text={entry.body} /> : null}
          </Said>
        )
      })}
      <CommentForm refOf={refOf} label={t('pulls.comment.label')} submit={t('pulls.comment.send')} />
    </div>
  )
}

function Text({ text }: { text: string }) {
  return <div className="min-w-0 text-sm leading-relaxed break-words"><Markdown text={text} /></div>
}

/** Initials rather than GitHub's picture: opening the page must not call another site. */
function Said({ author, at, mark, children }: { author: string | null; at: number; mark?: ReactNode; children?: ReactNode }) {
  const t = useTranslate()
  const name = author ?? t('pulls.ghost')
  return (
    <article className="flex gap-3">
      <span aria-hidden="true" className="grid size-7 shrink-0 place-items-center rounded-full bg-surface-high text-xs font-semibold text-ink-soft">{name.slice(0, 1).toLocaleUpperCase()}</span>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <p className="flex min-h-7 flex-wrap items-center gap-x-2 text-xs text-ink-faint">
          <span className="text-sm font-medium text-ink">{name}</span>
          {mark}
          <time dateTime={new Date(at).toISOString()} title={formatDayTime(at)}>{relativeDate(at)}</time>
        </p>
        {children}
      </div>
    </article>
  )
}

/** Remarks on one place of the code. A settled one folds: it is what no longer needs reading. */
export function Thread({ thread, refOf, onFile }: { thread: PullThread; refOf: PullRequestRef; onFile?: (path: string) => void }) {
  const t = useTranslate()
  const [open, setOpen] = useState(!thread.resolved)
  // A reply left half-written comes back with its field, without the keyboard nobody asked for.
  const { draft } = useCommentDraft(refOf, thread.replyTo)
  const [answering, setAnswering] = useState<'asked' | 'kept' | null>(draft ? 'kept' : null)
  const place = thread.line === null ? thread.path : `${thread.path}:${thread.line}`
  return (
    <section aria-label={place} data-pull-thread={thread.id} className="min-w-0 rounded-md border border-line bg-surface font-sans">
      <div className={cx('flex min-h-9 items-center gap-2 px-3 text-xs', open && 'border-b border-line')}>
        {onFile
          ? <button type="button" onClick={() => onFile(thread.path)} className="min-w-0 flex-1 truncate text-left font-mono text-ink-soft hover:text-accent hover:underline phone:min-h-11" title={place}>{place}</button>
          : <span className="flex-1 text-ink-faint">{t('pulls.thread.earlier')}</span>}
        {thread.line === null ? <span className="shrink-0 text-ink-faint">{t('pulls.thread.outdated')}</span> : null}
        {thread.resolved ? (
          <button type="button" aria-expanded={open} onClick={() => setOpen((value) => !value)} className="inline-flex min-h-9 shrink-0 items-center gap-1 text-positive hover:underline">
            <Check size={13} />{t('pulls.thread.resolved')}
          </button>
        ) : null}
      </div>
      {open ? (
        <div className="flex flex-col gap-3 p-3">
          {thread.comments.map((comment) => <Said key={comment.id} author={comment.author} at={comment.at}><Text text={comment.body} /></Said>)}
          {thread.replyTo === null ? null : answering
            ? <CommentForm refOf={refOf} replyTo={thread.replyTo} label={t('pulls.reply.label')} submit={t('pulls.reply.send')} autoFocus={answering === 'asked'} onDone={() => setAnswering(null)} />
            : <Button size="sm" variant="ghost" className="self-start" onClick={() => setAnswering('asked')}>{t('pulls.reply.send')}</Button>}
        </div>
      ) : null}
    </section>
  )
}

function useCommentDraft(refOf: PullRequestRef, replyTo?: number | null) {
  const { data: user } = useCurrentUser()
  return usePullCommentDraft(user?.id ?? '', `${remarksKeyOf(refOf)}:${replyTo ?? ''}`)
}

function CommentForm({ refOf, replyTo, label, submit, autoFocus, onDone }: {
  refOf: PullRequestRef
  replyTo?: number
  label: string
  submit: string
  autoFocus?: boolean
  onDone?: () => void
}) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const { draft, setDraft, acknowledge } = useCommentDraft(refOf, replyTo)
  const text = draft?.body ?? ''
  const setText = (body: string) => setDraft(body ? { body } : null)
  const comment = useCommentPullRequest(refOf)
  const send = () => {
    if (!draft || !text.trim() || comment.isPending) return
    void comment.mutateAsync({ body: text.trim(), ...(replyTo ? { replyTo } : {}) })
      .then(() => { acknowledge(draft); onDone?.() })
      .catch(() => { /* Said under the field. */ })
  }
  const field = {
    value: text, autoFocus, 'aria-label': label, placeholder: label,
    onChange: (event: ChangeEvent<HTMLTextAreaElement>) => setText(event.target.value),
    onKeyDown: (event: KeyboardEvent) => { if (returnPublishes(event)) { event.preventDefault(); send() } },
  }
  // One line until it is written in, its button inside: nothing of it can end up under the keyboard.
  if (phone) return (
    <form className="flex flex-col gap-2" onSubmit={(event) => { event.preventDefault(); send() }}>
      <div className="phone-note-field">
        <textarea rows={1} {...field} onBlur={() => { if (!text.trim()) onDone?.() }} />
        {text.trim() ? <button type="submit" disabled={comment.isPending} aria-label={submit} className="phone-note-send"><SendHorizontal aria-hidden size={18} /></button> : null}
      </div>
      {comment.error ? <Banner>{comment.error.message}</Banner> : null}
    </form>
  )
  return (
    <form className="flex flex-col gap-2" onSubmit={(event) => { event.preventDefault(); send() }}>
      <textarea rows={replyTo ? 2 : 3} {...field} className={REVIEW_TEXTAREA} />
      {comment.error ? <Banner>{comment.error.message}</Banner> : null}
      <div className="flex justify-end gap-1.5">
        {onDone ? <Button size="sm" variant="ghost" type="button" onClick={() => { setText(''); onDone() }}>{t('dialog.cancel')}</Button> : null}
        <Button size="sm" variant="secondary" type="submit" busy={comment.isPending} disabled={!text.trim()}>{submit}</Button>
      </div>
    </form>
  )
}

export const REVIEW_TEXTAREA = 'block w-full resize-y rounded-md border border-line-strong bg-canvas px-3 py-2 text-base text-ink placeholder:text-ink-faint focus-visible:outline-2 focus-visible:outline-accent md:text-sm'

const CHECKS = {
  failure: { icon: CircleX, tone: 'text-critical' },
  pending: { icon: Clock, tone: 'text-caution' },
  success: { icon: CircleCheck, tone: 'text-positive' },
  skipped: { icon: CircleDashed, tone: 'text-ink-faint' },
} as const

/** One line while all is well; what failed or still runs shows without asking. */
function Checks({ pull }: { pull: PullRequestDetailDto }) {
  const t = useTranslate()
  const [all, setAll] = useState(false)
  const count = (state: keyof typeof CHECKS) => pull.checkRuns.filter((run) => run.state === state).length
  const settled = count('success') + count('skipped')
  const shown = pull.checkRuns.filter((run) => all || run.state === 'failure' || run.state === 'pending')
  const worst = count('failure') ? 'failure' : count('pending') ? 'pending' : 'success'
  const Icon = CHECKS[worst].icon
  return (
    <section aria-label={t('pulls.checks')} className="rounded-md border border-line text-sm">
      <button type="button" aria-expanded={all} onClick={() => setAll((value) => !value)} disabled={settled === 0}
        className="flex min-h-11 w-full items-center gap-2 px-3 text-left enabled:hover:bg-surface-high md:min-h-9">
        <Icon size={15} className={cx('shrink-0', CHECKS[worst].tone)} />
        <span className="flex-1">{t(`worktrees.pr.checks.${worst}`)}</span>
        <span className="text-xs tabular-nums text-ink-faint">{t('pulls.checks.count', { done: count('success'), total: pull.checkRuns.length })}</span>
      </button>
      {shown.length > 0 ? (
        <ul className="border-t border-line px-3 py-1">
          {shown.map((run, index) => {
            const { icon: Mark, tone } = CHECKS[run.state]
            return (
              <li key={index} className="flex min-h-8 items-center gap-2 text-xs phone:min-h-11 phone:type-14">
                <Mark size={13} className={cx('shrink-0', tone)} />
                {run.url
                  ? <a href={run.url} target="_blank" rel="noreferrer" className="inline-flex min-w-0 items-center gap-1 hover:text-accent hover:underline phone:min-h-11"><span className="truncate">{run.name}</span><ExternalLink size={11} className="shrink-0" /></a>
                  : <span className="truncate">{run.name}</span>}
              </li>
            )
          })}
        </ul>
      ) : null}
    </section>
  )
}
