import {
  AppWindow, ChevronDown, ChevronLeft, ChevronRight, CornerDownLeft, Download, ExternalLink, LoaderCircle, Maximize2, Monitor, MoveHorizontal, RefreshCw, Smartphone, Tablet, X,
} from 'lucide-react'
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { canFollowUp, conversationPath } from '@sillage/protocol'
import type { OpenBenchmark } from '../../lib/benchmark-page'
import { OUTPUT_KIND_LABELS, RESPONSE, evenColumns, type RunOutput, type RunOutputs } from '../../lib/benchmark-outputs'
import { formatMetric, isOpenRun, type OutputsLayout } from '../../lib/benchmarks'
import { formatBytes } from '../../lib/format'
import { locale, useTranslate } from '../../lib/i18n'
import { rootScale } from '../../lib/root-scale'
import { Markdown } from '../chat/Markdown'
import { IconButton, IconLink, Menu, MenuCheckboxItem, MenuChoices, MenuItem, MenuLabel, MenuSeparator, Segmented, StateTile, StripButton, buttonClass, cx } from '../ui'
import * as Sheet from '../ui/Sheet'
import { FollowUpTag } from './FollowUps'
import { FileView, Nothing } from './OutputFile'
import { CommentKey, RunPicker, RunWord, Stars, VariantLetter, VariantMark, useRunStanding } from './RunParts'

/** The narrowest card the width may choose, and what stands between two: a page read at half its size, not a stamp. */
const CARD = 560
const GAP = 16
/** Under it, a card keeps the name of its file and full screen: its other keys go in the menu of the file. */
const ROOMY = 420

/** Never four on a line under 960 px of page, nor three under 720: the heads would hold nothing but keys. */
const fitting = (asked: number, width: number) => Math.min(asked, width < 720 ? 2 : width < 960 ? 3 : 4)

/** What a card shows, whatever it is: a page, a picture, a file, the final answer, or that there is nothing yet. */
export function Output({ output, viewport, reloads = 0 }: { output: RunOutput; viewport: OutputsLayout['viewport']; reloads?: number }) {
  const t = useTranslate()
  const { run, file, url } = output
  if (file && url) return <FileView key={`${url}-${reloads}`} file={file} url={url} viewport={viewport} />
  if (run?.response) return <div className="bench-answer" tabIndex={0} role="region" aria-label={t('benchmark.outputs.response')}><Markdown text={run.response} /></div>
  return <Nothing>{t(run && isOpenRun(run) ? 'benchmark.outputs.waiting' : 'benchmark.outputs.noResponse')}</Nothing>
}

/** The width pages are drawn at: a set of icons people know from browsers. */
export function ViewportPicker({ outputs }: { outputs: RunOutputs }) {
  const t = useTranslate()
  return (
    <Segmented low label={t('benchmark.outputs.viewport')} value={outputs.layout.viewport} onChange={(viewport) => outputs.setLayout({ viewport })} options={[
      { value: 'fit', label: t('benchmark.outputs.viewport.fit'), icon: <MoveHorizontal size={16} /> },
      { value: 'desktop', label: t('benchmark.outputs.viewport.desktop'), icon: <Monitor size={16} /> },
      { value: 'tablet', label: t('benchmark.outputs.viewport.tablet'), icon: <Tablet size={16} /> },
      { value: 'phone', label: t('benchmark.outputs.viewport.phone'), icon: <Smartphone size={16} /> },
    ]} />
  )
}

/** « Affichage »: what is set once for all the cards. */
export function OutputsDisplay({ outputs, ids, repetitions, icon }: { outputs: RunOutputs; ids: readonly string[]; repetitions: number; icon: ReactNode }) {
  const t = useTranslate()
  const { layout, setLayout } = outputs
  const shown = [...new Set(ids.flatMap((id) => outputs.of(id)?.run?.repetition ?? []))]
  const rows: { value: OutputsLayout['columns'] | 'focus'; label: string }[] = [
    { value: 0, label: t('benchmark.outputs.columns.autoShort') },
    ...([1, 2, 3, 4] as const).map((count) => ({ value: count, label: t('benchmark.outputs.columns.count', { count }) })),
    { value: 'focus', label: t('benchmark.outputs.mode.focus') },
  ]
  return (
    <Menu scrollable trigger={<StripButton icon={icon} label={t('benchmark.outputs.display')} opens data-output-display="" />}>
      <MenuLabel>{t('benchmark.outputs.columns')}</MenuLabel>
      {rows.map(({ value, label }) => (
        <MenuCheckboxItem key={value} checked={value === 'focus' ? layout.mode === 'focus' : layout.mode === 'grid' && layout.columns === value}
          onCheckedChange={() => setLayout(value === 'focus' ? { mode: 'focus' } : { mode: 'grid', columns: value })}>{label}</MenuCheckboxItem>
      ))}
      <MenuSeparator />
      <MenuLabel>{t('benchmark.outputs.height')}</MenuLabel>
      {(['compact', 'medium', 'tall'] as const).map((height) => (
        <MenuCheckboxItem key={height} checked={layout.height === height} onCheckedChange={() => setLayout({ height })}>{t(`benchmark.outputs.height.${height}`)}</MenuCheckboxItem>
      ))}
      {repetitions > 1 ? <>
        <MenuSeparator />
        <MenuLabel>{t('benchmark.outputs.repetition')}</MenuLabel>
        {Array.from({ length: repetitions }, (_, index) => index + 1).map((n) => (
          <MenuCheckboxItem key={n} checked={shown.length === 1 && shown[0] === n} onCheckedChange={() => outputs.showRunOfAll(n)}>{t('benchmark.table.repetition', { n })}</MenuCheckboxItem>
        ))}
      </> : null}
    </Menu>
  )
}

/** Arrows flip from one to the next, except where they already mean something. */
const flip = (event: KeyboardEvent, go: (by: number) => void) => {
  if ((event.target as HTMLElement).closest('input, textarea, video, audio, pre, [role="radiogroup"], [role="menu"], .bench-runs, .bench-answer')) return
  const by = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
  if (!by || event.altKey || event.metaKey || event.ctrlKey) return
  event.preventDefault()
  go(by)
}

const beside = (ids: readonly string[], from: string, by: number) => ids[(ids.indexOf(from) + by + ids.length) % ids.length] ?? from

/** What each variant produced, a card each: side by side, or one at a time. */
export function OutputsDesk({ page, outputs, ids, onShowAll, onFull }: { page: OpenBenchmark; outputs: RunOutputs; ids: string[]; onShowAll: () => void; onFull: (variantId: string) => void }) {
  const t = useTranslate()
  const { layout } = outputs
  const [focused, setFocused] = useState<string | null>(null)
  const grid = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const empty = ids.length === 0
  useEffect(() => {
    const node = grid.current
    if (!node) return
    const sizes = new ResizeObserver(() => setWidth(node.clientWidth / rootScale()))
    sizes.observe(node)
    return () => sizes.disconnect()
  }, [empty])
  if (empty) return <StateTile icon={<AppWindow size={22} />} title={t('benchmark.outputs.nothingShown')} text={t('benchmark.outputs.nothingShownText')} action={<button type="button" className={buttonClass({ variant: 'secondary', size: 'sm' })} onClick={onShowAll}>{t('benchmark.outputs.showAll')}</button>} />
  const one = layout.mode === 'focus'
  const current = focused && ids.includes(focused) ? focused : ids[0]!
  const go = (by: number) => setFocused(beside(ids, current, by))
  const columns = one ? 1 : layout.columns === 0 ? evenColumns(ids.length, width, CARD, GAP) : fitting(Math.min(layout.columns, ids.length), width)
  const narrow = width > 0 && (width - GAP * (columns - 1)) / columns < ROOMY
  const pager = ids.length < 2 ? null : (
    <span className="bench-pager">
      <IconButton size="sm" label={t('benchmark.outputs.previous')} onClick={() => go(-1)}><ChevronLeft size={16} /></IconButton>
      <IconButton size="sm" label={t('benchmark.outputs.next')} onClick={() => go(1)}><ChevronRight size={16} /></IconButton>
      <span>{t('benchmark.of', { value: ids.indexOf(current) + 1, total: ids.length })}</span>
    </span>
  )
  return (
    <div ref={grid} className="bench-outs" data-benchmark-deliverables="" data-output-mode={layout.mode} data-height={layout.height} data-one={one ? '' : undefined} style={{ '--c': columns } as CSSProperties}
      onKeyDown={one ? (event) => flip(event, go) : undefined}>
      {(one ? [current] : ids).map((id) => <OutputCard key={one ? 'one' : id} id={id} page={page} outputs={outputs} narrow={narrow} pager={one ? pager : null} onFull={() => onFull(id)} />)}
    </div>
  )
}

/** One variant's: which run, which file, what one thinks of it. */
function OutputCard({ id, page, outputs, narrow, pager, onFull }: { id: string; page: OpenBenchmark; outputs: RunOutputs; narrow: boolean; pager: ReactNode; onFull: () => void }) {
  const t = useTranslate()
  const [reloads, setReloads] = useState(0)
  const { blind, nameOf } = page
  const output = outputs.of(id)
  if (!output) return null
  const { variant, runs, run, file, url } = output
  const name = nameOf(id)
  const over = run !== null && !isOpenRun(run)
  const lang = locale()
  return (
    <section className="desk-card bench-out" aria-label={name} data-output-column={name} data-output-pick={file ? file.path : 'response'}>
      <header>
        {pager}
        <VariantMark variant={variant} letter={blind.active ? blind.letterOf(id) : null} />
        <b title={name}>{blind.active ? name : variant.label}</b>
        <VariantLetter page={page} id={id} />
        <RunPicker runs={runs} shown={run?.repetition ?? 1} onShow={(n) => outputs.showRun(id, n)} blind={blind.active} />
        {run && !blind.active ? <><RunWord run={run} /><FollowUpTag runs={[run]} /></> : null}
        {over ? <>
          <FileKey output={output} outputs={outputs} folded={narrow ? () => setReloads((count) => count + 1) : undefined} />
          {narrow ? null : <>
            {file?.kind === 'page' ? <IconButton size="sm" label={t('benchmark.outputs.reload')} onClick={() => setReloads((count) => count + 1)}><RefreshCw size={16} /></IconButton> : null}
            {url ? <IconLink size="sm" label={t('benchmark.outputs.download')} reloadDocument to={`${url}?download=1`}><Download size={16} /></IconLink> : null}
            {url && file?.kind !== 'other' ? <IconLink size="sm" label={t('benchmark.outputs.open')} reloadDocument to={url} target="_blank" rel="noreferrer"><ExternalLink size={16} /></IconLink> : null}
          </>}
        </> : run && !blind.active ? <span className="ml-auto"><AnswerKey output={output} /></span> : <span className="ml-auto" />}
        <IconButton size="sm" label={t('benchmark.outputs.expand')} onClick={onFull} data-output-expand={id}><Maximize2 size={16} /></IconButton>
      </header>
      <div className="bench-stage"><Output output={output} viewport={outputs.layout.viewport} reloads={reloads} /></div>
      {over ? <OutputFoot page={page} output={output} name={name} lang={lang} /> : null}
    </section>
  )
}

function OutputFoot({ page, output, name, lang }: { page: OpenBenchmark; output: RunOutput; name: string; lang: string }) {
  const t = useTranslate()
  const { benchmark, blind, open } = page
  const run = output.run!
  return (
    <footer>
      <Stars benchmarkId={benchmark.id} run={run} name={name} />
      <CommentKey benchmarkId={benchmark.id} run={run} name={name} />
      {!blind.active && canFollowUp(run) ? <IconButton size="sm" label={t('benchmark.followUp.action')} onClick={() => open({ kind: 'follow-up', runs: [run.id] })} data-follow-up-open={run.id}><CornerDownLeft size={16} /></IconButton> : null}
      {run.ratingNote ? <span className="bench-note">{run.ratingNote}</span> : null}
      {/* Speed and cost betray a model as surely as its name. */}
      {blind.active || !run.metrics ? null : <>
        <span data-figure="" className="ml-auto">{formatMetric('durationMs', run.metrics.durationMs ?? null, lang)}</span>
        {run.metrics.costUsd != null ? <span data-figure="">{formatMetric('costUsd', run.metrics.costUsd, lang)}</span> : null}
      </>}
    </footer>
  )
}

/** A run that asked something is answered in its conversation. */
function AnswerKey({ output }: { output: RunOutput }) {
  const t = useTranslate()
  const run = output.run!
  const standing = useRunStanding(run)
  if (standing !== 'waiting' || !run.conversationId) return null
  return <Link to={conversationPath({ id: run.conversationId, projectId: null })} className={buttonClass({ variant: 'secondary', size: 'low' })}>{t('benchmark.waiting.answer')}</Link>
}

/** Which of its files a card shows. In a narrow card, its other keys go in there. */
function FileKey({ output, outputs, folded }: { output: RunOutput; outputs: RunOutputs; folded?: () => void }) {
  const t = useTranslate()
  const { variant, files, file, url } = output
  const kinds = [...new Set(files.map((entry) => entry.kind))]
  const name = file ? file.path.split('/').pop()! : t('benchmark.outputs.response')
  const shown = file?.path ?? RESPONSE
  const pick = (value: string) => outputs.pick(variant.id, value)
  const open = (address: string) => { const link = document.createElement('a'); link.href = address; link.rel = 'noreferrer'; if (!address.includes('download=1')) link.target = '_blank'; link.click() }
  return (
    <Menu scrollable trigger={(
      <button type="button" className={cx(buttonClass({ variant: 'ghost', size: 'low' }), 'bench-file')} aria-label={`${t('benchmark.outputs.pick')}, ${file?.path ?? name}`} title={file?.path} data-output-file="">
        <span>{name}</span><ChevronDown size={14} aria-hidden="true" className="shrink-0 text-ink-faint" />
      </button>
    )}>
      <MenuChoices label={t('benchmark.outputs.pick')} value={shown} onChange={pick} options={[{ value: RESPONSE, label: t('benchmark.outputs.response') }]} />
      {kinds.map((kind) => (
        <Fragment key={kind}>
          <MenuLabel>{t(OUTPUT_KIND_LABELS[kind])}</MenuLabel>
          <MenuChoices label={t(OUTPUT_KIND_LABELS[kind])} value={shown} onChange={pick} options={files.filter((entry) => entry.kind === kind).map((entry) => ({
            value: entry.path,
            label: <span className="flex max-w-80 min-w-0 items-baseline gap-4"><span className="min-w-0 flex-1 truncate font-mono text-xs">{entry.path}</span><span className="shrink-0 text-xs text-ink-faint tabular-nums">{formatBytes(entry.sizeBytes)}</span></span>,
          }))} />
        </Fragment>
      ))}
      {file && url && folded ? <>
        <MenuSeparator />
        {file.kind === 'page' ? <MenuItem icon={<RefreshCw size={16} />} onSelect={folded}>{t('benchmark.outputs.reload')}</MenuItem> : null}
        <MenuItem icon={<Download size={16} />} onSelect={() => open(`${url}?download=1`)}>{t('benchmark.outputs.download')}</MenuItem>
        {file.kind === 'other' ? null : <MenuItem icon={<ExternalLink size={16} />} onSelect={() => open(url)}>{t('benchmark.outputs.openTab')}</MenuItem>}
      </> : null}
    </Menu>
  )
}

/** One of them over the whole window: the others stay a key away. */
export function FullOutput({ id, ids, page, outputs, onShow }: { id: string | null; ids: string[]; page: OpenBenchmark; outputs: RunOutputs; onShow: (id: string | null) => void }) {
  const t = useTranslate()
  const [reloads, setReloads] = useState(0)
  const { blind, nameOf } = page
  // What it showed stays while it leaves.
  const [last, setLast] = useState(id)
  if (id && id !== last) setLast(id)
  const output = last ? outputs.of(last) : null
  const chips = useRef<HTMLSpanElement>(null)
  // The one shown is in view, and holds the focus if it was among them.
  useLayoutEffect(() => {
    const on = chips.current?.querySelector<HTMLElement>('[aria-pressed=true]')
    on?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    if (chips.current?.contains(document.activeElement)) on?.focus({ preventScroll: true })
  }, [id])
  return (
    <Sheet.Root open={id !== null} onOpenChange={(open) => { if (!open) onShow(null) }}>
      <Sheet.Content size="full" data-output-expanded="" className="top-[var(--sg-window-bar,0px)] m-0 h-auto max-h-none w-auto rounded-none border-0" onKeyDown={(event) => { if (id) flip(event, (by) => onShow(beside(ids, id, by))) }}>
        <Sheet.Title className="sr-only">{t('benchmark.outputs.expanded')}</Sheet.Title>
        {output && last ? (
          <section className="bench-full bench-out" aria-label={nameOf(last)} data-output-column={nameOf(last)} data-output-pick={output.file ? output.file.path : 'response'}>
            <div className="bench-out-head border-b border-line">
              {ids.length > 1 ? <span className="bench-pager">
                <IconButton size="sm" label={t('benchmark.outputs.previous')} onClick={() => onShow(beside(ids, last, -1))}><ChevronLeft size={16} /></IconButton>
                <IconButton size="sm" label={t('benchmark.outputs.next')} onClick={() => onShow(beside(ids, last, 1))}><ChevronRight size={16} /></IconButton>
                <span>{t('benchmark.of', { value: ids.indexOf(last) + 1, total: ids.length })}</span>
              </span> : null}
              <span ref={chips} role="group" aria-label={t('benchmark.outputs.variants')} className="bench-chips min-w-0 shrink overflow-x-auto py-1" data-output-switcher="">
                {ids.map((entry) => {
                  const variant = page.benchmark.variants.find((candidate) => candidate.id === entry)
                  return variant ? (
                    <button key={entry} type="button" className="bench-chip shrink-0" aria-pressed={entry === last} data-first={entry === last ? '' : undefined} tabIndex={entry === last ? 0 : -1} onClick={() => onShow(entry)}>
                      <VariantMark variant={variant} letter={blind.active ? blind.letterOf(entry) : null} /><span className="truncate">{blind.active ? nameOf(entry) : variant.label}</span><VariantLetter page={page} id={entry} />
                    </button>
                  ) : null
                })}
              </span>
              <RunPicker runs={output.runs} shown={output.run?.repetition ?? 1} onShow={(n) => outputs.showRun(last, n)} blind={blind.active} />
              {output.run && !blind.active ? <RunWord run={output.run} /> : null}
              <FileKey output={output} outputs={outputs} />
              {output.file?.kind === 'page' ? <><ViewportPicker outputs={outputs} /><IconButton size="sm" label={t('benchmark.outputs.reload')} onClick={() => setReloads((count) => count + 1)}><RefreshCw size={16} /></IconButton></> : null}
              {output.url ? <IconLink size="sm" label={t('benchmark.outputs.download')} reloadDocument to={`${output.url}?download=1`}><Download size={16} /></IconLink> : null}
              {output.url && output.file?.kind !== 'other' ? <IconLink size="sm" label={t('benchmark.outputs.open')} reloadDocument to={output.url} target="_blank" rel="noreferrer"><ExternalLink size={16} /></IconLink> : null}
              <Sheet.Close asChild><IconButton label={t('common.close')} data-sheet-close=""><X size={18} /></IconButton></Sheet.Close>
            </div>
            <div className="bench-stage"><Output output={output} viewport={outputs.layout.viewport} reloads={reloads} /></div>
            {output.run && !isOpenRun(output.run) ? <OutputFoot page={page} output={output} name={nameOf(last)} lang={locale()} /> : null}
          </section>
        ) : null}
      </Sheet.Content>
    </Sheet.Root>
  )
}

/** What stands in the small picture of a run at the head of a column. */
export function Shot({ output, viewport, name, onOpen }: { output: RunOutput; viewport: OutputsLayout['viewport']; name: string; onOpen: () => void }) {
  const t = useTranslate()
  const { run, file, url } = output
  const open = run !== null && isOpenRun(run)
  return (
    <button type="button" className="bench-shot" onClick={onOpen} aria-label={t('benchmark.compare.seeOf', { name })} data-output-shot={output.variant.id}>
      <span className="bench-view" inert>
        {open ? <span className="grid size-full place-items-center text-ink-faint"><LoaderCircle size={20} aria-hidden="true" className="motion-safe:animate-spin" /></span>
          : file && url ? <FileView still file={file} url={url} viewport={viewport} />
          : run?.response ? <span className="block bg-surface p-3 text-xs text-ink-soft [mask-image:linear-gradient(#000_70%,transparent)] h-full overflow-hidden whitespace-pre-wrap">{run.response.slice(0, 900)}</span>
          : <span className="grid size-full place-items-center px-4 text-center text-xs text-ink-faint">{t('benchmark.outputs.noResponse')}</span>}
      </span>
      <span className="bench-zoom"><Maximize2 size={14} aria-hidden="true" />{t('benchmark.compare.see')}</span>
    </button>
  )
}
