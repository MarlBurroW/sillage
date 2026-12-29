import { Bookmark, BookmarkCheck, BookmarkPlus, FlaskConical, Settings2 } from 'lucide-react'
import type { BenchmarkDto, BenchmarkPresetDto } from '@sillage/protocol'
import { useTranslate } from '../../lib/i18n'
import { usePhoneLayout } from '../../lib/viewport'
import { Menu, MenuItem, MenuLabel, MenuSeparator, ScreenButton } from '../ui'
import { presetSummary } from './PresetDialogs'

/** Recent benchmarks offered as starting lineups: enough to find last week's, short enough for a phone. */
const RECENT_BENCHMARKS = 5

export interface PresetChoices {
  all: BenchmarkPresetDto[] | undefined
  benchmarks: BenchmarkDto[] | undefined
  /** Preset the form was loaded from, and whether the form changed since. */
  loaded: { name: string; modified: boolean } | null
  /** Why the form cannot be written to a preset right now (an invalid run setting); null when it can. */
  updateBlocked: string | null
  load: (preset: BenchmarkPresetDto) => void
  loadBenchmark: (benchmark: BenchmarkDto) => void
  onSaveAs: () => void
  update: () => void
  onManage: () => void
}

/**
 * Where a lineup comes from and goes to: saved presets, the lineups of recent benchmarks, and
 * saving or updating a preset. Loading replaces the lineup at once; the form offers to undo it.
 */
export function PresetItems({ all: presets, benchmarks, loaded, updateBlocked, load: onLoadPreset, loadBenchmark: onLoadBenchmark, onSaveAs, update: onUpdate, onManage }: PresetChoices) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const size = phone ? 14 : 16
  const says = (variants: number, repetitions: number) => presetSummary(t, variants, repetitions, phone ? undefined : ', ')
  const recent = (benchmarks ?? []).slice(0, RECENT_BENCHMARKS)
  return <>
    <MenuLabel>{t('benchmark.preset.saved')}</MenuLabel>
    {presets?.length ? presets.map((preset) => (
      <MenuItem key={preset.id} icon={<Bookmark size={size} />} onSelect={() => onLoadPreset(preset)}>
        <span className="flex min-w-0 flex-col">
          <span className="truncate">{preset.name}</span>
          <span className="text-xs text-ink-faint">{says(preset.variants.length, preset.repetitions)}</span>
        </span>
      </MenuItem>
    )) : <p className="max-w-64 px-2.5 pb-2 text-xs text-ink-faint roomy:px-2">{t('benchmark.preset.none')}</p>}
    {recent.length ? <>
      <MenuSeparator />
      <MenuLabel>{t('benchmark.preset.recent')}</MenuLabel>
      {recent.map((benchmark) => (
        <MenuItem key={benchmark.id} icon={<FlaskConical size={size} />} onSelect={() => onLoadBenchmark(benchmark)}>
          <span className="flex min-w-0 flex-col">
            <span className="max-w-64 truncate">{benchmark.name}</span>
            <span className="text-xs text-ink-faint">{says(benchmark.variants.length, benchmark.repetitions)}</span>
          </span>
        </MenuItem>
      ))}
    </> : null}
    <MenuSeparator />
    <MenuItem icon={<BookmarkPlus size={size} />} onSelect={onSaveAs}>{t('benchmark.preset.saveAs')}</MenuItem>
    {loaded?.modified ? <>
      <MenuItem icon={<BookmarkCheck size={size} />} disabled={updateBlocked !== null} onSelect={onUpdate}>{t('benchmark.preset.update', { name: loaded.name })}</MenuItem>
      {updateBlocked ? <p className="max-w-64 px-2.5 pb-1.5 text-xs sg-notice sg-notice-caution sg-notice-message">{updateBlocked}</p> : null}
    </> : null}
    <MenuItem icon={<Settings2 size={size} />} disabled={!presets?.length} onSelect={onManage}>{t('benchmark.preset.manage')}</MenuItem>
  </>
}

/** The same behind the key of a phone's head. */
export function PresetsMenu(choices: PresetChoices) {
  const t = useTranslate()
  return (
    <Menu align="end" scrollable trigger={<ScreenButton label={t('benchmark.preset.menu')} data-presets-menu>{choices.loaded ? <BookmarkCheck className="text-accent" /> : <Bookmark />}</ScreenButton>}>
      <PresetItems {...choices} />
    </Menu>
  )
}
