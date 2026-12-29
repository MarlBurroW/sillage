import { useState } from 'react'
import { MAX_BENCHMARK_NAME_CHARS, type BenchmarkDto, type BenchmarkShareDto, type BenchmarkShareOptions } from '@sillage/protocol'
import { benchmarkArchiveUrl, readShareOptions, useBenchmarkShare, usePublishBenchmarkShare, writeShareOptions } from './benchmarks'
import { locale } from './i18n'
import { useCapability } from './instance'

export type ShareExpiry = '7' | '30' | 'never'

/**
 * The page made from a benchmark for people who do not have Sillage: what goes in it, what each run
 * can show there, and the ways out (a public link where the instance has a public address, an archive
 * everywhere).
 */
export function useBenchmarkSharePage(benchmark: BenchmarkDto) {
  const publicSharing = useCapability('publicConversationSharing')
  const state = useBenchmarkShare(benchmark.id, true)
  const publish = usePublishBenchmarkShare(benchmark.id)
  const [expiry, setExpiry] = useState<ShareExpiry>('30')
  const [published, setPublished] = useState<BenchmarkShareDto | null>(null)
  // The last options prepared for this benchmark on this device: the page header's Present
  // button opens the slides with them too.
  const [options, setOptions] = useState<BenchmarkShareOptions>(() => readShareOptions(benchmark, locale()))
  const set = (change: Partial<BenchmarkShareOptions>) => {
    setOptions((current) => {
      const next = { ...current, ...change }
      writeShareOptions(benchmark.id, next)
      return next
    })
    setPublished(null)
  }
  const cleaned = { ...options, title: options.title.trim() }
  // Null features every saved comparison, those saved later included: kept while nothing is unticked.
  const toggleFeatured = (comparisonId: string, on: boolean) => {
    const all = benchmark.comparisons.map((comparison) => comparison.id)
    const current = (options.comparisons ?? all).filter((id) => all.includes(id))
    const next = on ? [...new Set([...current, comparisonId])] : current.filter((id) => id !== comparisonId)
    set({ comparisons: all.every((id) => next.includes(id)) ? null : next })
  }
  const runs = state.data?.runs ?? []
  const shown = runs.filter((run) => run.mode !== 'none').length
  // The server takes titles up to the benchmark name's length: past it, every way out would fail.
  const titleTooLong = cleaned.title.length > MAX_BENCHMARK_NAME_CHARS
  const titled = cleaned.title.length > 0 && !titleTooLong
  const ready = titled && !!state.data

  return {
    publicSharing, state, publish, published, options, set, cleaned, expiry, setExpiry, toggleFeatured,
    featured: (comparisonId: string) => options.comparisons === null || options.comparisons.includes(comparisonId),
    runs, shown,
    live: runs.filter((run) => run.mode === 'page').length,
    rated: benchmark.runs.some((run) => run.rating !== null),
    commented: benchmark.runs.some((run) => run.ratingNote),
    titleTooLong, titled, ready,
    canPublish: publicSharing && !!state.data?.canPublish,
    links: state.data?.shares ?? [],
    archive: ready ? benchmarkArchiveUrl(benchmark.id, cleaned) : undefined,
    publishLink: (onDone?: (share: BenchmarkShareDto) => void) => publish.mutate(
      { ...cleaned, expiresAt: expiry === 'never' ? null : Date.now() + Number(expiry) * 86_400_000 },
      { onSuccess: (share) => { setPublished(share); onDone?.(share) } },
    ),
  }
}

export type BenchmarkSharePage = ReturnType<typeof useBenchmarkSharePage>

/** The runs in the order of the variants, each with its verdict: whether readers will see its page. */
export function shareRuns(benchmark: BenchmarkDto, verdicts: BenchmarkSharePage['runs']) {
  return benchmark.variants.flatMap((variant) => benchmark.runs
    .filter((run) => run.variantId === variant.id)
    .sort((a, b) => a.repetition - b.repetition)
    .map((run) => ({ run, variant, verdict: verdicts.find((entry) => entry.runId === run.id) })))
}
