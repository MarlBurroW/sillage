import { ChevronDown, ShieldAlert } from 'lucide-react'
import { useRef } from 'react'
import { SettingsSurface, type SettingGroup } from '../chat/ComposerSettings'
import { isSearchableModels, RefreshButton, SettingOptions, SettingsBody, SettingsHeading } from '../chat/SettingsPanel'
import { SelfSaved, type SelfSave } from '../settings/SettingsKit'
import { FieldRow, RowBelow, RowCause, Select } from '../ui'
import { cautionOf } from './setting-order'

/**
 * Settings category as a select, matching account defaults. A long model catalog gets the
 * composer's searchable list instead: a dropdown cannot hold a gateway's hundreds of models.
 */
export function GroupField({ group }: { group: SettingGroup }) {
  const selected = group.options.find((option) => option.value === group.value)
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      {isSearchableModels(group) ? (
        <>
          <span className="text-sm font-medium text-ink-soft">{group.label}</span>
          <ModelField group={group} />
        </>
      ) : (
        <Select label={group.label} value={group.value} options={group.options} onChange={group.onChange} />
      )}
      {selected?.tone === 'caution' ? (
        <p className="flex items-start gap-1.5 text-xs sg-notice sg-notice-caution sg-notice-message">
          <ShieldAlert size={13} className="mt-0.5 shrink-0" />
          <span>{selected.hint}</span>
        </p>
      ) : null}
    </div>
  )
}

/** Its control alone, where the line already says its name. */
export function GroupControl({ group }: { group: SettingGroup }) {
  return isSearchableModels(group) ? <ModelField group={group} /> : <Select value={group.value} options={group.options} onChange={group.onChange} />
}

/**
 * The same category as a line of a card, on larger screens, with what a value that removes a
 * safeguard means under it for as long as it stands. `save` where it is kept as soon as it is
 * chosen, with the words for a refusal.
 */
export function SettingLine({ group, save, refused }: { group: SettingGroup; save?: SelfSave; refused?: string }) {
  const caution = cautionOf(group)
  return (
    <>
      <FieldRow icon={group.icon} label={group.label} status={save ? <SelfSaved save={save} /> : undefined}><GroupControl group={group} /></FieldRow>
      {save?.isError ? <RowBelow><RowCause live tone="critical">{refused}</RowCause></RowBelow> : null}
      {caution ? <RowBelow><RowCause>{caution}</RowCause></RowBelow> : null}
    </>
  )
}

/**
 * The model, chosen in the composer's own panel: search, provider sections and recent models.
 * Styled like `Select` so it sits among the other fields.
 */
export function ModelField({ group, disabled = false }: { group: SettingGroup; disabled?: boolean }) {
  // The panel returns focus to a composer when there is one; forms have none.
  const noComposer = useRef<HTMLTextAreaElement>(null)
  const selected = group.options.find((option) => option.value === group.value && !option.shortcut)
  const trigger = (
    <button type="button" disabled={disabled} aria-label={`${group.label} · ${selected?.label ?? group.value}`} data-select=""
      className="group tap-target flex w-full min-w-0 items-center gap-2 rounded-md border border-line bg-sunken px-3 text-left text-sm text-ink transition-colors hover:border-line-strong disabled:pointer-events-none disabled:opacity-45 data-[state=open]:border-accent">
      <span className="min-w-0 flex-1 truncate">
        {selected?.label ?? group.value}
        {selected?.group ? <span className="text-ink-faint"> · {selected.group}</span> : null}
      </span>
      <ChevronDown size={16} className="shrink-0 text-ink-faint transition-transform group-data-[state=open]:rotate-180" />
    </button>
  )
  return (
    <SettingsSurface label={group.label} trigger={trigger} inputRef={noComposer} disabled={disabled} quick side="bottom">
      {(close) => (
        <>
          <SettingsHeading title={group.label} onClose={() => close()}
            action={group.refresh ? <RefreshButton group={group} refresh={group.refresh} /> : null} />
          <SettingsBody>
            <SettingOptions group={group} dense onPick={(value) => { group.onChange(value); close() }} />
          </SettingsBody>
        </>
      )}
    </SettingsSurface>
  )
}
