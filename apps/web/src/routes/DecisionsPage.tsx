import { Scale } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import type { DecisionDto, DecisionStatus } from '@sillage/protocol'
import { NavColumnUnfoldButton } from '../components/NavColumnUnfoldButton'
import { DecisionSourceLine, decisionDue } from '../components/decisions/DecisionSource'
import { PhoneScreen } from '../components/phone/PhoneScreen'
import { Badge, EmptyState, ScrollArea, TabStrip, cx } from '../components/ui'
import { Pressable } from '../components/ui/Pressable'
import { openDecision, useDecisions } from '../lib/decisions'
import { useTranslate, type MessageKey } from '../lib/i18n'
import { usePhoneLayout } from '../lib/viewport'
import { decisionOption, decisionQuestion } from '../components/decisions/decision-text'

const STATUS: Record<DecisionStatus, { label: MessageKey; tone: 'accent' | 'positive' | 'neutral' | 'caution' }> = {
  pending: { label: 'decision.status.pending', tone: 'accent' },
  answered: { label: 'decision.status.answered', tone: 'positive' },
  expired: { label: 'decision.status.expired', tone: 'caution' },
  withdrawn: { label: 'decision.status.withdrawn', tone: 'neutral' },
}

/**
 * Account decisions: pending first, then history of resolutions, who answered, or deadline
 * outcomes. `?open=` opens a decision, the URL used by notifications.
 */
export function DecisionsPage() {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const [params, setParams] = useSearchParams()
  const [view, setView] = useState<'pending' | 'all'>('pending')
  const { data: decisions, isPending, refetch } = useDecisions(view)

  useEffect(() => {
    const open = params.get('open')
    if (!open) return
    openDecision(open)
    const next = new URLSearchParams(params)
    next.delete('open')
    setParams(next, { replace: true })
  }, [params, setParams])

  const views = (['pending', 'all'] as const).map((value) => ({ value, label: t(value === 'pending' ? 'decision.page.pending' : 'decision.page.all') }))
  const empty = !isPending && !decisions?.length
  if (phone) return (
    <PhoneScreen title={t('decision.page.title')} info={t('decision.page.description')} memory={`decisions:${view}`} restore="always" onRefresh={() => refetch()}
      row={<TabStrip look="segments" label={t('decision.page.title')} value={view} onChange={setView} fill items={views} />}>
      {empty ? <EmptyState alone icon={<Scale size={22} />} title={t(view === 'pending' ? 'decision.page.emptyPending' : 'decision.page.empty')} description={t('decision.page.emptyHint')} />
        : <ul>{decisions?.map((decision) => <DecisionLine key={decision.id} decision={decision} />)}</ul>}
    </PhoneScreen>
  )

  return (
    <ScrollArea memory={`decisions:${view}`} restore="always" className="h-full" contentClassName="mx-auto flex w-full max-w-3xl flex-col gap-5 px-4 py-6 md:px-8">
      <header className="flex items-center gap-3">
        <NavColumnUnfoldButton />
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-semibold tracking-tight">{t('decision.page.title')}</h1>
          <p className="text-sm text-ink-faint">{t('decision.page.description')}</p>
        </div>
      </header>
      <div role="tablist" className="flex gap-5 border-b border-line">
        {views.map(({ value, label }) => (
          <button key={value} type="button" role="tab" aria-selected={view === value} onClick={() => setView(value)}
            className={cx('min-h-11 border-b-2 text-sm font-medium transition-colors', view === value ? 'border-accent text-accent' : 'border-transparent text-ink-faint hover:text-ink')}>
            {label}
          </button>
        ))}
      </div>
      {empty ? (
        <EmptyState title={t(view === 'pending' ? 'decision.page.emptyPending' : 'decision.page.empty')} description={t('decision.page.emptyHint')} />
      ) : (
        <ul className="flex flex-col gap-2">
          {decisions?.map((decision) => <DecisionRow key={decision.id} decision={decision} />)}
        </ul>
      )}
    </ScrollArea>
  )
}

const TONES = { accent: 'text-accent', positive: 'text-positive', caution: 'text-caution', neutral: 'text-ink-faint' }

/** On a phone, a line of the list: the question whole, then who asks, and until when or what was answered. */
function DecisionLine({ decision }: { decision: DecisionDto }) {
  const t = useTranslate()
  const status = STATUS[decision.status]
  const answer = answerOf(decision, t)
  return (
    <li>
      <Pressable onClick={() => openDecision(decision.id)} className="list-line w-full" data-unread={decision.status === 'pending' || undefined}>
        <span className="list-line-text">
          <span className="list-line-title whitespace-normal"><span className="line-clamp-3 wrap-anywhere">{decisionQuestion(decision, t)}</span></span>
          <DecisionSourceLine decision={decision} className="type-13 mt-0.5" />
          <span className={cx('type-13 block truncate', decision.status === 'pending' ? 'text-caution' : TONES[status.tone])}>
            {decision.status === 'pending' ? decisionDue(decision, t) : answer ? `${t(status.label)} · ${answer}` : t(status.label)}
          </span>
        </span>
      </Pressable>
    </li>
  )
}

const answerOf = (decision: DecisionDto, t: ReturnType<typeof useTranslate>) => decision.answer
  ? [decision.answer.option ? decisionOption(decision, decision.answer.option, t) : null, decision.answer.text].filter(Boolean).join(' — ')
  : ''

function DecisionRow({ decision }: { decision: DecisionDto }) {
  const t = useTranslate()
  const status = STATUS[decision.status]
  const answer = answerOf(decision, t)
  return (
    <li>
      <button type="button" onClick={() => openDecision(decision.id)} className="surface flex w-full flex-col gap-1.5 rounded-xl border border-line px-4 py-3 text-left hover:border-line-strong">
        <span className="flex items-start gap-2">
          <span className="min-w-0 flex-1 text-sm font-medium text-ink">{decisionQuestion(decision, t)}</span>
          <Badge tone={status.tone}>{t(status.label)}</Badge>
        </span>
        <DecisionSourceLine decision={decision} />
        {decision.status === 'pending' ? <span className="text-xs text-ink-faint">{decisionDue(decision, t)}</span> : null}
        {answer ? <span className="truncate text-xs text-ink-soft">→ {answer}</span> : null}
      </button>
    </li>
  )
}
