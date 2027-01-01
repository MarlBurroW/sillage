import { Check, MessageCircleQuestion } from 'lucide-react'
import { useRef, useState, type ReactNode } from 'react'
import type { AgentQuestion } from '@sillage/protocol'
import type { Settled } from '../../lib/asked-step'
import type { QuestionItem } from '../../lib/chat-fold'
import { useThreadActions } from '../../lib/thread-host'
import { fieldAttributes } from '../../lib/field-kind'
import { giveFocus } from '../../lib/focus-ring'
import { useTranslate } from '../../lib/i18n'
import { keptUnder, useKeeping } from '../../lib/kept-text'
import { usePhoneLayout } from '../../lib/viewport'
import { Button, cx, inputClass } from '../ui'
import { QuestionChoices } from './QuestionChoices'
import { RequestActions, RequestCard, RequestFold, useRequestAnswer } from './RequestCard'

/** An answer not sent yet, by question. */
interface Written {
  choices: Record<string, string[]>
  other: Record<string, string>
}

/**
 * Agent questions. Display and submit multiple questions together like the CLI. Offer free text
 * where supported because option lists cannot cover every answer.
 */
export function QuestionPrompt({
  conversationId,
  item,
  canDecide,
}: {
  conversationId: string
  item: Settled<QuestionItem> & { position?: number }
  canDecide: boolean
}) {
  const written = `question:${conversationId}:${item.position ?? ''}:${item.id}`
  const [choices, setChoices] = useState(() => keptUnder<Written>(written)?.choices ?? {})
  const [other, setOther] = useState(() => keptUnder<Written>(written)?.other ?? {})
  const { answerQuestion } = useThreadActions(item.position)
  const t = useTranslate()
  const { answer, busy, button, error, setError } = useRequestAnswer<'answered' | 'cancelled'>()
  const fields = useRef<HTMLDivElement>(null)

  const STATUS_LABEL: Record<Exclude<QuestionItem['status'], 'pending'>, string> = {
    answered: t('question.status.answered'),
    cancelled: t('question.status.cancelled'),
    expired: t('request.status.expired'),
  }

  const pending = item.status === 'pending'
  // Going to look at another session before answering is the point of a question that waits.
  useKeeping(written, pending && Object.keys({ ...choices, ...other }).length > 0 ? { choices, other } satisfies Written : undefined)
  // The question asked is the title itself; what the CLI calls it goes under it.
  const phone = usePhoneLayout()
  const only = pending && item.questions.length === 1 ? item.questions[0]! : null
  // Codex and others may ask without stopping: said here, as it changes how soon to answer.
  const async = pending && !item.blocking ? t('question.prompt.async') : null

  /** Outbound answers: selected choices plus nonempty free text. */
  const collect = (): Record<string, string[]> => {
    const answers: Record<string, string[]> = {}
    for (const question of item.questions) {
      const selected = [...(choices[question.id] ?? [])]
      const free = other[question.id]?.trim()
      if (free) selected.push(free)
      if (selected.length > 0) answers[question.id] = selected
    }
    return answers
  }

  const answers = pending ? collect() : item.answers

  const toggle = (question: AgentQuestion, label: string) => {
    setError(null)
    setChoices((current) => {
      const selected = current[question.id] ?? []
      if (!question.multiSelect) {
        // Single-choice reselect toggles off so users can return to writing their own answer.
        return { ...current, [question.id]: selected.includes(label) ? [] : [label] }
      }
      return {
        ...current,
        [question.id]: selected.includes(label)
          ? selected.filter((entry) => entry !== label)
          : [...selected, label],
      }
    })
  }

  // Send stays available, as on the other cards: a greyed button does not say which answer it waits for.
  const submit = (given = answers) => {
    const missing = item.questions.findIndex((question) => (given[question.id]?.length ?? 0) === 0)
    if (missing !== -1) {
      setError(t(item.questions.length > 1 ? 'question.missing.one' : 'question.missing'))
      fields.current?.children[missing]?.querySelector<HTMLElement>('button, input')?.focus()
      return
    }
    void answer('answered', () => answerQuestion(conversationId, item.id, 'answered', given))
  }

  /** Enter goes on to what is left to answer, and sends once nothing is. */
  const goOn = (given: Record<string, string[]>) => {
    const next = item.questions.findIndex((question) => (given[question.id]?.length ?? 0) === 0)
    if (next === -1) return submit(given)
    fields.current?.children[next]?.querySelector<HTMLElement>('[data-choice], input')?.focus()
  }

  const enter = (question: AgentQuestion, selected: string[]) => {
    setError(null)
    setChoices((current) => ({ ...current, [question.id]: selected }))
    const free = other[question.id]?.trim()
    goOn({ ...answers, [question.id]: free ? [...selected, free] : selected })
  }

  const options = (question: AgentQuestion): ReactNode => !phone ? (
    <QuestionChoices question={question} selected={pending ? choices[question.id] ?? [] : answers[question.id] ?? []} disabled={!pending || !canDecide || busy}
      onToggle={(label) => toggle(question, label)} onEnter={(selected) => enter(question, selected)} />
  ) : question.options.map((option) => {
    const selected = (answers[question.id] ?? []).includes(option.label)
    return (
      <button
        key={option.label}
        type="button"
        disabled={!pending || !canDecide || busy}
        onClick={() => toggle(question, option.label)}
        aria-pressed={selected}
        className={cx(
          'flex items-start gap-2.5 rounded-md border px-3 py-2 text-left transition-colors',
          'phone:min-h-12 phone:rounded-[0.875rem] phone:px-3.5 phone:py-3',
          selected ? 'border-accent bg-accent-wash' : 'border-line',
          !selected && pending && canDecide && 'hover:border-line-strong hover:bg-surface-high',
          (!pending || !canDecide) && 'cursor-default',
        )}
      >
        <span
          className={cx(
            'mt-0.5 flex size-4 shrink-0 items-center justify-center border phone:mt-px phone:size-5',
            question.multiSelect ? 'rounded-sm' : 'rounded-full',
            selected ? 'border-accent bg-accent text-accent-ink' : 'border-line-strong',
          )}
        >
          {selected ? <Check size={11} strokeWidth={3} /> : null}
        </span>
        <span className="min-w-0">
          <span className="block text-sm phone:type-16">{option.label}</span>
          {option.description ? <span className={cx('block text-xs phone:type-13', selected ? 'text-ink-soft' : 'text-ink-faint')}>{option.description}</span> : null}
          {option.preview ? (
            // Whole on touch: inside a button, it could not be cut with one of its own to open it.
            <pre className="sg-request-well mt-1.5 max-h-40 overflow-auto p-2 font-mono pointer-coarse:max-h-none text-[0.6875rem] whitespace-pre">{option.preview}</pre>
          ) : null}
        </span>
      </button>
    )
  })

  return (
    <RequestCard
      icon={MessageCircleQuestion}
      title={only ? only.question
        : pending ? t('question.prompt.several', { count: item.questions.length })
        : t('question.prompt.pastTitle')}
      answered={item.questions.flatMap((question) => question.secret ? [] : item.answers[question.id] ?? []).join(' · ') || null}
      tookMs={item.tookMs}
      detail={only?.header ? <><span>{only.header}</span>{async ? <span>{async}</span> : null}</> : async ?? (only && !phone ? t('question.prompt.title') : null)}
      info={item.blocking ? null : t('question.prompt.asyncHint')}
      pending={pending}
      canAnswer={canDecide}
      outcome={item.status === 'pending' ? null : { label: STATUS_LABEL[item.status], positive: item.status === 'answered' }}
      error={pending ? error : null}
    >
      <div ref={fields} className="mt-2.5 flex flex-col gap-4">
        {item.questions.map((question) => {
          const given = item.answers[question.id] ?? []
          return (
            <fieldset key={question.id} aria-label={only ? question.question : undefined} className="min-w-0">
              {question.header && !only ? <legend className="mb-0.5 text-xs font-medium text-ink-faint">{question.header}</legend> : null}
              {only ? null : <p data-selectable className={cx('text-sm text-ink', pending && 'phone:type-16 phone:font-medium')}>{question.question}</p>}

              {pending ? (
                <div className={cx('flex flex-col gap-1.5 phone:gap-2', !only && 'mt-2')}>
                  {options(question)}
                  {question.allowOther && canDecide ? (
                    <input
                      {...fieldAttributes(question.secret ? 'token' : 'prose')}
                      type={question.secret ? 'password' : 'text'}
                      value={other[question.id] ?? ''}
                      aria-label={question.question}
                      onChange={(event) => {
                        setError(null)
                        setOther((current) => ({ ...current, [question.id]: event.target.value }))
                      }}
                      onKeyDown={phone ? undefined : (event) => {
                        if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                          event.preventDefault()
                          if (answers[question.id]?.length) goOn(answers)
                        } else if (event.key === 'ArrowUp') {
                          const choices = event.currentTarget.parentElement?.querySelectorAll<HTMLElement>('[data-choice]')
                          if (!choices?.length) return
                          event.preventDefault()
                          giveFocus(choices[choices.length - 1], { ring: true })
                        }
                      }}
                      disabled={busy}
                      placeholder={t(question.options.length > 0 ? 'question.other.placeholderWithOptions' : 'question.other.placeholder')}
                      className={cx(inputClass, 'w-full phone:min-h-12 phone:rounded-[0.875rem]')}
                    />
                  ) : null}
                </div>
              ) : (
                // Once answered, the answer is what one comes back for; the choices it was picked from fold away.
                <div className="mt-1 flex flex-col gap-1">
                  {given.length > 0 ? (
                    <p className="flex items-start gap-1.5 text-sm break-words whitespace-pre-wrap text-ink-soft" data-selectable data-request-answer>
                      <Check size={14} className="mt-[3px] shrink-0 text-positive" aria-hidden />
                      <span className="min-w-0">{question.secret ? '••••••••' : given.join(' · ')}</span>
                    </p>
                  ) : null}
                  {question.options.length > 0 ? (
                    <RequestFold label={t('question.options', { count: question.options.length })}>
                      <div className="flex flex-col gap-1.5">{options(question)}</div>
                    </RequestFold>
                  ) : null}
                </div>
              )}
            </fieldset>
          )
        })}
      </div>

      {pending && canDecide ? (
        <RequestActions>
          <Button size="sm" {...button('answered')} onClick={() => submit()}>{t('question.submit')}</Button>
          <Button size="sm" variant="ghost" {...button('cancelled')} onClick={() => void answer('cancelled', () => answerQuestion(conversationId, item.id, 'cancelled', {}))}>
            {t('question.skip')}
          </Button>
        </RequestActions>
      ) : null}
    </RequestCard>
  )
}
