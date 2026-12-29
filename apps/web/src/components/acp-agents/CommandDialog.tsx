import { RefreshCw } from 'lucide-react'
import { useRef, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { cliSettingsPath, type AcpAgentDto, type AcpAgentKey, type AcpRemovedAgentDto } from '@sillage/protocol'
import {
  NEW_LAUNCH, nextAgentKey, useAcpAgents, useSaveAcpAgent, useTestAcpAgent, variableRows, variablesOf,
  type AcpAgentTarget, type AcpDefinition, type VariableRow,
} from '../../lib/acp-agents'
import { ApiRequestError } from '../../lib/api'
import { useCarriedState } from '../../lib/carried-state'
import { useTranslate } from '../../lib/i18n'
import { usePhoneLayout } from '../../lib/viewport'
import { RowList, fromValues, toEditedValues, type Row } from '../mcp/McpServerForm'
import { FormDialog } from '../settings/SettingsKit'
import { Banner, Button, Field, FieldLabel, RowCause, cx } from '../ui'
import * as Sheet from '../ui/Sheet'
import { CheckResult } from './CheckResult'
import { EnvironmentFields } from './EnvironmentFields'

/** Refusals said beside what they are about; the others at the end of the form. */
const PLACES: Record<string, 'command' | 'environment'> = {
  agent_secret_in_args: 'command',
  agent_command_unsupported: 'command',
  agent_secret_in_clear: 'environment',
}

/** What was asked may answer below what is on screen. Out of the component: a new function would run at each render. */
const reveal = (node: HTMLElement | null) => node?.scrollIntoView({ block: 'nearest' })
const Revealed = ({ children }: { children: ReactNode }) => <div ref={reveal} className="scroll-mb-4">{children}</div>

/**
 * The definition of an agent launched by a command: a new one, `agent` to edit it, or `removed` to
 * bring one back, which starts empty since its definition was erased. Mounted per opening. An agent
 * of the registry has its command from there: only what is added to it is edited here.
 */
export function CommandDialog({ agent, removed, onClose }: { agent?: AcpAgentDto; removed?: AcpRemovedAgentDto; onClose: () => void }) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const navigate = useNavigate()
  const { data: list } = useAcpAgents()
  const save = useSaveAcpAgent()
  const check = useTestAcpAgent()
  const former = agent?.launch ?? NEW_LAUNCH
  const installed = agent?.source === 'registry'
  const given = agent?.install?.current?.args ?? []
  // Together: the rows of one are told apart by the identities of the other.
  const whose = agent?.key ?? removed?.key ?? 'new'
  const [storedArgs] = useCarriedState(`acp.args:${whose}`, () => fromValues(former.args))
  const [form, setForm] = useCarriedState<{ name: string; command: string; args: Row[]; variables: VariableRow[] }>(`acp.form:${whose}`, () => ({
    name: agent?.name ?? removed?.name ?? '', command: former.command, args: storedArgs, variables: variableRows(former.env),
  }))
  // Read at once, where `isPending` waits for the next render: a double click would add two agents.
  const sending = useRef(false)

  const target: AcpAgentTarget = agent ? { to: 'edit', key: agent.key } : removed ? { to: 'restore', key: removed.key } : { to: 'add', asNew: false }
  const keyOf = (to: AcpAgentTarget): AcpAgentKey => (to.to === 'add' ? nextAgentKey(form.name, list) : to.key)
  const definitionFor = (to: AcpAgentTarget): AcpDefinition => {
    const { env, ...typed } = variablesOf(form.variables, keyOf(to))
    // What this form does not show goes back as it was: the definition is replaced as a whole.
    const launch = { ...former, command: form.command.trim(), args: toEditedValues(form.args, storedArgs), env }
    return { name: form.name.trim(), launch, ...typed }
  }

  const change = (part: Partial<typeof form>) => {
    // What is on its way is what stays on screen.
    if (sending.current) return
    setForm((current) => ({ ...current, ...part }))
    // An answer about what the form no longer says.
    save.reset()
    check.reset()
  }
  const submit = (to: AcpAgentTarget, definition = definitionFor(to)) => {
    if (sending.current) return
    sending.current = true
    check.reset()
    save.mutate({ target: to, definition }, {
      onSettled: () => { sending.current = false },
      onSuccess: ({ key }) => {
        onClose()
        if (!agent) void navigate(cliSettingsPath(key))
      },
    })
  }
  const test = () => {
    if (sending.current) return
    save.reset()
    const { launch, secrets } = definitionFor(target)
    check.mutate({ launch, secrets })
  }

  const error = save.error ?? check.error
  const refusal = error instanceof ApiRequestError ? error : null
  const place = refusal ? PLACES[refusal.code] : undefined
  // Two of them are questions: what they say it is about, and the buttons that answer.
  const restorable = refusal?.code === 'agent_restorable' ? refusal.params : null
  const taken = refusal?.code === 'agent_secret_exists' ? refusal.params : null
  const about = restorable ? t('acp.list.uses', restorable) : taken?.usedBy ? t('secrets.usedBy', { servers: taken.usedBy }) : null
  const said = error ? (
    <Revealed>
      {phone ? <Banner tone={restorable || taken ? 'caution' : 'critical'}>
        {error.message}
        {about ? <span className="mt-1 block text-xs">{about}</span> : null}
      </Banner> : <RowCause live tone={restorable || taken ? 'caution' : 'critical'}>
        {error.message}
        {about ? <span className="block text-xs text-ink-faint">{about}</span> : null}
      </RowCause>}
    </Revealed>
  ) : null

  // Said at the left of the foot, where a phone lets the browser point at the field.
  const missing = phone ? null : !form.name.trim() ? { text: t('acp.form.missing.name'), field: 'agent-name' } : !installed && !form.command.trim() ? { text: t('acp.form.missing.command'), field: 'agent-command' } : null

  const answers = () => {
    if (restorable) {
      const key = restorable.key as AcpAgentKey
      return <>
        <Button type="button" size="sm" variant="ghost" onClick={() => submit({ to: 'add', asNew: true })}>{t('acp.form.asNew')}</Button>
        <Button type="button" size="sm" onClick={() => submit({ to: 'restore', key })}>{t('acp.list.restore')}</Button>
      </>
    }
    if (taken && save.variables) {
      const { target: to, definition } = save.variables
      const replaceSecrets = [...definition.replaceSecrets, ...String(taken.names).split(', ')]
      return <Button type="button" size="sm" onClick={() => submit(to, { ...definition, replaceSecrets })}>{t('acp.form.replaceSecret')}</Button>
    }
    return <Button type="submit" size="sm" busy={save.isPending} disabled={Boolean(missing)}>{t(agent ? 'common.save' : removed ? 'acp.list.restore' : 'acp.form.add.action')}</Button>
  }

  return (
    <FormDialog
      open
      onOpenChange={onClose}
      title={agent ? t('acp.form.edit', { agent: agent.name }) : removed ? t('acp.form.restore', { agent: removed.name }) : t('acp.form.add')}
      hint={<>{t(installed ? 'acp.form.registry.hint' : 'acp.form.hint')}{removed ? <><br /><br />{t('acp.form.restore.hint')}</> : null}</>}
      busy={save.isPending}
      onSubmit={() => submit(target)}
      footer={
        <Sheet.Footer className={phone ? 'flex-wrap' : undefined} missing={missing}>
          {/* Its two answers take the whole line; an installed program is checked once saved. */}
          {restorable || installed ? null : (
            <Button type="button" size="sm" variant={phone ? 'secondary' : 'ghost'} className={phone ? 'mr-auto' : cx('-order-1 -ml-3', !missing && 'mr-auto')} icon={<RefreshCw size={phone ? 14 : 16} />} busy={check.isPending} disabled={save.isPending || Boolean(missing)}
              onClick={(event) => { if (event.currentTarget.form?.reportValidity()) test() }}>
              {t('acp.check.action')}
            </Button>
          )}
          <Button type="button" size="sm" variant="ghost" disabled={save.isPending} onClick={onClose}>{t('common.cancel')}</Button>
          {answers()}
        </Sheet.Footer>
      }
    >
      <Field name="agent-name" label={t('mcp.name.label')} value={form.name} onChange={(event) => change({ name: event.target.value })}
        pattern=".*\S.*" title={t('acp.form.blank')} maxLength={60} autoFocus={!agent && !removed} required />
      {installed ? null : (
        <Field name="agent-command" label={t('mcp.command.label')} value={form.command} onChange={(event) => change({ command: event.target.value })}
          pattern=".*\S.*" title={t('acp.form.blank')} kind="code" autoFocus={Boolean(removed)} required />
      )}
      {given.length > 0 ? (
        <div className="flex flex-col gap-1.5">
          {phone ? <span className="text-sm font-medium text-ink-soft">{t('acp.form.registry.args')}</span> : <FieldLabel>{t('acp.form.registry.args')}</FieldLabel>}
          <span className="font-mono text-sm break-all text-ink-faint">{given.join(' ')}</span>
        </div>
      ) : null}
      <RowList label={t(installed ? 'acp.launch.added' : 'mcp.args.label')} addLabel={t('mcp.args.add')} valuePlaceholder={t('mcp.args.placeholder')} rows={form.args} onChange={(args) => change({ args })} />
      {place === 'command' ? said : null}
      <EnvironmentFields rows={form.variables} onChange={(variables) => change({ variables })} agentKey={keyOf(target)} agent={agent} />
      {place === 'environment' ? said : null}
      {check.data ? <Revealed><CheckResult check={check.data} /></Revealed> : null}
      {place ? null : said}
    </FormDialog>
  )
}
