import { useState, type FormEvent, type KeyboardEvent } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  DEFAULT_BENCHMARK_DURATION_MINUTES,
  DEFAULT_CHECK_TIMEOUT_SECONDS,
  MAX_ATTACHMENTS_PER_MESSAGE,
  MAX_CHECK_TIMEOUT_SECONDS,
  MIN_CHECK_TIMEOUT_SECONDS,
  MAX_BENCHMARK_NAME_CHARS,
  MAX_BENCHMARK_VARIANTS,
  benchmarkPath,
  defaultConfigFor,
  type AgentConfig,
  type AgentKind,
  type AttachmentDto,
  type BenchmarkDto,
  type BenchmarkPresetDto,
} from '@sillage/protocol'
import { parseRunSettings, runSettingsDraft, type RunSettingsDraft } from '../components/benchmark/RunSettingsFields'
import { agentLabel } from './agent-identities'
import { startRefusal, useAgentAvailability } from './agents'
import { discardAttachment, uploadAttachment } from './attachments'
import {
  comparisonDrafts,
  comparisonsFromBenchmark,
  comparisonsFromDrafts,
  newRowKey,
  nextBenchmarkName,
  presetBody,
  pruneComparisons,
  rowsFromBenchmark,
  rowsFromPreset,
  type LineupComparison,
  type LineupRow,
} from './benchmark-lineup'
import { useBenchmarkPresets, useBenchmarks, useCreateBenchmark, useUpdateBenchmarkPreset } from './benchmarks'
import { useTranslate } from './i18n'
import { keptUnder, useKeeping } from './kept-text'
import type { LineupSource } from './use-lineup'
import { useUserSettings } from './user-settings'

/** Everything the form holds that a preset load or a sort may replace, so one snapshot undoes either. */
export interface BenchmarkForm {
  name: string
  prompt: string
  rows: LineupRow[]
  settings: RunSettingsDraft
  checkScript: string
  checkTimeout: string
  comparisons: LineupComparison[]
  /** Starting files kept from the benchmark this one copies; the server copies them. */
  inherited: { id: string; name: string; inputs: BenchmarkDto['inputs'] } | null
  /** Preset the form came from, and what it held, to say when the form drifted from it. */
  preset: { id: string; name: string; signature: string; prompt: boolean; checkScript: boolean } | null
}

const DEFAULT_SETTINGS = runSettingsDraft({ repetitions: 1, concurrency: 1, maxDurationMinutes: DEFAULT_BENCHMARK_DURATION_MINUTES })

/** What a preset compares against: what it would store if saved from the form right now. */
function presetSignature(form: Pick<BenchmarkForm, 'rows' | 'settings' | 'comparisons' | 'prompt' | 'checkScript' | 'checkTimeout'>, include: { prompt: boolean; checkScript: boolean }): string {
  return JSON.stringify({
    rows: form.rows.map((row) => [row.config, row.label?.trim() || null]),
    settings: form.settings,
    comparisons: comparisonDrafts(form.comparisons, form.rows),
    prompt: include.prompt ? form.prompt.trim() : null,
    checkScript: include.checkScript ? form.checkScript : null,
    checkTimeout: include.checkScript ? form.checkTimeout : null,
  })
}

function withPreset(state: Omit<BenchmarkForm, 'preset'>, preset: BenchmarkPresetDto): BenchmarkForm {
  const include = { prompt: preset.prompt !== null, checkScript: preset.checkScript !== null }
  return { ...state, preset: { id: preset.id, name: preset.name, signature: presetSignature(state, include), ...include } }
}

/** The form a preset fills: its lineup, settings and comparisons, and the prompt or script when it kept them. */
function applyPreset(current: BenchmarkForm, preset: BenchmarkPresetDto): BenchmarkForm {
  const rows = rowsFromPreset(preset)
  return withPreset({
    ...current,
    rows,
    settings: runSettingsDraft({ repetitions: preset.repetitions, concurrency: preset.concurrency, maxDurationMinutes: preset.maxDurationMinutes }),
    comparisons: comparisonsFromDrafts(preset.comparisons, rows),
    prompt: preset.prompt ?? current.prompt,
    checkScript: preset.checkScript ?? current.checkScript,
    checkTimeout: preset.checkScript !== null ? String(preset.checkTimeoutSeconds) : current.checkTimeout,
  }, preset)
}

/** A recent benchmark's lineup, settings and comparisons; the task being typed stays. */
function applyBenchmarkLineup(current: BenchmarkForm, benchmark: BenchmarkDto): BenchmarkForm {
  const rows = rowsFromBenchmark(benchmark)
  return {
    ...current,
    rows,
    settings: runSettingsDraft(benchmark),
    comparisons: comparisonsFromBenchmark(benchmark, rows),
    preset: null,
  }
}

/** "New from this benchmark": the whole benchmark again, starting files included, under a new name. */
function copyOf(benchmark: BenchmarkDto): BenchmarkForm {
  const rows = rowsFromBenchmark(benchmark)
  return {
    name: nextBenchmarkName(benchmark.name, MAX_BENCHMARK_NAME_CHARS),
    prompt: benchmark.prompt,
    rows,
    settings: runSettingsDraft(benchmark),
    checkScript: benchmark.checkScript ?? '',
    checkTimeout: String(benchmark.checkTimeoutSeconds),
    comparisons: comparisonsFromBenchmark(benchmark, rows),
    inherited: benchmark.inputs.length ? { id: benchmark.id, name: benchmark.name, inputs: benchmark.inputs } : null,
    preset: null,
  }
}

/** A form left before its launch. */
interface Written {
  form: BenchmarkForm
  copied: boolean
  inputs: AttachmentDto[]
}

/** Where something is still missing: a part of the form, or one of its variants. */
export type MissingField = 'name' | 'prompt' | 'files' | 'variants' | 'settings' | 'script' | { row: string }

/**
 * A benchmark being written: the task (name, prompt, starting files, check script), the lineup, how
 * much it runs, and where the lineup comes from. Nothing is written until launch; the benchmark page
 * then takes over as runs settle. Null until what it starts from is known.
 */
export function useNewBenchmark() {
  const t = useTranslate()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const fromId = params.get('from')
  const presetId = params.get('preset')
  const { data: userSettings } = useUserSettings()
  const { data: availability } = useAgentAvailability()
  const { data: benchmarks, isError: benchmarksFailed } = useBenchmarks()
  const presets = useBenchmarkPresets()
  const create = useCreateBenchmark()
  const updatePreset = useUpdateBenchmarkPreset()

  const defaults = (agent: AgentKind): AgentConfig | undefined => userSettings?.agentDefaults[agent] ?? undefined
  // The first installed CLI opens the list: a form starting on a missing CLI would fail at launch.
  const firstAgent = (): AgentKind => availability?.agents.find((entry) => entry.installed)?.agent ?? 'claude'

  const written = `benchmark:${fromId ?? ''}:${presetId ?? ''}`
  const [form, setForm] = useState<BenchmarkForm | null>(null)
  /** What it starts from, before anything is written. */
  const [start, setStart] = useState<BenchmarkForm | null>(null)
  const [undo, setUndo] = useState<{ message: string; state: BenchmarkForm; inputs?: AttachmentDto[] } | null>(null)
  /** It started as the copy of a benchmark, check script included. */
  const [copied, setCopied] = useState(false)
  /** The variant whose settings are open. */
  const [openKey, setOpenKey] = useState<string | null>(null)
  const [inputs, setInputs] = useState<AttachmentDto[]>([])
  const [uploading, setUploading] = useState(0)
  const [uploadError, setUploadError] = useState<string | null>(null)

  // Seed once from the right source, and only once it is known: a default row that a preset or
  // a copy replaces a moment later would flash and become the undo target.
  if (form === null) {
    const blank = (rows: LineupRow[]): BenchmarkForm => ({
      name: '', prompt: '', rows, settings: DEFAULT_SETTINGS, checkScript: '', checkTimeout: String(DEFAULT_CHECK_TIMEOUT_SECONDS),
      comparisons: [], inherited: null, preset: null,
    })
    const source = fromId ? benchmarks?.find((entry) => entry.id === fromId) : undefined
    const preset = presetId ? presets.data?.find((entry) => entry.id === presetId) : undefined
    const waitingForSource = (fromId && !benchmarks && !benchmarksFailed) || (presetId && presets.isPending)
    const begin = (seeded: BenchmarkForm, copy: boolean) => {
      const left = keptUnder<Written>(written)
      setStart(seeded)
      setForm(left?.form ?? seeded)
      setCopied(left?.copied ?? copy)
      if (!left) return
      setInputs(left.inputs)
      setUndo({ message: t('benchmark.form.resumed'), state: seeded, inputs: [] })
    }
    if (source) begin(copyOf(source), true)
    else if (!waitingForSource && availability && userSettings !== undefined) {
      const agent = firstAgent()
      const seeded = blank([{ key: newRowKey(), agent, config: defaults(agent) ?? defaultConfigFor(agent), label: null }])
      begin(preset ? applyPreset(seeded, preset) : seeded, false)
    }
  }
  // One goes and reads another benchmark, or a session, before launching this one.
  const begun = form !== null && start !== null && (inputs.length > 0 || (Object.keys(start) as (keyof BenchmarkForm)[]).some((field) => form[field] !== start[field]))
  useKeeping(written, begun && !create.isSuccess ? { form, copied, inputs } satisfies Written : undefined)

  if (!form || !start) return null

  /** Applies a change; one that names itself can be undone until the next edit. */
  const update = (change: Partial<BenchmarkForm>, undoMessage?: string) => {
    setUndo(undoMessage ? { message: undoMessage, state: form } : null)
    setForm({ ...form, ...change })
    // A failed preset update stops being news once the form moves on.
    if (updatePreset.isError) updatePreset.reset()
  }
  const replace = (next: BenchmarkForm, undoMessage: string, files?: AttachmentDto[]) => {
    setUndo({ message: undoMessage, state: form, inputs: files })
    setForm(next)
    setOpenKey(null)
    if (updatePreset.isError) updatePreset.reset()
  }

  // Same upload path as the composer: the server copies these for each run at creation.
  const inheritedCount = form.inherited?.inputs.length ?? 0
  const addFiles = async (files: FileList | null) => {
    const picked = [...(files ?? [])].slice(0, Math.max(0, MAX_ATTACHMENTS_PER_MESSAGE - inheritedCount - inputs.length))
    setUploadError(null)
    setUploading((count) => count + picked.length)
    for (const file of picked) {
      try {
        const uploaded = await uploadAttachment(file)
        setInputs((current) => [...current, uploaded])
      } catch (err) {
        setUploadError(err instanceof Error ? err.message : String(err))
      } finally {
        setUploading((count) => count - 1)
      }
    }
  }
  const removeInput = (id: string) => {
    setInputs((current) => current.filter((entry) => entry.id !== id))
    void discardAttachment(id).catch(() => undefined)
  }

  const run = parseRunSettings(form.settings)
  const timeout = Number(form.checkTimeout)
  const timeoutValid = !form.checkScript.trim() || (Number.isInteger(timeout) && timeout >= MIN_CHECK_TIMEOUT_SECONDS && timeout <= MAX_CHECK_TIMEOUT_SECONDS)
  const sessions = form.rows.length * (run?.repetitions ?? 0)

  // The first thing still missing, in reading order, and where to give it: the page names it
  // instead of a mute button.
  const blocking = ((): { field: MissingField; text: string } | null => {
    if (!form.name.trim()) return { field: 'name', text: t('benchmark.form.blocked.name') }
    if (!form.prompt.trim()) return { field: 'prompt', text: t('benchmark.form.blocked.prompt') }
    if (uploading > 0) return { field: 'files', text: t('benchmark.form.blocked.uploading') }
    if (form.rows.length === 0) return { field: 'variants', text: t('benchmark.form.blocked.empty') }
    // A continued benchmark holds up to twice what one launch may start: a copy of it must be trimmed.
    if (form.rows.length > MAX_BENCHMARK_VARIANTS) {
      return { field: 'variants', text: t('benchmark.form.blocked.tooMany', { max: MAX_BENCHMARK_VARIANTS, extra: form.rows.length - MAX_BENCHMARK_VARIANTS }) }
    }
    const broken = form.rows.findIndex((row) => !row.config)
    if (broken >= 0) return { field: { row: form.rows[broken]!.key }, text: t('benchmark.form.blocked.invalid', { n: broken + 1 }) }
    for (const [index, row] of form.rows.entries()) {
      const reason = startRefusal(availability, row.agent)
      if (reason) return { field: { row: row.key }, text: t('benchmark.form.blocked.cli', { n: index + 1, reason }) }
    }
    if (!run) return { field: 'settings', text: t('benchmark.form.blocked.settings') }
    if (!timeoutValid) return { field: 'script', text: t('benchmark.form.blocked.timeout') }
    return null
  })()
  const valid = blocking === null && run !== null

  const presetModified = form.preset !== null && presetSignature(form, form.preset) !== form.preset.signature
  const validRows = form.rows.filter((row) => row.config)
  const defaultPresetName = (() => {
    const counts = new Map<AgentKind, number>()
    for (const row of validRows) counts.set(row.agent, (counts.get(row.agent) ?? 0) + 1)
    return [...counts.entries()].map(([agent, count]) => (count > 1 ? `${agentLabel(agent)} ×${count}` : agentLabel(agent))).join(' + ')
  })()
  const presetSettings = run ?? { repetitions: 1, concurrency: 1, maxDurationMinutes: DEFAULT_BENCHMARK_DURATION_MINUTES }
  const hasScript = form.checkScript.trim() !== ''
  const buildPreset = (name: string, include: { prompt: boolean; checkScript: boolean }) => presetBody({
    name,
    rows: form.rows,
    settings: presetSettings,
    comparisons: form.comparisons,
    prompt: include.prompt ? form.prompt : null,
    checkScript: include.checkScript ? form.checkScript : null,
    // The typed time limit belongs to the script: a preset without it, or a hidden field left
    // blank, keeps the default rather than an empty field read as zero.
    checkTimeoutSeconds: include.checkScript && hasScript && timeoutValid ? timeout : DEFAULT_CHECK_TIMEOUT_SECONDS,
  })
  // A preset stores what launches: at least one readable variant, settings that parse, and a script
  // time limit that does when the script goes in.
  const presetEmpty = validRows.length === 0 ? t('benchmark.form.blocked.empty') : null
  const presetScriptBlocked = hasScript && !timeoutValid ? t('benchmark.form.blocked.timeout') : null

  const submit = () => {
    if (!valid || !run || create.isPending || form.rows.length > MAX_BENCHMARK_VARIANTS) return
    create.mutate(
      {
        name: form.name.trim(),
        prompt: form.prompt.trim(),
        // A label goes only when typed: an automatic name follows the model that answers.
        variants: form.rows.map((row) => ({ config: row.config!, ...(row.label?.trim() ? { label: row.label.trim() } : {}) })),
        ...run,
        attachmentIds: inputs.map((input) => input.id),
        inputsFrom: form.inherited?.id ?? null,
        checkScript: form.checkScript.trim() ? form.checkScript : null,
        ...(form.checkScript.trim() ? { checkTimeoutSeconds: timeout } : {}),
        comparisons: comparisonDrafts(form.comparisons, form.rows),
        presetId: form.preset?.id ?? null,
      },
      { onSuccess: (created) => navigate(benchmarkPath(created.id), { replace: true }) },
    )
  }

  // A launch starts every run at once and spends real quota: only the Launch button does it. Enter
  // in a field would submit the form implicitly, and the browser would pick its default button.
  const onFormKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    const target = event.target
    if (event.key !== 'Enter' || !(target instanceof HTMLInputElement)) return
    if (!['checkbox', 'radio', 'button', 'submit', 'reset', 'file', 'image'].includes(target.type)) event.preventDefault()
  }
  const onFormSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    // Belt and braces: a button that forgot `type="button"` must never launch a benchmark.
    const submitter = (event.nativeEvent as SubmitEvent).submitter
    if (submitter && !submitter.hasAttribute('data-benchmark-launch')) return
    submit()
  }
  const settingsBlocked = run ? null : t('benchmark.form.blocked.settings')
  // Updating rewrites the loaded preset with what it already holds: its script goes back in when it had one.
  const updateBlocked = presetEmpty ?? settingsBlocked ?? (form.preset?.checkScript ? presetScriptBlocked : null)

  /** A preset, or a recent benchmark, in place of the lineup: at once, and undoable. */
  const loadPreset = (preset: BenchmarkPresetDto) => replace(applyPreset(form, preset), t('benchmark.preset.loaded', { name: preset.name }))
  const loadBenchmark = (benchmark: BenchmarkDto) => replace(applyBenchmarkLineup(form, benchmark), t('benchmark.preset.loadedBenchmark', { name: benchmark.name }))
  const rewritePreset = () => {
    const loaded = form.preset
    if (!loaded || updateBlocked) return
    // The preset now matches what was sent; anything typed while it saves stays, and reads as a change.
    const sent = form
    updatePreset.mutate(
      { id: loaded.id, body: buildPreset(loaded.name, { prompt: loaded.prompt, checkScript: loaded.checkScript }) },
      { onSuccess: (saved) => setForm((current) => (current ? { ...current, preset: withPreset(sent, saved).preset } : current)) },
    )
  }

  const lineup: LineupSource = {
    rows: form.rows,
    onRowsChange: (rows, undoMessage) => update({ rows, comparisons: pruneComparisons(form.comparisons, rows) }, undoMessage),
    canAdd: form.rows.length < MAX_BENCHMARK_VARIANTS,
    remaining: MAX_BENCHMARK_VARIANTS - form.rows.length,
    defaults,
    firstAgent,
    availability,
  }

  return {
    /** Something was written: `startOver` puts the form back as it first came, and can be undone. */
    begun, startOver: () => { replace(start, t('benchmark.form.startedOver'), inputs); setInputs([]) },
    form, update, copied, lineup, openKey, setOpenKey, onFormKeyDown, onFormSubmit, create, blocking, valid, run, sessions,
    undo: undo ? { message: undo.message, onUndo: () => { setForm(undo.state); if (undo.inputs) setInputs(undo.inputs); setUndo(null); setOpenKey(null) } } : null,
    files: { inputs, uploading, error: uploadError, count: inheritedCount + inputs.length, add: addFiles, remove: removeInput },
    script: { written: hasScript, timeoutValid },
    presets: {
      all: presets.data, benchmarks, loaded: form.preset ? { name: form.preset.name, modified: presetModified } : null, updateBlocked, load: loadPreset, loadBenchmark,
      update: rewritePreset, updateError: updatePreset.isError ? updatePreset.error : null,
      /** What the window that saves one needs. */
      save: {
        presets: presets.data,
        defaultName: form.preset?.name ?? defaultPresetName,
        prompt: form.prompt.trim() ? form.prompt : null,
        checkScript: hasScript ? form.checkScript : null,
        variantCount: form.rows.length,
        blocked: form.rows.some((row) => !row.config) ? t('benchmark.preset.save.invalid') : (presetEmpty ?? settingsBlocked),
        blockedWithScript: presetScriptBlocked,
        build: buildPreset,
        onSaved: (preset: BenchmarkPresetDto) => setForm(withPreset(form, preset)),
      },
    },
  }
}

export type NewBenchmark = NonNullable<ReturnType<typeof useNewBenchmark>>
