import { benchmarkPath } from '@sillage/protocol'
import { Plus, RotateCcw, Search, X } from 'lucide-react'
import { useRef } from 'react'
import { NavLink } from 'react-router-dom'
import { BENCHMARK_STATE_DOTS, BENCHMARK_STATE_LABELS, benchmarkMatches, benchmarkProgress, benchmarkState, useBenchmarks, useWaitingRuns } from '../../lib/benchmarks'
import { useTranslate } from '../../lib/i18n'
import { fieldAttributes } from '../../lib/field-kind'
import { useUnreadableNotice } from '../../lib/unreadable'
import { useViewMemory } from '../../lib/view-memory'
import { Tooltip } from '../ui/Tooltip'
import { IconButton, cx } from '../ui'
import { ColumnHead, ColumnHeading, useColumnScroll } from './chrome'

/**
 * Benchmarks belong to nobody's project. Their runs do not appear here, nor among discussions:
 * the benchmark page carries their measurements and links.
 */
export function BenchmarksColumn() {
  const t = useTranslate()
  const { data: benchmarks } = useBenchmarks()
  const unreadable = useUnreadableNotice('benchmarks')
  const list = benchmarks ?? []
  const waiting = new Set(useWaitingRuns(benchmarks).map((entry) => entry.benchmark.id))
  const [{ filterOpen, filter }, setView] = useViewMemory('benchmarks', { filterOpen: false as boolean, filter: '' })
  const rows = useColumnScroll('benchmarks')
  const filterInput = useRef<HTMLInputElement>(null)
  const query = filter.trim()
  const matching = list.filter((benchmark) => benchmarkMatches(benchmark, query))

  return (
    <>
      <ColumnHead title={t('benchmark.title')} actions={
        <Tooltip label={t('benchmark.new')} side="bottom">
          <NavLink to="/benchmarks/new" aria-label={t('benchmark.new')} className="sidebar-add-session"><Plus size={16} /></NavLink>
        </Tooltip>
      } />
      <ColumnHeading label={t('benchmark.title')} count={list.length}>
        <IconButton label={t('benchmark.filter')} size="sm" aria-expanded={filterOpen} onClick={() => { setView({ filterOpen: !filterOpen, filter: '' }); if (!filterOpen) requestAnimationFrame(() => filterInput.current?.focus()) }}><Search size={14} /></IconButton>
      </ColumnHeading>
      {filterOpen && <div className="sidebar-session-filter"><Search size={14} /><input {...fieldAttributes('search')} ref={filterInput} type="search" value={filter} onChange={(event) => setView({ filter: event.target.value })} onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); setView({ filterOpen: false, filter: '' }) } }} aria-label={t('benchmark.search')} placeholder={t('benchmark.search')} /><IconButton label={t('shell.sessions.clear')} size="sm" onClick={() => { setView({ filter: '' }); filterInput.current?.focus() }}><X size={13} /></IconButton></div>}
      <div ref={rows} className="nav-column-scroll" data-sidebar-benchmarks>
        <ul className="flex flex-col gap-px">
          {matching.map((benchmark) => {
            const state = benchmarkState(benchmark)
            const progress = benchmarkProgress(benchmark)
            // Waiting on the user outranks running, as everywhere in the navigation.
            const stateLabel = waiting.has(benchmark.id) ? t('benchmark.waiting.label') : t(BENCHMARK_STATE_LABELS[state])
            return (
              <li key={benchmark.id}>
                <NavLink
                  to={benchmarkPath(benchmark.id)}
                  title={`${benchmark.name}${benchmark.seriesId ? ` · ${t('benchmark.rerunBadge')}` : ''} · ${stateLabel}`}
                  className={({ isActive }) => cx('sidebar-session nav-benchmark', isActive && 'sidebar-current')}
                >
                  <span aria-hidden className={cx('size-1.5 shrink-0 rounded-full', waiting.has(benchmark.id) ? 'bg-caution animate-pulse' : BENCHMARK_STATE_DOTS[state])} />
                  <span className="sr-only">{stateLabel}</span>
                  <span className="sidebar-session-title flex-1">{benchmark.name}</span>
                  {/* Reruns keep their original's name: the icon tells them apart. */}
                  {benchmark.seriesId ? <RotateCcw size={11} className="shrink-0 text-ink-faint" aria-label={t('benchmark.rerunBadge')} /> : null}
                  <span className="shrink-0 text-[0.6875rem] tabular-nums text-ink-faint">{progress.done}/{progress.total}</span>
                </NavLink>
              </li>
            )
          })}
          {!list.length && !unreadable ? <li className="px-3 py-3 text-xs text-ink-faint">{t('benchmark.empty')}</li> : null}
          {query && list.length > 0 && !matching.length ? <li role="status" className="px-3 py-3 text-xs text-ink-faint">{t('benchmark.noResults')}</li> : null}
          {unreadable ? <li role="status" className="px-3 py-3 text-xs text-ink-faint">{unreadable}</li> : null}
        </ul>
      </div>
    </>
  )
}
