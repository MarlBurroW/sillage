import { benchmarkPath } from '@sillage/protocol'
import { FlaskConical, Plus, RotateCcw, Search } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { BENCHMARK_STATE_DOTS, BENCHMARK_STATE_LABELS, benchmarkMatches, benchmarkProgress, benchmarkState, useBenchmarks, useWaitingRuns } from '../../lib/benchmarks'
import { formatDateTime, formatListDate } from '../../lib/dates'
import { useTranslate } from '../../lib/i18n'
import { useUnreadableNotice } from '../../lib/unreadable'
import { useViewMemory } from '../../lib/view-memory'
import { PageLoadError, PageLoading } from '../PageLoading'
import { Button, cx, EmptyState, ScreenButton } from '../ui'
import { Pressable } from '../ui/Pressable'
import { ListNote } from './ListNote'
import { PhoneScreen } from './PhoneScreen'
import { SearchField } from './SearchField'

/** From this many, one looks for a benchmark by name rather than by eye. */
const SEARCH_FROM = 8

/** The benchmarks space on a phone: its list, which larger screens have in their column. */
export function BenchmarksScreen() {
  const t = useTranslate()
  const navigate = useNavigate()
  const { data: benchmarks, isPending, refetch } = useBenchmarks()
  const unreadable = useUnreadableNotice('benchmarks')
  const waiting = new Set(useWaitingRuns(benchmarks).map((entry) => entry.benchmark.id))
  const [{ filter }, setView] = useViewMemory('benchmarks', { filterOpen: false as boolean, filter: '' })
  if (isPending) return <PageLoading />
  if (!benchmarks) return <PageLoadError retry={() => refetch()} />
  const matching = benchmarks.filter((benchmark) => benchmarkMatches(benchmark, filter))
  const create = () => navigate('/benchmarks/new')
  return (
    <PhoneScreen title={t('benchmark.title')} memory="benchmarks" onRefresh={refetch} data-benchmarks-list=""
      actions={benchmarks.length ? <ScreenButton label={t('benchmark.new')} onClick={create}><Plus /></ScreenButton> : null}>
      {benchmarks.length === 0 ? (
        <EmptyState alone icon={<FlaskConical size={22} />} title={unreadable ?? t('benchmark.empty')} description={t('benchmark.emptyHint')}
          action={<Button icon={<Plus size={16} />} onClick={create}>{t('benchmark.new')}</Button>} />
      ) : <>
        {benchmarks.length >= SEARCH_FROM || filter ? (
          <div className="px-4 pb-2"><SearchField label={t('benchmark.search')} value={filter} onChange={(value) => setView({ filter: value })} /></div>
        ) : null}
        {matching.length === 0 ? <EmptyState icon={<Search size={22} />} title={t('benchmark.noResults')} /> : null}
        <ul>
          {matching.map((benchmark) => {
            const state = benchmarkState(benchmark)
            const progress = benchmarkProgress(benchmark)
            // Waiting for the person outranks running, as everywhere in the navigation.
            const asks = waiting.has(benchmark.id)
            return (
              <li key={benchmark.id}>
                <Pressable to={benchmarkPath(benchmark.id)} className="list-line">
                  <span aria-hidden className="grid size-6 shrink-0 place-items-center"><span className={cx('size-2 rounded-full', asks ? 'bg-caution' : BENCHMARK_STATE_DOTS[state])} /></span>
                  <span className="list-line-text">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className="list-line-title">{benchmark.name}</span>
                      {/* Reruns keep their original's name: the icon tells them apart. */}
                      {benchmark.seriesId ? <RotateCcw size={13} className="shrink-0 text-ink-faint" aria-label={t('benchmark.rerunBadge')} /> : null}
                    </span>
                    <span className="list-line-detail">
                      <span className={cx('shrink-0', asks && 'text-caution')}>{t(asks ? 'benchmark.waiting.label' : BENCHMARK_STATE_LABELS[state])}</span>
                      <span className="truncate">· {t('benchmark.summary', { variants: benchmark.variants.length, done: progress.done, total: progress.total })}</span>
                    </span>
                  </span>
                  <time className="list-line-end" dateTime={new Date(benchmark.createdAt).toISOString()} title={formatDateTime(benchmark.createdAt)}>{formatListDate(benchmark.createdAt)}</time>
                </Pressable>
              </li>
            )
          })}
        </ul>
        {unreadable ? <ListNote>{unreadable}</ListNote> : null}
      </>}
    </PhoneScreen>
  )
}
