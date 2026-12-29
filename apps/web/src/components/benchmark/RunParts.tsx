import '../../styles/benchmark.css'
import { Ban, CircleCheck, CircleDashed, CircleX, ClipboardCheck, Hand, LoaderCircle, MessageSquare, MessageSquareText, Star, TimerOff, type LucideIcon } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import {
  MAX_BENCHMARK_RATING, MAX_BENCHMARK_RATING_NOTE_CHARS, conversationPath, effortOf, variantAgent, type BenchmarkRunDto, type BenchmarkVariantDto,
} from '@sillage/protocol'
import { agentLabel } from '../../lib/agent-identities'
import { effortLabel } from '../../lib/agents'
import { RUN_STANDING_LABELS, checkSummary, runStanding, type OpenBenchmark, type RunStanding } from '../../lib/benchmark-page'
import { isOpenRun, progressText, useRateBenchmarkRun } from '../../lib/benchmarks'
import { useLiveStatus } from '../../lib/conversation-status'
import { locale, useTranslate } from '../../lib/i18n'
import { useRovingFocus } from '../../lib/roving-focus'
import { AgentIcon } from '../AgentIcon'
import { FormDialog } from '../settings/SettingsKit'
import { IconButton, KeyTip, PageNotice, TextArea, Tooltip, cx } from '../ui'

/** `moves`: what is under way is never still, or it reads as stuck. */
const STANDINGS: Record<RunStanding, { icon: LucideIcon; ink: string; moves?: string }> = {
  pending: { icon: CircleDashed, ink: 'text-ink-faint' },
  running: { icon: LoaderCircle, ink: 'text-accent', moves: 'motion-safe:animate-spin' },
  checking: { icon: ClipboardCheck, ink: 'text-accent', moves: 'motion-safe:animate-pulse' },
  waiting: { icon: Hand, ink: 'text-caution' },
  succeeded: { icon: CircleCheck, ink: 'text-ink-faint' },
  check_failed: { icon: CircleX, ink: 'text-critical' },
  check_slow: { icon: CircleX, ink: 'text-critical' },
  timed_out: { icon: TimerOff, ink: 'text-caution' },
  cancelled: { icon: Ban, ink: 'text-ink-faint' },
  failed: { icon: CircleX, ink: 'text-critical' },
}

/** A run whose CLI asked something stops there: only the socket knows it. */
export function useRunStanding(run: BenchmarkRunDto): RunStanding {
  const live = useLiveStatus(run.conversationId ?? '')
  return runStanding(run, live === 'awaiting_input')
}

/** Its sign alone; the word stands beside it, or in its tooltip. */
export function RunMark({ run, size = 14 }: { run: BenchmarkRunDto; size?: number }) {
  const t = useTranslate()
  const standing = useRunStanding(run)
  const { icon: Icon, ink, moves } = STANDINGS[standing]
  const label = t(RUN_STANDING_LABELS[standing])
  return <Tooltip label={label}><span role="img" aria-label={label} data-above="" className={cx('shrink-0', ink)} data-run-standing={standing}><Icon size={size} aria-hidden="true" className={moves} /></span></Tooltip>
}

/**
 * Where a run stands, in a word; nothing for one that went well. One that waits leads to its request,
 * one that failed says why.
 */
export function RunWord({ run, all = false }: { run: BenchmarkRunDto; all?: boolean }) {
  const t = useTranslate()
  const standing = useRunStanding(run)
  if (standing === 'succeeded' && !all) return null
  const label = t(RUN_STANDING_LABELS[standing])
  const ink = STANDINGS[standing].ink
  if (standing === 'waiting' && run.conversationId) {
    return <Link to={conversationPath({ id: run.conversationId, projectId: null })} data-above="" data-benchmark-waiting="" className={cx('bench-word hover:underline', ink)}>{label}</Link>
  }
  const why = run.error ?? (standing === 'check_failed' || standing === 'check_slow' ? checkSummary(run) : undefined)
  if (!why) return <span className={cx('bench-word', ink)}>{label}</span>
  return <Tooltip label={<KeyTip label={label} detail={why} />}><span tabIndex={0} data-above="" className={cx('bench-word', ink)}>{label}</span></Tooltip>
}

/** Which run of a variant is shown. A dot on the ones that failed, unless names are hidden. */
export function RunPicker({ runs, shown, onShow, blind }: { runs: BenchmarkRunDto[]; shown: number; onShow: (repetition: number) => void; blind: boolean }) {
  const t = useTranslate()
  const group = useRovingFocus({ axis: 'x' })
  if (runs.length < 2) return null
  return (
    <span ref={group} role="group" aria-label={t('benchmark.outputs.repetition')} className="bench-runs">
      {runs.map((run) => <RunKey key={run.id} run={run} on={run.repetition === shown} blind={blind} onShow={() => onShow(run.repetition)} />)}
    </span>
  )
}

function RunKey({ run, on, blind, onShow }: { run: BenchmarkRunDto; on: boolean; blind: boolean; onShow: () => void }) {
  const t = useTranslate()
  const standing = useRunStanding(run)
  const name = t('benchmark.table.repetition', { n: run.repetition })
  const bad = !blind && STANDINGS[standing].ink === 'text-critical'
  return (
    <Tooltip label={<KeyTip label={name} detail={blind ? undefined : t(RUN_STANDING_LABELS[standing])} />}>
      <button type="button" aria-pressed={on} aria-label={blind ? name : `${name}, ${t(RUN_STANDING_LABELS[standing])}`} onClick={onShow}>{run.repetition}{bad ? <i /> : null}</button>
    </Tooltip>
  )
}

/** The reader's mark, from 1 to 5: arrows move it, the star it stands on takes it back. */
export function Stars({ benchmarkId, run, name }: { benchmarkId: string; run: BenchmarkRunDto; name: string }) {
  const t = useTranslate()
  const rate = useRateBenchmarkRun(benchmarkId)
  const current = run.rating ?? 0
  const save = (rating: number | null) => rate.mutate({ runId: run.id, rating, note: run.ratingNote })
  // One that is not over, or that left nothing, has no mark to receive: its state takes the place.
  if (isOpenRun(run) || !run.metrics) return <RunWord run={run} all />
  return (
    <span role="radiogroup" aria-label={t('benchmark.rating.of', { name })} aria-invalid={rate.isError || undefined} className="bench-stars" data-benchmark-rating={run.rating ?? 'none'}
      onKeyDown={(event) => {
        const step = event.key === 'ArrowRight' || event.key === 'ArrowUp' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowDown' ? -1 : 0
        if (!step) return
        event.preventDefault()
        event.stopPropagation()
        const next = Math.min(MAX_BENCHMARK_RATING, Math.max(1, current + step))
        save(next)
        ;(event.currentTarget.querySelector(`[data-star="${next}"]`) as HTMLElement | null)?.focus()
      }}>
      {Array.from({ length: MAX_BENCHMARK_RATING }, (_, index) => index + 1).map((value) => (
        <button key={value} type="button" role="radio" data-star={value} data-on={value <= current ? '' : undefined} aria-checked={current === value}
          aria-label={t('benchmark.rating.value', { value, max: MAX_BENCHMARK_RATING })} tabIndex={current === value || (current === 0 && value === 1) ? 0 : -1}
          onClick={() => save(current === value ? null : value)}><Star size={16} aria-hidden="true" /></button>
      ))}
      {rate.isError ? <span role="alert" className="sr-only">{rate.error.message}</span> : null}
    </span>
  )
}

/** What the reader wrote of a run: read by pointing at it, changed in its window. */
export function CommentKey({ benchmarkId, run, name }: { benchmarkId: string; run: BenchmarkRunDto; name: string }) {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const rate = useRateBenchmarkRun(benchmarkId)
  const note = run.ratingNote ?? ''
  const show = () => { rate.reset(); setText(note); setOpen(true) }
  return <>
    <IconButton size="sm" data-above="" label={t(note ? 'benchmark.comment.open' : 'benchmark.comment.add')} title={note ? <span className="line-clamp-6 whitespace-pre-wrap">{note}</span> : undefined}
      className={note ? 'text-ink' : undefined} onClick={show} data-comment-badge={note ? 1 : undefined}>
      {note ? <MessageSquareText size={16} /> : <MessageSquare size={16} />}
    </IconButton>
    <FormDialog open={open} onOpenChange={setOpen} title={t('benchmark.comment.title', { name })} submitLabel={t('common.save')} busy={rate.isPending} submitDisabled={text.trim() === note.trim()}
      onSubmit={() => rate.mutate({ runId: run.id, rating: run.rating, note: text.trim() || null }, { onSuccess: () => setOpen(false) })}>
      <TextArea autoFocus rows={6} maxLength={MAX_BENCHMARK_RATING_NOTE_CHARS} aria-label={t('benchmark.rating.note')} placeholder={t('benchmark.rating.notePlaceholder')} value={text} onChange={(event) => setText(event.target.value)} data-benchmark-comment="" />
      {rate.isError ? <PageNotice box tone="critical">{rate.error.message}</PageNotice> : null}
    </FormDialog>
  </>
}

/** The CLI of a variant, or its letter while names are hidden. */
export function VariantMark({ variant, letter, size = 16 }: { variant: BenchmarkVariantDto; letter: string | null; size?: number }) {
  return letter ? <span aria-hidden="true" className="bench-letter" style={{ width: size, height: size, fontSize: size * 0.68 }}>{letter}</span> : <AgentIcon agent={variantAgent(variant)} size={size} />
}

/** Once names are shown again, the letter stays beside them: what was marked as « C » is found again. */
export function VariantLetter({ page, id }: { page: OpenBenchmark; id: string }) {
  const t = useTranslate()
  const letter = page.blind.revealed ? page.blind.letterOf(id) : null
  return letter ? <Tooltip label={t('benchmark.blind.was', { letter })}><span className="bench-letter size-4 text-11">{letter}</span></Tooltip> : null
}

/** What runs it: the CLI, and how much it thinks where that is set. */
export function useVariantDetail() {
  const t = useTranslate()
  return (variant: BenchmarkVariantDto): string => {
    const effort = effortOf(variant.config)
    const cli = agentLabel(variantAgent(variant))
    return effort ? `${cli}, ${t('benchmark.effort', { effort: effortLabel(t, { value: effort, label: effort, hint: null }).toLocaleLowerCase(locale()) })}` : cli
  }
}

/** One bead per run, lit once it is over. Past what a line can hold, the parts of a whole. */
export function RunBeads({ done, total }: { done: number; total: number }) {
  const t = useTranslate()
  const many = total > 24
  return (
    <span role="img" aria-label={progressText(t, done, total)} className="bench-beads">
      {many ? <><i data-on="" style={{ flexGrow: done }} /><i style={{ flexGrow: total - done }} /></> : Array.from({ length: total }, (_, index) => <i key={index} data-on={index < done ? '' : undefined} />)}
    </span>
  )
}
