import { ArrowUpRight, Check } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { conversationPath, type DecisionDto } from '@sillage/protocol'
import { openDecision, useAnswerDecision, useDecision, useOpenDecision } from '../../lib/decisions'
import { useTranslate } from '../../lib/i18n'
import { Markdown } from '../chat/Markdown'
import { Badge, Banner, Button, cx } from '../ui'
import * as Sheet from '../ui/Sheet'
import { DecisionSourceLine, decisionDue } from './DecisionSource'
import { decisionContext, decisionOption, decisionQuestion } from './decision-text'

/**
 * Answer decisions opened from sidebar, toast, history, or notifications without entering
 * conversations, still one click away.
 */
export function DecisionDialog() {
  const t = useTranslate()
  const id = useOpenDecision()
  const { data: decision, isError } = useDecision(id)

  return (
    <Sheet.Root open={id !== null} onOpenChange={(next) => { if (!next) openDecision(null) }}>
      <Sheet.Content width="38.75rem">
        <Sheet.Header
          title={t(!decision || decision.status === 'pending' ? 'decision.dialog.kicker' : `decision.status.${decision.status}`)}
          detail={decision ? <DecisionSourceLine decision={decision} /> : null}
        />
        {decision ? <DecisionBody key={decision.id} decision={decision} />
          : <Sheet.Body className="text-sm text-ink-soft">{isError ? t('decision.dialog.missing') : '…'}</Sheet.Body>}
      </Sheet.Content>
    </Sheet.Root>
  )
}

function DecisionBody({ decision }: { decision: DecisionDto }) {
  const t = useTranslate()
  const answer = useAnswerDecision()
  const [option, setOption] = useState<string | null>(null)
  const [text, setText] = useState('')
  const pending = decision.status === 'pending'
  // Cleanup proposals use choices; there is no agent to message.
  const worktree = decision.source.kind === 'worktree'
  const context = decisionContext(decision, t)
  // Explain decisions resolved elsewhere while users considered them rather than failing on submission.
  useEffect(() => { if (!pending) answer.reset() }, [pending]) // eslint-disable-line react-hooks/exhaustive-deps

  const submit = () => {
    if (!pending || answer.isPending || (option === null && !text.trim())) return
    answer.mutate({ id: decision.id, option, text: text.trim() })
  }

  return (
    <form className="flex min-h-0 flex-auto flex-col" onSubmit={(event) => { event.preventDefault(); submit() }}>
      <Sheet.Body className="flex flex-col gap-5 sm:p-6">
        {/* Whole, whatever its length: this is what is asked. */}
        <h3 className="text-lg leading-snug font-semibold text-ink">{decisionQuestion(decision, t)}</h3>
        {context ? (
          <div className="min-w-0 rounded-xl border border-line bg-sunken/50 px-4 py-3 text-sm leading-relaxed break-words text-ink-soft">
            <Markdown text={context} />
          </div>
        ) : null}

        {pending ? (
          <>
            {decision.options.length > 0 ? (
              <div role="radiogroup" aria-label={t('decision.dialog.options')} className="flex flex-col gap-2">
                {decision.options.map((entry) => (
                  <button
                    key={entry}
                    type="button"
                    role="radio"
                    aria-checked={option === entry}
                    onClick={() => setOption((current) => (current === entry ? null : entry))}
                    className={cx(
                      'flex min-h-11 items-center gap-2.5 rounded-lg border px-3.5 py-2 text-left text-sm transition-colors',
                      option === entry ? 'border-accent bg-accent-wash text-ink' : 'border-line text-ink-soft hover:border-line-strong hover:bg-surface-high',
                    )}
                  >
                    <span className="min-w-0 flex-1">{decisionOption(decision, entry, t)}</span>
                    {decision.defaultOption === entry ? <Badge>{t('decision.dialog.default')}</Badge> : null}
                    {option === entry ? <Check size={15} className="shrink-0 text-accent" /> : null}
                  </button>
                ))}
              </div>
            ) : null}
            {worktree ? null : <label className="flex flex-col gap-1.5 text-sm font-medium text-ink-soft">
              {t(decision.options.length > 0 ? 'decision.dialog.note' : 'decision.dialog.free')}
              <textarea
                value={text}
                rows={3}
                maxLength={4000}
                placeholder={t('decision.dialog.notePlaceholder')}
                onChange={(event) => setText(event.target.value)}
                onKeyDown={(event) => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) submit() }}
                className="w-full resize-y rounded-md border border-line bg-sunken px-3 py-2 text-sm font-normal text-ink outline-none placeholder:text-ink-faint focus:border-accent"
              />
            </label>}
            <p className="text-xs text-ink-faint">
              {decisionDue(decision, t)}
              {worktree
                ? ` ${t('decision.worktree.expiry')}`
                : decision.defaultOption
                  ? ` ${t('decision.dialog.fallback', { option: decision.defaultOption })}`
                  : ` ${t('decision.dialog.noFallback')}`}
            </p>
            {answer.isError ? <Banner>{answer.error.message}</Banner> : null}
          </>
        ) : (
          <DecisionOutcome decision={decision} />
        )}
      </Sheet.Body>

      <Sheet.Footer className="flex-wrap">
        <Link
          to={worktree ? `/p/${decision.projectId}#worktrees` : conversationPath({ projectId: decision.projectId, id: decision.conversationId })}
          onClick={() => openDecision(null)}
          className="inline-flex min-h-9 items-center gap-1 text-sm text-ink-faint hover:text-accent"
        >
          {t(worktree ? 'decision.worktree.open' : 'decision.dialog.openSession')}
          <ArrowUpRight size={14} />
        </Link>
        <div className="flex-1" />
        <Button type="button" variant="ghost" onClick={() => openDecision(null)}>{t(pending ? 'decision.dialog.later' : 'common.close')}</Button>
        {pending ? (
          <Button type="submit" disabled={answer.isPending || (option === null && !text.trim())}>
            {t(answer.isPending ? 'decision.dialog.sending' : 'decision.dialog.send')}
          </Button>
        ) : null}
      </Sheet.Footer>
    </form>
  )
}

/** Closed-decision outcome: answer, expiry, or withdrawal. */
function DecisionOutcome({ decision }: { decision: DecisionDto }) {
  const t = useTranslate()
  if (decision.status === 'withdrawn') {
    return <Banner tone="info">{decision.withdrawnReason ? t('decision.outcome.withdrawnBecause', { reason: decision.withdrawnReason }) : t('decision.outcome.withdrawn')}</Banner>
  }
  const answer = decision.answer
  return (
    <div className="flex flex-col gap-1.5 rounded-xl border border-line px-4 py-3 text-sm">
      <p className="text-xs text-ink-faint">
        {decision.status === 'expired'
          ? t('decision.outcome.expired')
          : t('decision.outcome.answered', { name: answer?.byName ?? '?' })}
      </p>
      {answer?.option ? <p className="font-medium text-ink">{decisionOption(decision, answer.option, t)}</p> : null}
      {answer?.text ? <p className="whitespace-pre-wrap text-ink-soft">{answer.text}</p> : null}
      {decision.status === 'expired' && !answer?.option ? <p className="text-ink-soft">{t('decision.outcome.noAnswer')}</p> : null}
    </div>
  )
}
