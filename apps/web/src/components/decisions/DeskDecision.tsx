import { ArrowUpRight, Check, CircleQuestionMark, Clock } from 'lucide-react'
import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Link } from 'react-router-dom'
import { conversationPath, type DecisionDto } from '@sillage/protocol'
import { ApiRequestError } from '../../lib/api'
import { useCarriedState } from '../../lib/carried-state'
import { formatFullMoment } from '../../lib/dates'
import { openDecision, openedDecision, useAnswerDecision, type useDecision } from '../../lib/decisions'
import { giveFocus } from '../../lib/focus-ring'
import { useTranslate } from '../../lib/i18n'
import { useNow } from '../../lib/now'
import { pushToast } from '../../lib/toasts'
import { Markdown } from '../chat/Markdown'
import { Bone, Bones, Button, FieldLabel, LoadFailed, PageNotice, StateTile, Tag, TextArea, buttonClass, cx } from '../ui'
import * as Sheet from '../ui/Sheet'
import { DecisionFrom, decisionHurries, decisionLeft } from './DecisionSource'
import { decisionContext, decisionOption, decisionQuestion, decisionSilence } from './decision-text'

const close = () => openDecision(null)

/**
 * One decision in a window: the question whole, then the answer. An answer pressed where the question
 * stood comes here already chosen, the keyboard on « Send »: what is sent ends an agent's wait for
 * good, so it is always one key away and never gone by itself. Closed meanwhile, it says how.
 */
export function DeskDecision({ decision }: { decision: DecisionDto }) {
  const t = useTranslate()
  const [asked] = useState(openedDecision)
  const [option, setOption] = useCarriedState(`decision.option:${decision.id}`, asked.option !== null && decision.options.includes(asked.option) ? asked.option : null)
  const [text, setText] = useCarriedState(`decision.text:${decision.id}`, '')
  const answer = useAnswerDecision(() => {
    // Before the lists are read again: what was pressed is still there to have the focus back.
    close()
    pushToast({ kind: 'said', about: `decision:${decision.id}`, text: t('decision.sent') })
  })
  const now = useNow()
  const body = useFirstFocus()
  const note = useId()
  const pending = decision.status === 'pending'
  // Cleanup proposals use choices; there is no agent to message.
  const worktree = decision.source.kind === 'worktree'
  const words = decision.options.length === 0
  const ready = option !== null || (!worktree && text.trim() !== '')
  const context = decisionContext(decision, t)

  const submit = () => {
    if (pending && ready && !answer.isPending) answer.mutate({ id: decision.id, option, text: text.trim() })
  }

  return (
    <form className="contents" onSubmit={(event) => { event.preventDefault(); submit() }}>
      <Sheet.Header title={t(pending ? 'decision.dialog.kicker' : `decision.status.${decision.status}`)} busy={answer.isPending} />
      <Sheet.Body ref={body} className="flex flex-col gap-4" data-decision={decision.status}>
        <div className="desk-decision-ask">
          <DecisionFrom decision={decision} />
          {/* Whole, whatever its length: this is what is asked. */}
          <h3>{decisionQuestion(decision, t)}</h3>
          {context ? <Markdown text={context} /> : null}
        </div>
        {pending ? (
          <>
            {words ? null : <Choices decision={decision} value={option} onChange={setOption} first={!asked.words && option === null} />}
            {worktree ? null : (
              <div>
                <FieldLabel htmlFor={note} optional={words ? undefined : t('decision.dialog.optional')}>{t(words ? 'decision.dialog.free' : 'decision.dialog.precision')}</FieldLabel>
                <TextArea id={note} value={text} rows={3} maxLength={4000} placeholder={t('decision.dialog.notePlaceholder')} onChange={(event) => setText(event.target.value)}
                  data-first={asked.words || words ? '' : undefined} />
              </div>
            )}
            <p className={cx('desk-decision-clock', decisionHurries(decision, now) && 'text-caution')}>
              <Clock size={14} aria-hidden="true" className="shrink-0" />
              <span>{decisionLeft(decision, t, now)}. {decisionSilence(decision, t)}</span>
            </p>
            {answer.isError ? <PageNotice box tone="critical">{answer.error.message}</PageNotice> : null}
          </>
        ) : <Outcome decision={decision} />}
      </Sheet.Body>
      <Sheet.Footer missing={pending && !ready && !answer.isPending && {
        text: t(worktree ? 'decision.dialog.needsChoice' : words ? 'decision.dialog.needsWords' : 'decision.dialog.needs'),
        field: words ? note : firstChoice(decision.id),
      }}>
        <Origin decision={decision} />
        {pending ? (
          <>
            <Sheet.Close asChild><Button type="button" variant="ghost" disabled={answer.isPending}>{t('decision.dialog.later')}</Button></Sheet.Close>
            <Button type="submit" busy={answer.isPending} disabled={!ready} data-first={!asked.words && option !== null ? '' : undefined}>{t('decision.dialog.send')}</Button>
          </>
        ) : <Sheet.Close asChild><Button type="button" variant="secondary" data-first="">{t('common.close')}</Button></Sheet.Close>}
      </Sheet.Footer>
    </form>
  )
}

const firstChoice = (id: string) => `decision-${id}-answer`

/** The answers offered. Pressed again, the one chosen is let go: a free answer may stand alone. */
function Choices({ decision, value, onChange, first }: { decision: DecisionDto; value: string | null; onChange: (value: string | null) => void; first: boolean }) {
  const t = useTranslate()
  const { options } = decision
  const current = value === null ? -1 : options.indexOf(value)
  /** As in any group of this kind an arrow chooses; with nothing chosen, the first one takes where the focus is. */
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 0
    const radios = [...event.currentTarget.querySelectorAll<HTMLElement>('[role=radio]')]
    const from = radios.indexOf(event.target as HTMLElement)
    if (!step || from < 0) return
    event.preventDefault()
    const next = current < 0 ? from : (from + step + radios.length) % radios.length
    onChange(options[next]!)
    radios[next]?.focus()
  }
  return (
    <div role="radiogroup" aria-label={t('decision.dialog.options')} className="flex flex-col gap-2" onKeyDown={onKeyDown}>
      {options.map((option, index) => (
        <button key={option} type="button" role="radio" aria-checked={option === value} tabIndex={index === Math.max(0, current) ? 0 : -1} id={index === 0 ? firstChoice(decision.id) : undefined}
          data-first={first && index === 0 ? '' : undefined} onClick={() => onChange(option === value ? null : option)} className="desk-choice">
          <span className="desk-decision-answer">
            <span className="min-w-0 wrap-anywhere">{decisionOption(decision, option, t)}</span>
            {option === decision.defaultOption ? <Tag>{t('decision.dialog.default')}</Tag> : null}
          </span>
          <span aria-hidden="true" className="w-4 shrink-0 text-accent">{option === value ? <Check size={16} /> : null}</span>
        </button>
      ))}
    </div>
  )
}

/** Where the question comes from: the session that asked it, or the worktrees of a cleaning. */
function Origin({ decision }: { decision: DecisionDto }) {
  const t = useTranslate()
  const worktree = decision.source.kind === 'worktree'
  return (
    <Link to={worktree ? `/p/${decision.projectId}/worktrees` : conversationPath({ projectId: decision.projectId, id: decision.conversationId })} onClick={close}
      className={cx(buttonClass({ size: 'sm', variant: 'ghost' }), 'desk-foot-lead')} data-ghost="">
      <ArrowUpRight size={16} />
      {t(worktree ? 'decision.worktree.open' : 'decision.dialog.openSession')}
    </Link>
  )
}

/** Closed-decision outcome: answer, expiry, or withdrawal. */
function Outcome({ decision }: { decision: DecisionDto }) {
  const t = useTranslate()
  const { answer, status } = decision
  const what = status === 'withdrawn' ? t('decision.outcome.withdrawnByAgent')
    : status === 'expired' ? t('decision.outcome.expired') : t('decision.outcome.answered', { name: answer?.byName ?? '?' })
  return (
    <div className="desk-decision-outcome">
      <p>{answer ? t('decision.outcome.at', { outcome: what, when: formatFullMoment(answer.at) }) : what}</p>
      {answer?.option ? status === 'expired'
        ? <div>{t('decision.outcome.applied', { option: decisionOption(decision, answer.option, t) })}</div>
        : <strong>{decisionOption(decision, answer.option, t)}</strong> : null}
      {answer?.text ? <div className="whitespace-pre-wrap">{answer.text}</div> : null}
      {status === 'expired' && !answer?.option ? <div>{t('decision.outcome.noAnswer')}</div> : null}
      {status === 'withdrawn' ? <div>{decision.withdrawnReason ?? t('decision.outcome.withdrawn')}</div> : null}
    </div>
  )
}

/** The same window while its decision is not known: on its way, deleted, or refused by the server. */
export function DecisionUnread({ title, query }: { title: string; query: ReturnType<typeof useDecision> }) {
  const t = useTranslate()
  const body = useFirstFocus()
  const gone = query.error instanceof ApiRequestError && query.error.status === 404
  return (
    <>
      <Sheet.Header title={title} />
      <Sheet.Body ref={body}>
        {gone ? <StateTile icon={<CircleQuestionMark />} title={t('decision.dialog.missing')} />
          : query.isError ? <LoadFailed title={t('decision.dialog.failed')} error={query.error} icon={<CircleQuestionMark />} retry={() => query.refetch()} />
          : <Bones><Bone className="mb-3 h-2.5 w-2/5" /><Bone className="mb-5 h-4 w-4/5" /><Bone className="mb-2 h-3 w-full" /><Bone className="h-3 w-3/5" /></Bones>}
      </Sheet.Body>
      <Sheet.Footer><Sheet.Close asChild><Button variant="secondary">{t('common.close')}</Button></Sheet.Close></Sheet.Footer>
    </>
  )
}

/**
 * A window opens before its decision is there when it comes from a link: the focus then waits on the
 * window itself, and goes where it would have gone once there is something to answer.
 */
function useFirstFocus() {
  const body = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const layer = body.current?.closest('[role=dialog]')
    if (layer && document.activeElement === layer) giveFocus(layer.querySelector<HTMLElement>('[data-first]'), { still: true })
  }, [])
  return body
}
