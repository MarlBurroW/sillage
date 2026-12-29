import { Scale } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import type { DecisionDto, DecisionStatus } from '@sillage/protocol'
import { DecisionSourceLine, decisionDue } from '../components/decisions/DecisionSource'
import { DeskDecisions } from '../components/decisions/DeskDecisions'
import { decisionOption, decisionQuestion } from '../components/decisions/decision-text'
import { PhoneScreen } from '../components/phone/PhoneScreen'
import { EmptyState, TabStrip, cx } from '../components/ui'
import { Pressable } from '../components/ui/Pressable'
import { openDecision, useDecisions } from '../lib/decisions'
import { useTranslate, type MessageKey } from '../lib/i18n'
import { usePhoneLayout } from '../lib/viewport'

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
  const phone = usePhoneLayout()
  const [params, setParams] = useSearchParams()

  useEffect(() => {
    const open = params.get('open')
    if (!open) return
    openDecision(open)
    const next = new URLSearchParams(params)
    next.delete('open')
    setParams(next, { replace: true })
  }, [params, setParams])

  return phone ? <PhoneDecisions /> : <DeskDecisions />
}

function PhoneDecisions() {
  const t = useTranslate()
  const [view, setView] = useState<'pending' | 'all'>('pending')
  const { data: decisions, isPending, refetch } = useDecisions(view)
  const views = (['pending', 'all'] as const).map((value) => ({ value, label: t(value === 'pending' ? 'decision.page.pending' : 'decision.page.all') }))
  const empty = !isPending && !decisions?.length
  return (
    <PhoneScreen title={t('decision.page.title')} info={t('decision.page.description')} memory={`decisions:${view}`} restore="always" onRefresh={() => refetch()}
      row={<TabStrip look="segments" label={t('decision.page.title')} value={view} onChange={setView} fill items={views} />}>
      {empty ? <EmptyState alone icon={<Scale size={22} />} title={t(view === 'pending' ? 'decision.page.emptyPending' : 'decision.page.empty')} description={t('decision.page.emptyHint')} />
        : <ul>{decisions?.map((decision) => <DecisionLine key={decision.id} decision={decision} />)}</ul>}
    </PhoneScreen>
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
