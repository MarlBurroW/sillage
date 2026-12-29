import { Pencil, Trash2 } from 'lucide-react'
import { useId, useState } from 'react'
import { MAX_BENCHMARK_PRESET_NAME_CHARS, MAX_BENCHMARK_VARIANTS, type AgentKind, type BenchmarkPresetBody, type BenchmarkPresetDto } from '@sillage/protocol'
import { comparisonsFromDrafts, presetBody, presetNamed, rowsFromPreset } from '../../lib/benchmark-lineup'
import { useCreateBenchmarkPreset, useDeleteBenchmarkPreset, useUpdateBenchmarkPreset } from '../../lib/benchmarks'
import { relativeDate } from '../../lib/dates'
import { useTranslate } from '../../lib/i18n'
import { usePhoneLayout } from '../../lib/viewport'
import { AgentIcon } from '../AgentIcon'
import { RenameInput } from '../nav/shared'
import { FormDialog } from '../settings/SettingsKit'
import { Banner, Button, CheckBox, ConfirmDialog, Field, FieldLabel, IconButton, Input, PageNotice, Switch } from '../ui'
import * as Sheet from '../ui/Sheet'

/** "4 variants · 1 run each", the line that tells presets apart. */
export function presetSummary(t: ReturnType<typeof useTranslate>, variants: number, repetitions: number, by = ' · '): string {
  return [
    t(variants === 1 ? 'benchmark.preset.variants.one' : 'benchmark.preset.variants', { count: variants }),
    t(repetitions === 1 ? 'benchmark.preset.runs.one' : 'benchmark.preset.runs', { count: repetitions }),
  ].join(by)
}

/**
 * Saves the lineup being edited as a preset. The lineup, its run settings and its comparisons
 * always go in; the prompt and the check script are task-specific, so only on request. A name
 * already used replaces that preset, as the button says.
 */
export function SavePresetDialog({ open, onOpenChange, presets, defaultName, prompt, checkScript, variantCount, blocked, blockedWithScript = null, build, onSaved }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  presets: BenchmarkPresetDto[] | undefined
  defaultName: string
  /** What could be included; null hides the option. */
  prompt: string | null
  checkScript: string | null
  variantCount: number
  /** Why the lineup cannot be saved as it is (unreadable variants); null when it can. */
  blocked: string | null
  /** Why the check script cannot go in as typed (its time limit): it only blocks a save that includes it. */
  blockedWithScript?: string | null
  build: (name: string, include: { prompt: boolean; checkScript: boolean }) => BenchmarkPresetBody
  onSaved?: (preset: BenchmarkPresetDto) => void
}) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const field = useId()
  const [name, setName] = useState(defaultName)
  // Until toggled, the switches follow the preset a save would replace: replacing one that kept
  // its prompt must not silently strip it.
  const [promptChoice, setIncludePrompt] = useState<boolean | null>(null)
  const [checkChoice, setIncludeCheck] = useState<boolean | null>(null)
  const create = useCreateBenchmarkPreset()
  const update = useUpdateBenchmarkPreset()
  const existing = presetNamed(presets, name)
  const includePrompt = promptChoice ?? (existing ? existing.prompt !== null : false)
  const includeCheck = checkChoice ?? (existing ? existing.checkScript !== null : false)
  const tooMany = variantCount > MAX_BENCHMARK_VARIANTS
  const reason = blocked ?? (tooMany ? t('benchmark.preset.save.tooMany', { max: MAX_BENCHMARK_VARIANTS }) : null) ?? (includeCheck ? blockedWithScript : null)
  const busy = create.isPending || update.isPending
  const error = create.error ?? update.error

  const save = () => {
    if (!name.trim() || reason) return
    const body = build(name, { prompt: includePrompt, checkScript: includeCheck })
    const done = (preset: BenchmarkPresetDto) => { onSaved?.(preset); onOpenChange(false) }
    if (existing) update.mutate({ id: existing.id, body }, { onSuccess: done })
    else create.mutate(body, { onSuccess: done })
  }

  if (!phone) return (
    <FormDialog open={open} onOpenChange={onOpenChange} title={t('benchmark.preset.save.title')} submitLabel={existing ? t('benchmark.preset.save.replace', { name: existing.name }) : t('benchmark.preset.save.confirm')} busy={busy}
      missing={!name.trim() ? { text: t('benchmark.preset.save.needsName'), field } : reason ? { text: reason } : null} onSubmit={save}>
      <div className="flex flex-col" data-preset-save="">
        <FieldLabel htmlFor={field} hint={t('benchmark.preset.save.contents')}>{t('benchmark.preset.save.name')}</FieldLabel>
        <Input id={field} value={name} maxLength={MAX_BENCHMARK_PRESET_NAME_CHARS} autoComplete="off" autoFocus onFocus={(event) => event.target.select()} onChange={(event) => setName(event.target.value)} />
      </div>
      {prompt !== null || checkScript !== null ? (
        <div className="flex flex-col gap-1">
          {prompt !== null ? <CheckBox checked={includePrompt} onChange={setIncludePrompt}>{t('benchmark.preset.save.prompt')}</CheckBox> : null}
          {checkScript !== null ? <CheckBox checked={includeCheck} onChange={setIncludeCheck}>{t('benchmark.preset.save.check')}</CheckBox> : null}
        </div>
      ) : null}
      {existing ? <PageNotice box>{t('benchmark.preset.save.exists')}</PageNotice> : null}
      {error ? <PageNotice box tone="critical">{error.message}</PageNotice> : null}
    </FormDialog>
  )
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('benchmark.preset.save.title')}
      confirmLabel={existing ? t('benchmark.preset.save.replace', { name: existing.name }) : t('benchmark.preset.save.confirm')}
      busy={busy}
      confirmDisabled={!name.trim() || reason !== null}
      onConfirm={save}
    >
      <div className="flex flex-col gap-4" data-preset-save>
        <Field label={t('benchmark.preset.save.name')} value={name} maxLength={MAX_BENCHMARK_PRESET_NAME_CHARS} autoFocus onChange={(event) => setName(event.target.value)} />
        <p className="text-xs text-ink-faint">{t('benchmark.preset.save.contents')}</p>
        {prompt !== null || checkScript !== null ? (
          <div className="flex flex-col divide-y divide-line rounded-lg border border-line">
            {prompt !== null ? <Option label={t('benchmark.preset.save.prompt')} checked={includePrompt} onChange={setIncludePrompt} /> : null}
            {checkScript !== null ? <Option label={t('benchmark.preset.save.check')} checked={includeCheck} onChange={setIncludeCheck} /> : null}
          </div>
        ) : null}
        {existing ? <p className="text-xs sg-notice sg-notice-caution sg-notice-message">{t('benchmark.preset.save.exists')}</p> : null}
        {reason ? <Banner tone="caution">{reason}</Banner> : null}
        {error ? <Banner>{error.message}</Banner> : null}
      </div>
    </ConfirmDialog>
  )
}

function Option({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <div className="flex items-center gap-3 px-3 py-2">
      <p className="min-w-0 flex-1 text-sm text-ink">{label}</p>
      <Switch label={label} checked={checked} onCheckedChange={onChange} />
    </div>
  )
}

/**
 * The account's presets, to rename, delete or load. A window of its own: a list does not belong
 * under the button that opened it.
 */
export function ManagePresetsDialog({ open, onOpenChange, presets, onLoad }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  presets: BenchmarkPresetDto[] | undefined
  onLoad: (preset: BenchmarkPresetDto) => void
}) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const update = useUpdateBenchmarkPreset()
  const remove = useDeleteBenchmarkPreset()
  const [renaming, setRenaming] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<BenchmarkPresetDto | null>(null)
  const error = update.error ?? remove.error

  const rename = (preset: BenchmarkPresetDto, next: string) => {
    setRenaming(null)
    const name = next.trim()
    if (!name || name === preset.name) return
    // The route replaces the whole preset: send it back as it is stored, renamed. Unreadable
    // variants cannot travel back and stay out, which the row already says. Comparisons name
    // variants by position, so they are rebuilt over the variants that remain, and one that
    // involved a dropped variant goes rather than pointing at its neighbour.
    const rows = rowsFromPreset(preset)
    const readable = new Set(rows.filter((row) => row.config).map((row) => row.key))
    update.mutate({ id: preset.id, body: presetBody({
      name,
      rows,
      settings: { repetitions: preset.repetitions, concurrency: preset.concurrency, maxDurationMinutes: preset.maxDurationMinutes },
      comparisons: comparisonsFromDrafts(preset.comparisons, rows).filter((comparison) => comparison.keys.every((key) => readable.has(key))),
      prompt: preset.prompt,
      checkScript: preset.checkScript,
      checkTimeoutSeconds: preset.checkTimeoutSeconds,
    }) })
  }

  /** What one holds, beyond its name. */
  const about = (preset: BenchmarkPresetDto) => [
    presetSummary(t, preset.variants.length, preset.repetitions, phone ? undefined : ', '),
    preset.comparisons.length ? t(preset.comparisons.length === 1 ? 'benchmark.preset.comparisons.one' : 'benchmark.preset.comparisons', { count: preset.comparisons.length }) : null,
    preset.prompt ? t('benchmark.preset.manage.withPrompt') : null,
    preset.checkScript ? t('benchmark.preset.manage.withCheck') : null,
    preset.lastUsedAt ? t('benchmark.preset.manage.lastUsed', { date: relativeDate(preset.lastUsedAt) }) : null,
  ].filter(Boolean).join(phone ? ' · ' : ', ')
  if (!phone) return (
    <FormDialog open={open} onOpenChange={onOpenChange} width="parts" title={t('benchmark.preset.manage.title')} hint={t('benchmark.preset.manage.description')} dirty={false}
      footer={<Sheet.Footer><Sheet.Close asChild><Button type="button" size="sm" variant="secondary">{t('common.close')}</Button></Sheet.Close></Sheet.Footer>}>
      {error ? <PageNotice box tone="critical">{error.message}</PageNotice> : null}
      {presets?.length ? (
        <ul className="bench-ways" data-presets-manage="">
          {presets.map((preset) => {
            const broken = preset.variants.filter((variant) => variant.problem).length
            if (deleting?.id === preset.id) return (
              <li key={preset.id} data-preset={preset.name}>
                <span className="min-w-0 flex-1 text-13 text-ink-soft">{t('benchmark.preset.manage.deleteAsk', { name: preset.name })}</span>
                <Button size="low" variant="ghost" onClick={() => setDeleting(null)}>{t('common.cancel')}</Button>
                <Button autoFocus size="low" variant="danger" busy={remove.isPending} onClick={() => remove.mutate(preset.id, { onSuccess: () => setDeleting(null) })}>{t('shell.delete')}</Button>
              </li>
            )
            return (
              <li key={preset.id} data-preset={preset.name}>
                <span className="flex min-w-0 flex-1 flex-col">
                  {renaming === preset.id
                    ? <RenameInput value={preset.name} onCommit={(next) => rename(preset, next)} onCancel={() => setRenaming(null)} label={t('benchmark.preset.save.name')} className="bench-rename" />
                    : <b className="truncate" onDoubleClick={() => setRenaming(preset.id)}>{preset.name}</b>}
                  <span className="truncate text-xs text-ink-faint">{about(preset)}{broken ? <span className="text-critical">{`, ${t(broken === 1 ? 'benchmark.preset.manage.broken.one' : 'benchmark.preset.manage.broken', { count: broken })}`}</span> : null}</span>
                </span>
                <Button size="low" variant="secondary" onClick={() => { onLoad(preset); onOpenChange(false) }}>{t('benchmark.preset.manage.load')}</Button>
                <IconButton size="sm" label={t('benchmark.preset.manage.rename', { name: preset.name })} onClick={() => setRenaming(preset.id)}><Pencil size={16} /></IconButton>
                <IconButton size="sm" label={t('benchmark.preset.manage.delete', { name: preset.name })} onClick={() => setDeleting(preset)}><Trash2 size={16} /></IconButton>
              </li>
            )
          })}
        </ul>
      ) : <p className="text-13 text-ink-soft">{t('benchmark.preset.none')}</p>}
    </FormDialog>
  )
  return (
    <Sheet.Root open={open} onOpenChange={onOpenChange}>
      <Sheet.Content size="full" width="44rem" dirty={false} className="h-[80dvh]" data-presets-manage>
        <Sheet.Header title={t('benchmark.preset.manage.title')} hint={t('benchmark.preset.manage.description')} />
        <Sheet.Body className="px-4 py-3 sm:px-5">
          {error ? <div className="mb-3"><Banner>{error.message}</Banner></div> : null}
          {!presets?.length ? (
            <p className="py-12 text-center text-sm text-ink-faint">{t('benchmark.preset.none')}</p>
          ) : (
            <ul className="divide-y divide-line">
              {presets.map((preset) => {
                const agents = [...new Set(preset.variants.map((variant) => variant.config?.agent ?? variant.agent).filter((agent): agent is AgentKind => agent !== null))]
                const broken = preset.variants.filter((variant) => variant.problem).length
                return (
                  <li key={preset.id} className="flex flex-wrap items-center gap-2 py-3" data-preset={preset.name}>
                    <div className="min-w-0 flex-1">
                      {renaming === preset.id ? (
                        <RenameInput
                          value={preset.name}
                          onCommit={(next) => rename(preset, next)}
                          onCancel={() => setRenaming(null)}
                          className="w-full rounded-md border border-accent bg-sunken px-2 py-1 text-sm text-ink outline-none"
                        />
                      ) : (
                        <p className="truncate text-sm font-medium" onDoubleClick={() => setRenaming(preset.id)}>{preset.name}</p>
                      )}
                      <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-ink-faint">
                        <span className="inline-flex items-center gap-1">{agents.map((agent) => <AgentIcon key={agent} agent={agent} size={12} />)}</span>
                        <span>{presetSummary(t, preset.variants.length, preset.repetitions)}</span>
                        {preset.comparisons.length ? <span>· {t(preset.comparisons.length === 1 ? 'benchmark.preset.comparisons.one' : 'benchmark.preset.comparisons', { count: preset.comparisons.length })}</span> : null}
                        {preset.prompt ? <span>· {t('benchmark.preset.manage.withPrompt')}</span> : null}
                        {preset.checkScript ? <span>· {t('benchmark.preset.manage.withCheck')}</span> : null}
                        {preset.lastUsedAt ? <span>· {t('benchmark.preset.manage.lastUsed', { date: relativeDate(preset.lastUsedAt) })}</span> : null}
                        {broken ? <span className="text-critical">· {t(broken === 1 ? 'benchmark.preset.manage.broken.one' : 'benchmark.preset.manage.broken', { count: broken })}</span> : null}
                      </p>
                    </div>
                    <IconButton size="sm" label={t('benchmark.preset.manage.rename', { name: preset.name })} onClick={() => setRenaming(preset.id)}><Pencil size={15} /></IconButton>
                    <IconButton size="sm" label={t('benchmark.preset.manage.delete', { name: preset.name })} onClick={() => setDeleting(preset)}><Trash2 size={15} /></IconButton>
                    <Button size="sm" variant="secondary" onClick={() => { onLoad(preset); onOpenChange(false) }}>{t('benchmark.preset.manage.load')}</Button>
                  </li>
                )
              })}
            </ul>
          )}
        </Sheet.Body>
        <ConfirmDialog
          open={deleting !== null}
          onOpenChange={(next) => { if (!next) setDeleting(null) }}
          title={t('benchmark.preset.manage.deleteTitle', { name: deleting?.name ?? '' })}
          confirmLabel={t('shell.delete')}
          tone="critical"
          busy={remove.isPending}
          onConfirm={() => deleting && remove.mutate(deleting.id, { onSuccess: () => setDeleting(null) })}
        >
          <p>{t('benchmark.preset.manage.deleteBody')}</p>
        </ConfirmDialog>
      </Sheet.Content>
    </Sheet.Root>
  )
}
