import { useState } from 'react'
import { benchmarkPreviewUrl, type BenchmarkDeliverable, type BenchmarkDeliverableKind, type BenchmarkDto, type BenchmarkRunDto, type BenchmarkVariantDto } from '@sillage/protocol'
import { useOutputsLayout, type OutputsLayout } from './benchmarks'
import type { MessageKey } from './i18n'

/** What people compare first: what renders, then what plays, then what reads. */
const KIND_ORDER: Record<BenchmarkDeliverableKind, number> = { page: 0, image: 1, video: 2, audio: 3, pdf: 4, text: 5, other: 6 }

export const OUTPUT_KIND_LABELS: Record<BenchmarkDeliverableKind, MessageKey> = {
  page: 'benchmark.outputs.page', image: 'benchmark.outputs.image', video: 'benchmark.outputs.video',
  audio: 'benchmark.outputs.audio', pdf: 'benchmark.outputs.pdf', text: 'benchmark.outputs.text', other: 'benchmark.outputs.other',
}

/** Pick of a card that is not a file. A run folder cannot hold a path starting with a colon-less sentinel like this one. */
export const RESPONSE = '\u0000response'

/** Widths pages are rendered at when not left to the card. */
export const VIEWPORT_WIDTHS: Record<Exclude<OutputsLayout['viewport'], 'fit'>, number> = { desktop: 1280, tablet: 768, phone: 390 }

/** Files every project carries: never what a reader wants a card to open on. */
const MANIFEST = /(?:^|\/)(?:package(?:-lock)?\.json|tsconfig[^/]*\.json|[^/]*\.lock|[^/]*\.config\.[cm]?[jt]s|README[^/]*|LICENSE[^/]*)$/i

/** Displayable files of a run, the one to open first leading. */
export function sortedFiles(run: Pick<BenchmarkRunDto, 'files'> | null | undefined): BenchmarkDeliverable[] {
  return [...(run?.files ?? [])].sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind]
    || a.path.split('/').length - b.path.split('/').length
    || Number(/(?:^|\/)index\.html?$/i.test(b.path)) - Number(/(?:^|\/)index\.html?$/i.test(a.path))
    || a.path.localeCompare(b.path))
}

/** What a card opens on: the file one picked while it is still there, the run's main production, else its answer. */
export function shownOutput(files: readonly BenchmarkDeliverable[], own: string | undefined, responses: boolean): string {
  if (own === RESPONSE || (own && files.some((file) => file.path === own))) return own
  const first = files.find((file) => file.kind !== 'other' && !MANIFEST.test(file.path))
  return responses || !first ? RESPONSE : first.path
}

/**
 * Cards on a line when the width decides: as many as fit at `least` px, then evened out so four make
 * two lines of two rather than three and an orphan.
 */
export function evenColumns(cards: number, width: number, least: number, gap: number): number {
  if (cards === 0) return 1
  const fitting = Math.max(1, Math.min(cards, Math.floor((width + gap) / (least + gap)) || 1))
  return Math.ceil(cards / Math.ceil(cards / fitting))
}

/** What a card has to show: one run of a variant, and which of its files. */
export interface RunOutput {
  variant: BenchmarkVariantDto
  /** Every run of the variant, in order. */
  runs: BenchmarkRunDto[]
  run: BenchmarkRunDto | null
  files: BenchmarkDeliverable[]
  /** Null for the final answer. */
  file: BenchmarkDeliverable | null
  url: string | null
}

/**
 * Which run and which file of each variant is looked at. Kept by the page, not by its tabs: what was
 * opened under Compare is still there under Outputs.
 */
export function useRunOutputs(benchmark: BenchmarkDto) {
  const [layout, setLayout] = useOutputsLayout()
  const [shown, setShown] = useState<Record<string, number>>({})
  const [picks, setPicks] = useState<Record<string, string>>({})
  const of = (variantId: string): RunOutput | null => {
    const variant = benchmark.variants.find((entry) => entry.id === variantId)
    if (!variant) return null
    const runs = benchmark.runs.filter((run) => run.variantId === variantId).sort((a, b) => a.repetition - b.repetition)
    const run = runs.find((entry) => entry.repetition === shown[variantId]) ?? runs[0] ?? null
    const files = sortedFiles(run)
    const pick = shownOutput(files, picks[variantId], layout.show === 'responses')
    const file = files.find((entry) => entry.path === pick) ?? null
    return { variant, runs, run, files, file, url: file && run?.previewToken ? benchmarkPreviewUrl(run.previewToken, file.path) : null }
  }
  return {
    layout, setLayout, of,
    showRun: (variantId: string, repetition: number) => setShown((current) => ({ ...current, [variantId]: repetition })),
    showRunOfAll: (repetition: number) => setShown(Object.fromEntries(benchmark.variants.map((variant) => [variant.id, repetition]))),
    pick: (variantId: string, path: string) => setPicks((current) => ({ ...current, [variantId]: path })),
    /** A choice made for every card replaces what each had: the strip must be believed. */
    showAll: (show: OutputsLayout['show']) => { setPicks({}); setLayout({ show }) },
  }
}

export type RunOutputs = ReturnType<typeof useRunOutputs>
