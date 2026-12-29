import type { DecisionDto } from '@sillage/protocol'
import { CheckCheck, CircleQuestionMark, Clock } from 'lucide-react'
import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { formatShortDate, relativeDate } from '../../lib/dates'
import { byDeadline, decisionHistory, openDecision, useDecisions } from '../../lib/decisions'
import { useTranslate } from '../../lib/i18n'
import { useNow } from '../../lib/now'
import { useRovingFocus } from '../../lib/roving-focus'
import { holdsWords } from '../../lib/search'
import { Markdown } from '../chat/Markdown'
import { Button, DataTable, ListCard, NoMatch, Page, PageBar, PageBody, PageState, PageStrip, StripSearch, TableName, Tag, Tooltip, cx, type PageTab } from '../ui'
import { DecisionFrom, DecisionIcon, decisionHurries, decisionLeft } from './DecisionSource'
import { decisionContext, decisionOption, decisionQuestion } from './decision-text'

type Tab = 'pending' | 'all'

/**
 * What autonomous sessions asked: the questions that wait, each with its answers, then all of them as
 * a table to look through. An answer opens the window with itself chosen rather than leaving at once.
 */
export function DeskDecisions() {
  const t = useTranslate()
  const [params, setParams] = useSearchParams()
  const tab: Tab = params.get('show') === 'all' ? 'all' : 'pending'
  const pending = useDecisions('pending')
  const setTab = (next: Tab) => setParams(next === 'all' ? { show: 'all' } : {}, { replace: true })
  const tabs: PageTab<Tab>[] = [
    { value: 'pending', label: t('decision.page.pending'), count: pending.data?.length || undefined, tone: 'caution' },
    { value: 'all', label: t('decision.page.all') },
  ]
  const [query, setQuery] = useState('')
  const all = useDecisions('all', { everySource: true, enabled: tab === 'all' })
  return (
    <Page>
      <PageBar<Tab> mark={<CircleQuestionMark size={20} />} title={t('decision.page.title')} hint={t('decision.page.description')} tabs={tabs} tab={tab} onTab={setTab} />
      {tab === 'all' ? <PageStrip label={t('decision.page.search')}><StripSearch label={t('decision.page.search')} value={query} onChange={setQuery} disabled={all.data?.length === 0} /></PageStrip> : null}
      <PageBody memory={`decisions:${tab}`} onRefresh={() => (tab === 'all' ? all : pending).refetch()}>
        {tab === 'all' ? (
          <PageState key="all" query={all} rows={6} tall table failed={t('decision.page.failed')} icon={<CircleQuestionMark />}
            empty={all.data?.length === 0 && { title: t('decision.page.empty'), text: t('decision.page.emptyHint') }}>
            {(decisions) => <History decisions={decisions} query={query} onClear={() => setQuery('')} />}
          </PageState>
        ) : (
          <PageState key="pending" query={pending} rows={2} tall failed={t('decision.page.failed')} icon={<CircleQuestionMark />}
            empty={pending.data?.length === 0 && { icon: <CheckCheck />, title: t('decision.page.none'), text: t('decision.page.emptyHint'), action: <Button size="sm" variant="secondary" onClick={() => setTab('all')}>{t('decision.page.past')}</Button> }}>
            {(decisions) => <Waiting decisions={decisions} />}
          </PageState>
        )}
      </PageBody>
    </Page>
  )
}

/** Nearest deadline first. One stop for the keyboard: ↑ ↓ from question to question, ← → along the answers. */
function Waiting({ decisions }: { decisions: DecisionDto[] }) {
  const list = useRovingFocus<HTMLUListElement>({ rows: '.desk-decision' })
  return (
    <ul ref={list} className="flex flex-col gap-4">
      {[...decisions].sort(byDeadline).map((decision) => <Question key={decision.id} decision={decision} />)}
    </ul>
  )
}

function Question({ decision }: { decision: DecisionDto }) {
  const t = useTranslate()
  const now = useNow()
  const question = decisionQuestion(decision, t)
  const context = decisionContext(decision, t)
  return (
    <li className="desk-card" data-decision-card={decision.id} aria-label={question}><div className="desk-decision">
      <header>
        <h2>{question}</h2>
        <span className="desk-decision-left" data-tone={decisionHurries(decision, now) ? 'caution' : undefined}><Clock size={14} aria-hidden="true" />{decisionLeft(decision, t, now)}</span>
      </header>
      <DecisionFrom decision={decision} />
      {context ? <Markdown text={context} /> : null}
      <div className="desk-decision-answers">
        {decision.options.map((option) => {
          const answer = (
            <Button key={option} size="wrap" variant="secondary" className="text-left" onClick={() => openDecision(decision.id, option)}>
              <span className="min-w-0 wrap-anywhere whitespace-normal">{decisionOption(decision, option, t)}</span>
              {option === decision.defaultOption ? <Tag>{t('decision.dialog.default')}</Tag> : null}
            </Button>
          )
          return option === decision.defaultOption
            ? <Tooltip key={option} label={t('decision.dialog.fallback', { option: decisionOption(decision, option, t) })}>{answer}</Tooltip>
            : answer
        })}
        {decision.source.kind === 'worktree' ? null
          : <Button size="sm" variant={decision.options.length ? 'ghost' : 'secondary'} onClick={() => openDecision(decision.id, null, true)}>{t(decision.options.length ? 'decision.other' : 'wall.tile.decide')}</Button>}
      </div>
    </div></li>
  )
}

function History({ decisions, query, onClear }: { decisions: DecisionDto[]; query: string; onClear: () => void }) {
  const t = useTranslate()
  const rows = decisionHistory(decisions).filter((decision) => holdsWords(query, [
    decisionQuestion(decision, t), decision.source.label, decision.projectName, decision.answer?.option && decisionOption(decision, decision.answer.option, t), decision.answer?.text,
  ]))
  if (rows.length === 0) return <NoMatch text={query} onClear={onClear} />
  return (
    <ListCard content="bare">
      <DataTable tall label={t('decision.page.title')} name="question" rows={rows} rowKey={({ id }) => id} line={({ id }) => ({ onOpen: () => openDecision(id), data: { 'data-decision-row': id } })}
        columns={[
          { id: 'source', label: t('decision.page.source'), silent: true, width: '1rem', cell: (decision) => <DecisionIcon decision={decision} /> },
          { id: 'question', label: t('decision.page.question'), width: 'minmax(0, 1.5fr)', cell: (decision) => <TableName name={decisionQuestion(decision, t)} detail={`${decision.source.label}, ${decision.projectName}`} /> },
          { id: 'answer', label: t('decision.page.answer'), width: 'minmax(0, 1fr)', cell: (decision) => <Settled decision={decision} /> },
          { id: 'when', label: t('decision.page.when'), width: '6rem', align: 'end', figures: true, from: 700, cell: (decision) => (
            <span className="truncate text-xs text-ink-faint">{decision.status === 'pending' ? relativeDate(decision.createdAt) : formatShortDate(decision.answer?.at ?? decision.createdAt)}</span>
          ) },
        ]} />
    </ListCard>
  )
}

/** How it ended, in two lines: the answer and who gave it, or what happened without one. */
function Settled({ decision }: { decision: DecisionDto }) {
  const t = useTranslate()
  const now = useNow()
  const { answer, status } = decision
  const option = answer?.option ? decisionOption(decision, answer.option, t) : null
  const [what, more, tone] = status === 'pending' ? [t('decision.status.pending'), decisionLeft(decision, t, now), 'text-caution']
    : status === 'answered' ? [option ?? answer?.text ?? '', option && answer?.text ? answer.text : t('decision.outcome.answered', { name: answer?.byName ?? '?' }), null]
    : status === 'expired' ? [t('decision.status.expired'), option ? t('decision.outcome.applied', { option }) : t('decision.outcome.silent'), 'text-caution']
    : [t('decision.status.withdrawn'), decision.withdrawnReason ?? '', 'text-ink-faint']
  return (
    <span className="desk-decision-end">
      <span className={cx('truncate font-medium', tone ?? 'text-ink')}>{what}</span>
      {more ? <span className="truncate text-xs text-ink-faint">{more}</span> : null}
    </span>
  )
}
