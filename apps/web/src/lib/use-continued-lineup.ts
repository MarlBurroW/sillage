import { useQueryClient } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import {
  MAX_BENCHMARK_TOTAL_VARIANTS,
  MAX_BENCHMARK_VARIANTS,
  defaultConfigFor,
  median,
  variantMeasure,
  type AgentConfig,
  type AgentKind,
  type BenchmarkDto,
  type BenchmarkRunDto,
} from '@sillage/protocol'
import { startRefusal, useAgentAvailability } from './agents'
import { ApiRequestError } from './api'
import { comparisonsFromBenchmark, newRowKey, presetBody, type LineupRow, type MeasuredRows } from './benchmark-lineup'
import { useUpdateBenchmarkLineup } from './benchmarks'
import { useTranslate } from './i18n'
import { queryKeys } from './query-keys'
import type { LineupSource, LockedRow } from './use-lineup'
import { useUserSettings } from './user-settings'

const ACTIVE = new Set<BenchmarkRunDto['status']>(['running', 'checking'])

/** A run that left something behind: a session, measurements or a verdict, as the server counts it. */
function started(run: BenchmarkRunDto): boolean {
  return run.conversationId !== null || (run.status !== 'pending' && run.status !== 'cancelled')
}

/**
 * The lineup's rows as the dialog opens on it. What the runs announced (public name, price) goes
 * with each row, so a copy of a variant the CLI no longer lists keeps a name and a price.
 */
function rowsOf(benchmark: BenchmarkDto): LineupRow[] {
  return benchmark.variants.map((variant) => ({
    key: variant.id,
    agent: variant.config.agent,
    config: variant.config,
    label: variant.labelIsCustom ? variant.label : null,
    variantId: variant.id,
    known: { modelId: variant.model, publicName: variant.publicName ?? null, price: variant.listPrice },
  }))
}

/** What a save would send for an untouched lineup, to tell edits from the opening state. */
function entriesOf(rows: LineupRow[]): string {
  return JSON.stringify(rows.map((row) => ({ id: row.variantId, label: row.label?.trim() || null })))
}

/** A blind review stored on this device and not revealed yet: changing the lineup may re-letter it. */
function blindReviewOpen(benchmarkId: string): boolean {
  try {
    const raw = localStorage.getItem(`sillage.benchmark.blind.${benchmarkId}`)
    return raw !== null && (JSON.parse(raw) as { revealed?: boolean }).revealed === false
  } catch {
    return false
  }
}

/**
 * Continuing a benchmark: its lineup in order, new variants for models released since, names and
 * removals. Prompt, starting files and check script stay as they are so new variants are measured
 * on the same task; variants that ran keep their settings, so their runs stay comparable. One save
 * sends the whole ordered lineup.
 */
export function useContinuedLineup(benchmark: BenchmarkDto, { seeded, onSaved }: {
  /** Opens with a new variant ready to edit, a copy of the last one. */
  seeded: boolean
  onSaved: () => void
}) {
  const t = useTranslate()
  const { data: availability } = useAgentAvailability()
  const { data: userSettings } = useUserSettings()
  const save = useUpdateBenchmarkLineup()
  const queryClient = useQueryClient()
  const defaults = (agent: AgentKind): AgentConfig | undefined => userSettings?.agentDefaults[agent] ?? undefined
  const firstAgent = (): AgentKind => availability?.agents.find((entry) => entry.installed)?.agent ?? benchmark.variants[0]?.config.agent ?? 'claude'

  const existing = useMemo(() => rowsOf(benchmark), [benchmark])
  const [rows, setRows] = useState<LineupRow[]>(() => {
    if (!seeded) return existing
    const last = existing[existing.length - 1]
    const config = last?.config ?? defaultConfigFor(firstAgent())
    return [...existing, { key: newRowKey(), agent: config.agent, config, label: null, known: last?.known }]
  })
  /** The variant whose settings are open. */
  const [openKey, setOpenKey] = useState<string | null>(() => (seeded ? rows[rows.length - 1]?.key ?? null : null))
  const [removed, setRemoved] = useState<Set<string>>(() => new Set())
  const [undo, setUndo] = useState<{ message: string; rows: LineupRow[] } | null>(null)
  const [confirming, setConfirming] = useState(false)
  // The lineup as it was when the window opened: removal is inferred from omission, so the server
  // checks the save against these ids instead of deleting a variant added elsewhere meanwhile.
  const [base, setBase] = useState(() => benchmark.variants.map((variant) => variant.id))
  const [initialEntries, setInitialEntries] = useState(() => entriesOf(existing))
  const [stale, setStale] = useState(false)
  // The list as the server has it now, once refetched after a conflict: starting over from the
  // copy cached before it would rebuild the same stale lineup and fail again.
  const [fresh, setFresh] = useState<BenchmarkDto | null>(null)
  const blind = useMemo(() => blindReviewOpen(benchmark.id), [benchmark.id])

  const locked = useMemo(() => new Map(benchmark.variants.map((variant): [string, LockedRow] => {
    const runs = benchmark.runs.filter((run) => run.variantId === variant.id)
    return [variant.id, {
      runs,
      cliVersion: runs.map((run) => run.cliVersion).find((value) => value !== null) ?? null,
      technicalLabel: variant.technicalLabel,
      removal: runs.some((run) => ACTIVE.has(run.status)) ? 'running' : runs.some(started) ? 'confirm' : 'free',
      automaticTitle: variant.labelIsCustom ? null : variant.label,
      model: variant.model,
      listPrice: variant.listPrice,
    }]
  })), [benchmark])

  // What each variant measured, for arranging by results: worst first is the order a video wants.
  const measured = useMemo((): MeasuredRows => new Map(benchmark.variants.map((variant) => {
    const ratings = benchmark.runs.filter((run) => run.variantId === variant.id).map((run) => run.rating)
    return [variant.id, {
      durationMs: variantMeasure(benchmark, variant.id, 'durationMs').median,
      costUsd: variantMeasure(benchmark, variant.id, 'costUsd').median,
      rating: median(ratings),
    }]
  })), [benchmark])

  const kept = rows.filter((row) => !removed.has(row.key))
  const added = kept.filter((row) => !row.variantId)
  const removing = [...removed].filter((key) => locked.has(key))
  const needsConfirmation = removing.some((key) => locked.get(key)?.removal === 'confirm')
  const launches = added.length * benchmark.repetitions
  const entries = kept.map((row) => (row.variantId
    ? { id: row.variantId, label: row.label?.trim() || null }
    : { config: row.config!, label: row.label?.trim() || null }))
  const changed = JSON.stringify(entries) !== initialEntries

  const problem = (() => {
    if (kept.length === 0) return t('benchmark.lineup.dialog.empty')
    if (kept.length > MAX_BENCHMARK_TOTAL_VARIANTS) return t('benchmark.lineup.dialog.limitTotal', { max: MAX_BENCHMARK_TOTAL_VARIANTS })
    if (added.length > MAX_BENCHMARK_VARIANTS) return t('benchmark.lineup.dialog.limitNew', { max: MAX_BENCHMARK_VARIANTS })
    // Numbered as the list shows them, struck rows included.
    for (const [index, row] of rows.entries()) {
      if (row.variantId || removed.has(row.key)) continue
      const reason = startRefusal(availability, row.agent)
      if (reason) return t('benchmark.form.blocked.cli', { n: index + 1, reason })
    }
    return null
  })()

  const submit = (confirmRemoval: boolean) => {
    save.mutate(
      { id: benchmark.id, lineup: { variants: entries, confirmRemoval, base } },
      {
        onSuccess: () => { setConfirming(false); onSaved() },
        onError: (error) => {
          // The error shows in the footer, which the confirmation would cover.
          setConfirming(false)
          if (error instanceof ApiRequestError && error.code === 'benchmark_lineup_changed') {
            setStale(true)
            setFresh(null)
            void queryClient.refetchQueries({ queryKey: queryKeys.benchmarks.root() }).then(() => {
              const current = queryClient.getQueryData<BenchmarkDto[]>(queryKeys.benchmarks.root())?.find((entry) => entry.id === benchmark.id)
              if (current) setFresh(current)
            })
          }
        },
      },
    )
  }

  /** Starts over from the lineup as the refetch found it, dropping this window's edits. */
  const reload = () => {
    if (!fresh) return
    const current = rowsOf(fresh)
    setRows(current)
    setRemoved(new Set())
    setOpenKey(null)
    setUndo(null)
    setBase(fresh.variants.map((variant) => variant.id))
    setInitialEntries(entriesOf(current))
    setStale(false)
    setFresh(null)
    save.reset()
  }

  const change = (next: LineupRow[], message?: string) => {
    setUndo(message ? { message, rows } : null)
    setRows(next)
  }

  const full = kept.length >= MAX_BENCHMARK_TOTAL_VARIANTS
  const source: LineupSource = {
    rows,
    onRowsChange: change,
    canAdd: !full && added.length < MAX_BENCHMARK_VARIANTS,
    remaining: Math.min(MAX_BENCHMARK_TOTAL_VARIANTS - kept.length, MAX_BENCHMARK_VARIANTS - added.length),
    defaults,
    firstAgent,
    availability,
    locked,
    removed,
    onRemoveLocked: (key) => { setRemoved(new Set([...removed, key])); if (openKey === key) setOpenKey(null) },
    onRestoreLocked: (key) => setRemoved(new Set([...removed].filter((entry) => entry !== key))),
    measured,
  }

  /** What the lineup would keep as a preset: what is struck stays out of it. */
  const preset = (name: string, include: { prompt: boolean; checkScript: boolean }) => presetBody({
    name,
    rows: kept,
    settings: { repetitions: benchmark.repetitions, concurrency: benchmark.concurrency, maxDurationMinutes: benchmark.maxDurationMinutes },
    comparisons: comparisonsFromBenchmark(benchmark, existing).filter((comparison) => comparison.keys.every((key) => !removed.has(key))),
    prompt: include.prompt ? benchmark.prompt : null,
    checkScript: include.checkScript ? benchmark.checkScript : null,
    checkTimeoutSeconds: benchmark.checkTimeoutSeconds,
  })

  return {
    source, rows, openKey, setOpenKey, preset, reload, blind, stale, save, submit, confirming, setConfirming, needsConfirmation,
    /** Refetched after somebody else changed the lineup: it can be started over from. */
    reloadable: fresh !== null,
    undo: undo ? { message: undo.message, onUndo: () => { setRows(undo.rows); setUndo(null) } } : null,
    changed, problem, kept, added, removing, launches,
    /** Same variants, in another order. */
    moved: JSON.stringify(kept.flatMap((row) => row.variantId ?? [])) !== JSON.stringify(base.filter((id) => !removed.has(id))),
    limit: full ? t('benchmark.lineup.dialog.limitTotal', { max: MAX_BENCHMARK_TOTAL_VARIANTS }) : t('benchmark.lineup.dialog.limitNew', { max: MAX_BENCHMARK_VARIANTS }),
  }
}

export type ContinuedLineup = ReturnType<typeof useContinuedLineup>
