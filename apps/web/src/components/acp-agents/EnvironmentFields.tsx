import { Plus, RotateCcw, X } from 'lucide-react'
import { useState } from 'react'
import { acpSecretName, type AcpAgentDto, type AcpAgentKey, type Secret } from '@sillage/protocol'
import { isTypedSecret, otherUsers, variableRow, type VariableRow } from '../../lib/acp-agents'
import { fieldAttributes } from '../../lib/field-kind'
import { useTranslate } from '../../lib/i18n'
import { useSecretUsers, useSecrets } from '../../lib/secrets'
import { Button, IconButton, InfoHint, Select, ValueInput, cx, inputClass } from '../ui'

/** A reference is the whole value, or there is none: the server refuses anything else (`acpLaunchSchema`). */
const REFERENCE = String.raw`\{\{\s*secret\.[A-Za-z0-9_]+\s*\}\}`
const VALUE = `${REFERENCE}|(?!.*${REFERENCE}).*`

/** The variables of an agent. The value of a stored secret is never here: it is kept, or replaced. */
export function EnvironmentFields({ rows, onChange, agentKey, agent }: {
  rows: readonly VariableRow[]
  onChange: (rows: VariableRow[]) => void
  /** Whose secrets these are, once saved. */
  agentKey: AcpAgentKey
  /** The agent as it is stored, when it exists. */
  agent?: AcpAgentDto
}) {
  const t = useTranslate()
  const secrets = useSecrets(true).data?.secrets
  return (
    <div className="flex flex-col gap-2">
      <span className="flex items-center gap-1 text-sm font-medium text-ink-soft">
        {t('mcp.env.label')}
        <InfoHint label={t('mcp.env.label')} size={13}>{t('acp.env.hint')}</InfoHint>
      </span>
      {rows.map((row) => (
        <VariableFields key={row.id} row={row} secrets={secrets} agentKey={agentKey} agent={agent}
          onChange={(part) => onChange(rows.map((other) => (other.id === row.id ? { ...other, ...part } : other)))}
          onRemove={() => onChange(rows.filter((other) => other.id !== row.id))} />
      ))}
      <Button type="button" size="sm" variant="ghost" icon={<Plus size={14} />} className="self-start" onClick={() => onChange([...rows, variableRow()])}>
        {t('mcp.env.add')}
      </Button>
    </div>
  )
}

function VariableFields({ row, secrets, agentKey, agent, onChange, onRemove }: {
  row: VariableRow
  /** Undefined until the store answered: nothing is said missing before. */
  secrets: readonly Secret[] | undefined
  agentKey: AcpAgentKey
  agent?: AcpAgentDto
  onChange: (part: Partial<VariableRow>) => void
  onRemove: () => void
}) {
  const t = useTranslate()
  const usersOf = useSecretUsers()
  const [replacing, setReplacing] = useState(false)
  const name = row.name.trim()
  const typedSecret = isTypedSecret(row)
  const stored = secrets?.find((secret) => secret.name === row.secret)
  const missing = row.secret !== null && secrets !== undefined && !stored
  const typing = row.secret === null || missing || replacing
  const valueLabel = t(row.secret ? 'acp.env.newValue' : 'mcp.value.placeholder')
  const shared = stored && replacing ? otherUsers(usersOf(stored), stored.name, agent) : []

  const choose = (kind: string) => {
    setReplacing(false)
    const secret = kind.startsWith('secret:') ? kind.slice('secret:'.length) : null
    // What was typed stays while it is still typed here, and never follows into a stored secret.
    onChange({ secret, hidden: kind === 'new', value: secret || row.secret ? '' : row.value })
  }

  return (
    <div role="group" aria-label={name || undefined} className="flex flex-col gap-2 rounded-md border border-line p-2.5">
      <div className="flex items-center gap-2">
        <input {...fieldAttributes('code')} value={row.name} onChange={(event) => onChange({ name: event.target.value })}
          placeholder={t('mcp.env.name')} aria-label={t('mcp.env.name')} pattern="\s*[A-Za-z_][A-Za-z0-9_]*\s*" title={t('acp.env.nameRule')}
          // A line left empty is ignored; a value without a name would be lost without a word.
          required={row.value !== '' || row.secret !== null}
          className={cx(inputClass, 'flex-1 font-mono')} />
        <IconButton type="button" label={t('mcp.row.remove')} size="sm" onClick={onRemove}><X size={15} /></IconButton>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {/* The names of an agent's secrets all start alike: one is read to its end, on a line of its own on a phone. */}
        <Select className={cx('flex-1', row.secret ? 'min-w-56' : 'min-w-36')} placeholder={t('acp.env.kind')} value={row.secret ? `secret:${row.secret}` : typedSecret ? 'new' : 'plain'} onChange={choose}
          options={[
            { value: 'plain', label: t('acp.env.plain') },
            { value: 'new', label: t('acp.env.secret') },
            ...(row.secret && !stored ? [{ value: `secret:${row.secret}`, label: row.secret }] : []),
            ...(secrets ?? []).map((secret) => {
              const users = usersOf(secret)
              return { value: `secret:${secret.name}`, label: secret.name, ...(users.length > 0 && { hint: t('secrets.usedBy', { servers: users.join(', ') }) }) }
            }),
          ]} />
        {typing ? (
          <div className={cx('flex flex-1 items-center gap-2', row.secret ? 'min-w-48' : 'min-w-36')}>
            {/* One field whatever is typed: it hides its text as soon as it looks like a secret, without losing the focus. */}
            <ValueInput hidden={typedSecret || row.secret !== null} value={row.value} onValue={(value) => onChange({ value })}
              placeholder={valueLabel} aria-label={valueLabel} required={typedSecret || replacing} autoFocus={replacing}
              pattern={VALUE} title={t('acp.env.valueRule')} className="flex-1" />
            {stored ? (
              <IconButton type="button" label={t('mcpInstall.secret.keep')} size="sm" onClick={() => { setReplacing(false); onChange({ value: '' }) }}><RotateCcw size={14} /></IconButton>
            ) : null}
          </div>
        ) : stored ? (
          <div className="flex items-center gap-2">
            <span className="text-xs text-ink-faint">{t('acp.env.saved')}</span>
            <Button type="button" size="sm" variant="ghost" onClick={() => setReplacing(true)}>{t('mcpInstall.secret.replace')}</Button>
          </div>
        ) : null}
      </div>
      {typedSecret && name ? <p className="text-xs break-all text-ink-faint">{t('acp.env.savedAs', { name: acpSecretName(agentKey, name) })}</p> : null}
      {missing ? <p className="text-xs text-caution">{t('acp.env.missing')}</p> : null}
      {shared.length > 0 ? <p className="text-xs text-caution">{t('acp.env.shared', { users: shared.join(', ') })}</p> : null}
    </div>
  )
}
