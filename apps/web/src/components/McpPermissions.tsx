import { MCP_PERMISSION_GROUPS, MCP_PRESETS, missingMcpPermissions, mcpPresetFor, type McpPermission, type McpPreset } from '@sillage/protocol'
import { useState } from 'react'
import { useTranslate, type MessageKey } from '../lib/i18n'
import { CheckBox, InfoHint, Select } from './ui'

const PRESETS = ['observer', 'manager', 'developer', 'custom'] as const
const GROUPS = [
  ['mcpConsent.project', MCP_PERMISSION_GROUPS.project],
  ['sessions.section.title', MCP_PERMISSION_GROUPS.sessions],
  ['project.settings.title', MCP_PERMISSION_GROUPS.settings],
] as const
const DETAILS = {
  observer: 'mcpConsent.detail.observer',
  manager: 'mcpConsent.detail.manager',
  developer: 'mcpConsent.detail.developer',
} as const satisfies Record<McpPreset, MessageKey>
const LABELS = {
  'mcp:context': 'mcpConsent.context',
  'mcp:board:read': 'mcpConsent.boardRead',
  'mcp:board:create': 'mcpConsent.boardCreate',
  'mcp:board:write': 'mcpConsent.boardWrite',
  'mcp:delegate': 'mcpConsent.delegate',
  'mcp:history': 'mcpConsent.history',
  'mcp:history:project': 'mcpConsent.projectHistory',
  'mcp:control': 'mcpConsent.control',
  'mcp:approve': 'mcpConsent.approve',
  'mcp:autonomous': 'apiTokens.scopeLabel.autonomous',
  'mcp:memory:write': 'mcpConsent.memoryWrite',
  'mcp:instructions:write': 'mcpConsent.instructionsWrite',
  'mcp:schedules': 'mcpConsent.schedules',
} as const satisfies Record<McpPermission, MessageKey>

export function McpPermissionSummary({ permissions }: { permissions: McpPermission[] }) {
  const t = useTranslate()
  return <>{permissions.map((item) => t(LABELS[item])).join(' · ')}</>
}

/** The OAuth handoff and the owner’s key editor offer the same presets and the same individual choices. */
export function McpPermissions({ value, onChange, disabled }: {
  value: McpPermission[]
  onChange: (permissions: McpPermission[]) => void
  disabled: boolean
}) {
  const t = useTranslate()
  const [custom, setCustom] = useState(false)
  const preset = custom ? 'custom' : mcpPresetFor(value)
  const pick = (choice: McpPreset | 'custom') => {
    setCustom(choice === 'custom')
    if (choice !== 'custom') onChange(MCP_PRESETS[choice])
  }
  const toggle = (item: McpPermission, checked: boolean) => {
    const next = checked ? [...value, item] : value.filter((other) => other !== item)
    // Removing access must also remove dependent powers. Never re-enable them implicitly.
    if (item !== 'mcp:autonomous') setCustom(true)
    onChange(next.filter((other) => !missingMcpPermissions(other, next).length))
  }
  const choice = (item: McpPermission) => {
    const missing = missingMcpPermissions(item, value)
    const label = t(LABELS[item])
    return <div key={item} className="flex items-center gap-2 border-b border-line last:border-0">
      <CheckBox className="min-h-11 flex-1 py-2" checked={value.includes(item)} disabled={missing.length > 0}
        onChange={(on) => toggle(item, on)}>{label}</CheckBox>
      {missing.length > 0 && <InfoHint label={label}>{t('mcpConsent.depends', { permissions: missing.map((key) => t(LABELS[key])).join(', ') })}</InfoHint>}
    </div>
  }
  return <div className="flex min-w-0 flex-col gap-2 [--sg-line-strong:var(--sg-ink-faint)]">
    <Select label={t('mcpConsent.preset')} value={preset} onChange={pick} disabled={disabled}
      options={PRESETS.map((key) => ({ value: key, label: t(`mcpConsent.${key}`) }))} />
    {preset === 'custom' ? (
      <>
        {GROUPS.map(([title, items]) => <fieldset key={title} disabled={disabled} className="mt-2 min-w-0">
          <legend className="font-medium">{t(title)}</legend>
          {items.map(choice)}
        </fieldset>)}
        {!value.length && <p role="status" className="mt-1 text-ink-soft">{t('mcpConsent.required')}</p>}
      </>
    ) : <p role="status" className="text-sm text-ink-soft">{t(DETAILS[preset])}</p>}
    {value.includes('mcp:delegate') && <div className="flex items-center gap-2">
      <CheckBox className="min-h-11 flex-1 py-2" checked={value.includes('mcp:autonomous')} disabled={disabled}
        onChange={(on) => toggle('mcp:autonomous', on)}>{t(LABELS['mcp:autonomous'])}</CheckBox>
      <InfoHint label={t(LABELS['mcp:autonomous'])}>{t('apiTokens.scope.tasks:autonomous')}</InfoHint>
    </div>}
  </div>
}
