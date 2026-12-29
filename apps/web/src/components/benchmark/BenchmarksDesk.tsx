import { benchmarkPath, conversationPath, variantAgent, type BenchmarkDto } from '@sillage/protocol'
import { ArrowUpRight, Ban, CircleCheck, CircleX, Ellipsis, FlaskConical, Hand, LoaderCircle, Plus, Repeat, Trophy } from 'lucide-react'
import { Suspense, useState } from 'react'
import { Link } from 'react-router-dom'
import { benchmarkLeader, useBenchmarkActions } from '../../lib/benchmark-page'
import { BENCHMARK_STATE_LABELS, benchmarkMatches, benchmarkProgress, benchmarkState, progressText, useBenchmarks, useWaitingRuns, type BenchmarkState, type WaitingRun } from '../../lib/benchmarks'
import { formatDateTime, formatListDate, relativeDate } from '../../lib/dates'
import { useTranslate } from '../../lib/i18n'
import { lazyWithReload } from '../../lib/lazy-reload'
import { useNow } from '../../lib/now'
import { useUnreadableNotice } from '../../lib/unreadable'
import { useViewMemory } from '../../lib/view-memory'
import { AgentIcon } from '../AgentIcon'
import {
  DataTable, IconButton, ListCard, ListCards, Menu, Page, PageBar, PageBody, PageNotice, PageState, PageStrip, StripSearch, TableName, Tooltip, buttonClass, cx, type TableColumn,
} from '../ui'
import { BenchmarkMenu } from './BenchmarkMenu'
import { DeleteBenchmark } from './BenchmarkWindows'
import { RunBeads } from './RunParts'

const BenchmarkShareDialog = lazyWithReload(() => import('./BenchmarkShareDialog'))

const STATES = {
  waiting: { icon: Hand, ink: 'text-caution' },
  running: { icon: LoaderCircle, ink: 'text-accent' },
  done: { icon: CircleCheck, ink: 'text-ink-faint' },
  failed: { icon: CircleX, ink: 'text-critical' },
  cancelled: { icon: Ban, ink: 'text-ink-faint' },
} as const

/** Logos that fit in their column; past them, how many more. */
const LOGOS = 4

/** A benchmark's state: its sign, its word in a tooltip. Waiting for the reader outranks running, as everywhere. */
export function BenchmarkSign({ state, waits, size = 16 }: { state: BenchmarkState; waits: boolean; size?: number }) {
  const t = useTranslate()
  const { icon: Icon, ink } = STATES[waits ? 'waiting' : state]
  const label = t(waits ? 'benchmark.waiting.label' : BENCHMARK_STATE_LABELS[state])
  return <Tooltip label={label}><span role="img" aria-label={label} data-above="" className={cx('shrink-0', ink)}><Icon size={size} aria-hidden="true" className={state === 'running' && !waits ? 'motion-safe:animate-spin' : undefined} /></span></Tooltip>
}

/** The benchmarks of the account: those under way first, each with what it asked and who leads it. */
export function BenchmarksDesk() {
  const t = useTranslate()
  const query = useBenchmarks()
  const unreadable = useUnreadableNotice('benchmarks')
  const waiting = useWaitingRuns(query.data)
  const actions = useBenchmarkActions()
  const [{ filter }, setView] = useViewMemory('benchmarks', { filterOpen: false as boolean, filter: '' })
  const [over, setOver] = useState<{ kind: 'share' | 'delete'; benchmark: BenchmarkDto } | null>(null)
  useNow(60_000)

  const all = query.data
  const wanted = filter.trim()
  const matching = (all ?? []).filter((benchmark) => benchmarkMatches(benchmark, wanted))
  const groups = [
    { key: 'live', title: t('benchmark.list.live'), rows: matching.filter((benchmark) => benchmarkState(benchmark) === 'running') },
    { key: 'over', title: t('benchmark.list.over'), rows: matching.filter((benchmark) => benchmarkState(benchmark) !== 'running') },
  ].filter((group) => group.rows.length > 0)
  const error = actions.cancel.error ?? actions.rerun.error
  const empty = all?.length === 0
  const primary = { icon: <Plus size={16} />, label: t('benchmark.new'), to: '/benchmarks/new' }
  const menu = (variant: 'context' | 'dropdown', benchmark: BenchmarkDto) => (
    <BenchmarkMenu variant={variant} benchmark={benchmark} actions={actions} onShare={() => setOver({ kind: 'share', benchmark })} onDelete={() => setOver({ kind: 'delete', benchmark })} />
  )
  const waits = (benchmark: BenchmarkDto) => waiting.filter((entry) => entry.benchmark.id === benchmark.id)

  const columns: TableColumn<BenchmarkDto>[] = [
    { id: 'state', label: t('benchmark.table.status'), silent: true, width: '1rem', cell: (benchmark) => <BenchmarkSign state={benchmarkState(benchmark)} waits={waits(benchmark).length > 0} /> },
    { id: 'name', label: t('benchmark.form.name'), width: 'minmax(0, 1fr)', cell: (benchmark) => <TableName name={benchmark.name} detail={benchmark.prompt.replace(/\s+/g, ' ').trim().slice(0, 200)} /> },
    { id: 'variants', label: t('benchmark.form.variants'), width: '6.5rem', from: 660, cell: (benchmark) => <Entrants benchmark={benchmark} /> },
    { id: 'result', label: t('benchmark.list.result'), width: 'minmax(7.5rem, 0.61fr)', cell: (benchmark) => <Result benchmark={benchmark} waiting={waits(benchmark)} /> },
    { id: 'date', label: t('benchmark.list.date'), silent: true, width: '6.75rem', align: 'end', figures: true, from: 560, cell: (benchmark) => (
      <Tooltip label={formatDateTime(benchmark.createdAt)}>
        <time data-above="" dateTime={new Date(benchmark.createdAt).toISOString()} className="inline-flex items-center gap-1.5 whitespace-nowrap text-ink-faint">
          {/* Reruns keep their original's name: the sign tells them apart. */}
          {benchmark.seriesId ? <Repeat size={12} aria-label={t('benchmark.rerunBadge')} /> : null}
          {benchmarkState(benchmark) === 'running' ? relativeDate(benchmark.createdAt) : formatListDate(benchmark.createdAt)}
        </time>
      </Tooltip>
    ) },
    { id: 'keys', label: t('toolbar.more'), silent: true, keys: 1, align: 'end', cell: (benchmark) => (
      <Menu trigger={<IconButton size="sm" label={t('toolbar.more')}><Ellipsis size={16} /></IconButton>}>{menu('dropdown', benchmark)}</Menu>
    ) },
  ]

  return (
    <Page>
      <PageBar mark={<FlaskConical size={20} />} title={t('benchmark.title')} count={all?.length || undefined} hint={t('benchmark.emptyHint')} primary={empty ? null : primary} />
      {unreadable && !empty ? <PageNotice>{unreadable}</PageNotice> : null}
      {error ? <PageNotice tone="critical">{error.message}</PageNotice> : null}
      {empty ? null : <PageStrip><StripSearch label={t('benchmark.search')} value={filter} onChange={(value) => setView({ filter: value })} /></PageStrip>}
      <PageBody memory="benchmarks">
        <PageState query={query} rows={6} tall table="headless" failed={t('benchmark.loadError')} icon={<FlaskConical size={22} />}
          empty={matching.length === 0 && { title: unreadable ?? t('benchmark.empty'), text: t('benchmark.emptyHint'), action: <NewBenchmark /> }}
          filter={wanted && !empty ? { text: wanted, onClear: () => setView({ filter: '' }) } : null}>
          <ListCards data-benchmarks-list="">
            {groups.map((group) => (
              <ListCard key={group.key} title={group.title} count={group.rows.length} content="bare">
                <DataTable tall head={false} label={group.title} name="name" columns={columns} rows={group.rows} rowKey={(benchmark) => benchmark.id}
                  line={(benchmark) => ({ to: benchmarkPath(benchmark.id), menu: menu('context', benchmark), data: { 'data-benchmark-line': benchmark.id } })} />
              </ListCard>
            ))}
          </ListCards>
        </PageState>
      </PageBody>
      {over?.kind === 'share' ? <Suspense fallback={null}><BenchmarkShareDialog benchmark={over.benchmark} onClose={() => setOver(null)} /></Suspense> : null}
      <DeleteBenchmark benchmark={over?.kind === 'delete' ? over.benchmark : null} onClose={() => setOver(null)} />
    </Page>
  )
}

function Entrants({ benchmark }: { benchmark: BenchmarkDto }) {
  const shown = benchmark.variants.length > LOGOS + 1 ? benchmark.variants.slice(0, LOGOS) : benchmark.variants
  return (
    <Tooltip label={benchmark.variants.map((variant) => variant.label).join(', ')}>
      <span data-above="" className="inline-flex items-center gap-1.5 text-xs text-ink-faint tabular-nums">
        {shown.map((variant) => <AgentIcon key={variant.id} agent={variantAgent(variant)} size={16} />)}
        {benchmark.variants.length > shown.length ? `+${benchmark.variants.length - shown.length}` : null}
      </span>
    </Tooltip>
  )
}

/** How far it is, or how it ended: who leads, and what went wrong. */
function Result({ benchmark, waiting }: { benchmark: BenchmarkDto; waiting: WaitingRun[] }) {
  const t = useTranslate()
  const state = benchmarkState(benchmark)
  const { done, total } = benchmarkProgress(benchmark)
  if (state === 'running') {
    const first = waiting[0]
    return (
      <span className="flex min-w-0 flex-1 flex-col gap-1.5">
        <RunBeads done={done} total={total} />
        {first ? (
          <Link data-above="" to={conversationPath({ id: first.run.conversationId, projectId: null })} className="inline-flex items-center gap-1 self-start rounded-xs text-xs text-caution hover:underline">
            <span className="truncate">{t('benchmark.waiting.label')}</span><ArrowUpRight size={12} aria-hidden="true" />
          </Link>
        ) : <span className="truncate text-xs text-ink-faint tabular-nums">{progressText(t, done, total)}</span>}
      </span>
    )
  }
  const ran = benchmark.runs.filter((run) => run.status !== 'cancelled').length
  if (state === 'cancelled') return <span className="truncate text-ink-faint tabular-nums">{t(ran > 1 ? 'benchmark.stopped.many' : 'benchmark.stopped', { done: ran, total })}</span>
  const failed = benchmark.runs.filter((run) => run.status === 'failed' || run.status === 'timed_out').length
  const leader = benchmark.variants.find((variant) => variant.id === benchmarkLeader(benchmark))
  return (
    <span className="bench-result">
      {leader ? <span className="flex min-w-0 items-center gap-1.5 text-ink"><Trophy size={14} aria-label={t('benchmark.list.leader')} className="shrink-0 text-accent" /><span className="truncate">{leader.label}</span></span> : null}
      <span data-under={leader ? '' : undefined} className={cx('truncate text-xs tabular-nums', failed ? 'text-critical' : 'text-ink-faint')}>
        {failed ? t(failed > 1 ? 'benchmark.runsFailed.many' : 'benchmark.runsFailed', { count: failed }) : t(total > 1 ? 'benchmark.form.runsCount' : 'benchmark.form.runsCount.one', { count: total })}
      </span>
    </span>
  )
}

function NewBenchmark() {
  const t = useTranslate()
  return <Link to="/benchmarks/new" className={buttonClass({ size: 'sm' })}><Plus size={16} />{t('benchmark.new')}</Link>
}
