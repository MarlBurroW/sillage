import { mcpPresetFor, withEffort, isPermissiveConfig, type AgentKind, type ApiScope, type ApiTokenDto, type CreatedApiTokenDto } from '@sillage/protocol'
import { BookOpen, Ellipsis, KeyRound, List, Plug, Plus, ShieldAlert, ShieldCheck, Terminal, Trash2, Unplug } from 'lucide-react'
import { useId, useState, type ReactNode } from 'react'
import { agentLabel } from '../../lib/agent-identities'
import { effortLabel, useAgentCapabilities } from '../../lib/agents'
import { TOKEN_AGENTS, impliedPolicyText, useApiTokens, useCreateApiToken, useDeleteApiToken, useRevokeApiToken } from '../../lib/api-tokens'
import { useAwaitedCount } from '../../lib/awaited-count'
import { formatDate, formatDateTime } from '../../lib/dates'
import { upperFirst } from '../../lib/format'
import { useTranslate, type MessageKey } from '../../lib/i18n'
import { useNow } from '../../lib/now'
import { useProjects } from '../../lib/projects'
import { McpPermissions, McpPermissionSummary } from '../McpPermissions'
import { AgentIcon } from '../AgentIcon'
import { ProjectSelector } from '../ProjectSelector'
import { AccountChoice } from '../chat/AccountChoice'
import { isSearchableModels } from '../chat/SettingsPanel'
import { ModelField } from '../schedule/GroupField'
import {
  CopyKey, Button, CheckBox, CodeBlock, ConfirmDialog, ContextMenuItem, ContextMenuSeparator, Field, FieldLabel, IconButton, IconLink, InfoHint, ListCard, ListCards, ListRow, Menu, MenuItem, MenuSeparator,
  NumberField, PageNotice, PageState, RowCause, Segmented, Select, Tabs, Tag, Tooltip, Unfold,
} from '../ui'
import * as Sheet from '../ui/Sheet'
import { Ago } from './Ago'
import {
  API_PERMISSION_MODES, DOCS, GROK_API_PERMISSION_MODES, GROK_PERMISSION_MODE_KEYS, PERMISSION_MODE_KEYS, SCOPES, SCOPE_HINT_KEYS, SCOPE_LABEL_KEYS,
  apiEndpoint, claudeCommandExample, codexTomlExample, launchesTasks, mcpEndpoint, mcpJsonExample, useChatGptMcp, useKeyForm, useKeyLimits, useKeyWindow, useKeyWindows,
} from './api-key-form'
import { KeyRules } from './KeyRules'
import { FormDialog, SettingsHeader } from './SettingsKit'
import { useSettingsTab } from './settings-tab'

const PARTS = ['keys', 'client'] as const
const DAY_MS = 24 * 60 * 60 * 1000
/** From when on a key that ends soon says it: time enough to make another one. */
const SOON_DAYS = 14

/** The keys that reach Sillage from outside, then what to put in the client that uses one. */
export function DeskApiKeys() {
  const t = useTranslate()
  const query = useApiTokens()
  const [part, setPart] = useSettingsTab(PARTS)
  const { adding, setAdding, created, setCreated } = useKeyWindows()
  const active = query.data?.filter((token) => token.revokedAt === null) ?? []
  const revoked = query.data?.filter((token) => token.revokedAt !== null) ?? []
  const count = useAwaitedCount('apiKeys', query.data && active.length)
  return (
    <>
      <SettingsHeader title={t('apiTokens.section.title')} description={t('apiTokens.section.description')} hint={t('apiTokens.banner')}
        primary={part === 'keys' && query.data?.length === 0 ? null : { icon: <Plus size={16} />, label: t('apiTokens.new'), onSelect: () => setAdding(true) }} />
      <Tabs label={t('apiTokens.section.title')} value={part} onChange={setPart} tabs={[
        { value: 'keys', label: t('apiKeys.tab.keys'), count },
        { value: 'client', label: t('apiKeys.tab.client') },
      ]}>
        <div data-api-settings="">
          {part === 'client' ? <Connect /> : (
            <PageState query={query} tall titled failed={t('apiKeys.loadError')} icon={<KeyRound size={22} />}
              empty={query.data?.length === 0 && {
                title: t('apiTokens.empty.title'), text: t('apiTokens.empty.description'),
                action: <Button size="sm" icon={<Plus size={16} />} onClick={() => setAdding(true)}>{t('apiTokens.new')}</Button>,
              }}>
              <ListCards>
                {active.length > 0 ? <ListCard title={t('apiTokens.existing.title')}>{active.map((token) => <KeyRow key={token.id} token={token} />)}</ListCard> : null}
                {revoked.length > 0 ? <ListCard title={t('apiKeys.revoked')}>{revoked.map((token) => <KeyRow key={token.id} token={token} />)}</ListCard> : null}
              </ListCards>
            </PageState>
          )}
        </div>
      </Tabs>
      {adding ? <NewKey onCreated={(token) => { setCreated(token); setAdding(false) }} onClose={() => setAdding(false)} /> : null}
      {created ? <NewSecret created={created} onClose={() => setCreated(null)} /> : null}
    </>
  )
}

/** What a key may do, in a few words: the whole of it stands behind the row's info icon. */
function useScopesInWords() {
  const t = useTranslate()
  return (scopes: ApiScope[]) => {
    const has = (scope: ApiScope) => scopes.includes(scope)
    const parts: MessageKey[] = []
    if (has('tasks:write')) parts.push(has('tasks:read') ? 'apiKeys.may.readDrive' : 'apiKeys.may.drive')
    else if (has('tasks:read')) parts.push('apiKeys.may.read')
    else if (has('projects:read')) parts.push('apiKeys.may.projects')
    if (has('projects:write')) parts.push('apiKeys.may.create')
    if (has('mcp')) parts.push('apiKeys.may.tools')
    const words = parts.map((part) => t(part)).join(', ')
    return upperFirst(words)
  }
}

function KeyRow({ token }: { token: ApiTokenDto }) {
  const t = useTranslate()
  const now = useNow(60_000)
  const projects = useProjects().data
  const words = useScopesInWords()
  const revoke = useRevokeApiToken()
  const remove = useDeleteApiToken()
  const [open, setOpen] = useKeyWindow(token)
  const close = () => setOpen(null)
  const revoked = token.revokedAt !== null
  const editable = !revoked && !token.unreadable
  const daysLeft = token.expiresAt === null ? null : Math.ceil((token.expiresAt - now) / DAY_MS)
  const soon = !revoked && daysLeft !== null && daysLeft <= SOON_DAYS
  const only = token.projectIds.length === 1 ? projects?.find((project) => project.id === token.projectIds[0])?.name : undefined
  const error = revoke.error ?? remove.error
  const actions = revoked ? null : (Item: typeof MenuItem | typeof ContextMenuItem, Line: typeof MenuSeparator | typeof ContextMenuSeparator) => <>
    {editable ? <><Item icon={<ShieldCheck size={16} />} onSelect={() => setOpen('edit')}>{t('apiTokens.edit.action')}</Item><Line /></> : null}
    <Item tone="critical" icon={<Unplug size={16} />} onSelect={() => setOpen('revoke')}>{t('apiTokens.action.revoke')}</Item>
  </>
  return (
    <>
      <ListRow
        icon={<KeyRound size={16} />}
        title={token.label}
        off={revoked}
        onClick={editable ? () => setOpen('edit') : undefined}
        tag={<>
          {token.projectIds.length > 0 ? <Tag>{only ?? t(token.projectIds.length > 1 ? 'apiKeys.projects.other' : 'apiKeys.projects.one', { count: token.projectIds.length })}</Tag> : null}
          {token.scopes.includes('tasks:autonomous') ? <Tooltip label={t('apiKeys.free')}><Tag tone="caution">{t('apiKeys.free.short')}</Tag></Tooltip> : null}
          {soon ? <Tooltip label={formatDateTime(token.expiresAt!)}><Tag tone={daysLeft > 0 ? 'caution' : 'critical'}>{daysLeft > 0 ? t(daysLeft > 1 ? 'apiKeys.soon.other' : 'apiKeys.soon.one', { count: daysLeft }) : t('apiKeys.expired')}</Tag></Tooltip> : null}
          {token.unreadable ? <Tag tone="caution">{t('apiTokens.unreadable')}</Tag> : null}
        </>}
        hintLabel={token.label}
        hint={<div className="flex flex-col gap-2">
          <p>{token.mcpPermissions ? <McpPermissionSummary permissions={token.mcpPermissions} /> : token.scopes.map((scope) => t(SCOPE_LABEL_KEYS[scope])).join(', ')}</p>
          <p>{token.projectIds.length === 0 ? t('apiTokens.projects.all') : token.projectIds.map((id) => projects?.find((project) => project.id === id)?.name ?? id).join(', ')}</p>
          {token.mcpPermissions && !token.mcpPermissions.includes('mcp:delegate') ? null : token.executionPolicy ? token.executionPolicy.agents.map((rule) => <p key={rule.agent}>
            <span className="font-medium">{agentLabel(rule.agent)}</span>{' : '}
            {[rule.models?.join(', ') ?? t('apiTokens.policy.allModels'), rule.efforts?.join(', ') ?? t('apiTokens.policy.allEfforts'), rule.maxBudgetUsd === null ? null : t('apiTokens.policy.cap', { value: rule.maxBudgetUsd })].filter(Boolean).join(', ')}
          </p>) : <p>{token.unreadable ? t('apiTokens.unreadable.hint') : impliedPolicyText(token.agent, t)}</p>}
        </div>}
        detail={<span className="truncate">
          {revoked ? t('apiKeys.revokedOn', { date: formatDate(token.revokedAt!) }) : <>
            {token.mcpPermissions ? t(`mcpConsent.${mcpPresetFor(token.mcpPermissions)}`) : words(token.scopes)}{', '}
            {token.lastUsedAt === null ? t('apiKeys.neverUsed') : <Ago at={token.lastUsedAt}>{(when) => t('apiKeys.used', { when })}</Ago>}
            {soon ? null : <>{', '}{token.expiresAt === null ? t('apiKeys.endless') : <Tooltip label={formatDateTime(token.expiresAt)}><span>{t('apiKeys.expires', { date: formatDate(token.expiresAt) })}</span></Tooltip>}</>}
          </>}
          {token.hint && <>{', '}<span className="font-mono">{t('apiTokens.hint', { hint: token.hint })}</span></>}
        </span>}
        menu={actions?.(ContextMenuItem, ContextMenuSeparator)}
        trailing={actions
          ? <Menu trigger={<IconButton size="sm" label={t('apiKeys.actions', { name: token.label })}><Ellipsis size={16} /></IconButton>}>{actions(MenuItem, MenuSeparator)}</Menu>
          : <IconButton size="sm" label={t('apiTokens.action.delete')} className="hover:text-critical" onClick={() => setOpen('delete')}><Trash2 size={16} /></IconButton>}
        below={error ? <RowCause live tone="critical">{error.message}</RowCause> : null} />
      {open === 'edit' ? <KeyLimits token={token} onClose={close} /> : null}
      <ConfirmDialog open={open === 'revoke'} onOpenChange={close} title={t('apiTokens.revoke.title', { label: token.label })} confirmLabel={t('apiTokens.action.revoke')} tone="critical" busy={revoke.isPending}
        onConfirm={() => revoke.mutate(token.id, { onSettled: close })}>{t('apiKeys.revoke.body')}</ConfirmDialog>
      <ConfirmDialog open={open === 'delete'} onOpenChange={close} title={t('apiTokens.delete.title', { label: token.label })} confirmLabel={t('apiTokens.action.delete')} tone="critical" busy={remove.isPending}
        onConfirm={() => remove.mutate(token.id, { onSettled: close })}>{t('apiTokens.delete.body')}</ConfirmDialog>
    </>
  )
}

/* ---- what a client needs ---- */

const CLIENTS = ['claude', 'codex', 'json'] as const
type Client = typeof CLIENTS[number]
const EXAMPLE: Record<Client, (token: string) => string> = { claude: claudeCommandExample, codex: codexTomlExample, json: mcpJsonExample }
const WHERE: Record<Client, MessageKey> = { claude: 'apiTokens.mcpGuide.example.claude', codex: 'apiTokens.mcpGuide.example.codex', json: 'apiTokens.mcpGuide.example.json' }

function ClientChoice({ value, onChange }: { value: Client; onChange: (client: Client) => void }) {
  const t = useTranslate()
  return <Segmented low tabs label={t('apiKeys.client')} value={value} onChange={onChange} options={CLIENTS.map((client) => ({ value: client, label: client === 'json' ? t('apiKeys.client.json') : agentLabel(client) }))} />
}

/** The three settings any client asks for, and how to know them under the names it gives them. */
function ConnectHelp() {
  const t = useTranslate()
  return (
    <div className="flex flex-col gap-2">
      <p>{t('apiTokens.mcpGuide.intro')}</p>
      <p><b className="font-medium">{t('apiTokens.mcpGuide.transport')}</b>{' : '}{t('apiTokens.mcpGuide.transport.value')}</p>
      <p><b className="font-medium">{t('apiTokens.mcpGuide.auth')}</b>{' : '}<span className="font-mono">Authorization: Bearer {t('apiTokens.mcpGuide.placeholder')}</span></p>
      <p>{t('apiTokens.mcpGuide.fields')}</p>
      <ul className="flex list-disc flex-col gap-1 pl-4">
        <li>{t('apiTokens.mcpGuide.fields.headers')}</li>
        <li>{t('apiTokens.mcpGuide.fields.bearer')}</li>
        <li>{t('apiTokens.mcpGuide.fields.env')}</li>
      </ul>
    </div>
  )
}

function Connect() {
  const t = useTranslate()
  const [client, setClient] = useState<Client>('claude')
  const chat = useChatGptMcp()
  return (
    <ListCards>
      <ListCard title={t('apiKeys.mcp')} hint={<ConnectHelp />} action={<ClientChoice value={client} onChange={setClient} />}>
        <Entry icon={<Plug size={16} />} title={t('apiTokens.surface.mcp.title')} endpoint={mcpEndpoint()} docs={DOCS.mcp}
          hint={<><p>{t('apiTokens.surface.mcp.description')}</p><p className="mt-2">{t('apiTokens.surface.mcp.scopes')}</p></>} />
        {chat && (chat.endpoint
          ? <Entry icon={<ShieldCheck size={16} />} title={t('mcpConsent.chat')} endpoint={chat.endpoint} hint={t('mcpConsent.help')} />
          : <ListRow icon={<ShieldCheck size={16} />} title={t('mcpConsent.chat')} detail={t('mcpConsent.setup')} hint={t('mcpConsent.configure')} />)}
        <li className="desk-long"><CodeBlock wrap code={EXAMPLE[client](t('apiTokens.mcpGuide.placeholder'))} label={t(WHERE[client])} /></li>
      </ListCard>
      <ListCard title={t('apiKeys.scripts')}>
        <Entry icon={<Terminal size={16} />} title={t('apiTokens.surface.api.title')} endpoint={apiEndpoint()} docs={DOCS.api}
          hint={<><p>{t('apiTokens.surface.api.description')}</p><p className="mt-2">{t('apiTokens.surface.api.scopes')}</p></>} />
        <Entry icon={<List size={16} />} title={t('apiTokens.catalog')} endpoint={`${apiEndpoint()}/tools`} hint={t('apiKeys.catalog.hint')} />
      </ListCard>
    </ListCards>
  )
}

/** One of Sillage's entry points: its address to copy, and its documentation. */
function Entry({ icon, title, hint, endpoint, docs }: { icon: ReactNode; title: string; hint: ReactNode; endpoint: string; docs?: string }) {
  const t = useTranslate()
  return (
    <ListRow icon={icon} title={title} hint={hint} detail={<span className="truncate font-mono" data-selectable="">{endpoint}</span>} trailing={<>
      {docs ? <IconLink size="sm" to={docs} target="_blank" rel="noreferrer" label={t('apiTokens.surface.docs')}><BookOpen size={16} /></IconLink> : null}
      <CopyKey text={endpoint} label={t('apiKeys.copyAddress')} />
    </>} />
  )
}

/* ---- the windows ---- */

/**
 * Secrets appear only here, once: the token because only its hash is stored, the webhook's because
 * nothing has a reason to show it again. The window holds the page until its own button closes it.
 */
function NewSecret({ created, onClose }: { created: CreatedApiTokenDto; onClose: () => void }) {
  const t = useTranslate()
  const [client, setClient] = useState<Client>('claude')
  return (
    <FormDialog open onOpenChange={(open) => { if (!open) onClose() }} title={t('apiTokens.secret.title')} width="parts" sticky
      footer={<Sheet.Footer><Button onClick={onClose}>{t('apiTokens.secret.dismiss')}</Button></Sheet.Footer>}>
      <PageNotice box tone="caution">{t('apiTokens.secret.once')}</PageNotice>
      <div>
        <FieldLabel>{t('apiTokens.secret.token')}</FieldLabel>
        <CodeBlock wrap code={created.secret} label={t('apiTokens.secret.token')} />
      </div>
      {created.token.webhookUrl ? (
        <div>
          <FieldLabel hint={t('apiKeys.webhookSecret.hint')}>{t('apiTokens.secret.webhook')}</FieldLabel>
          <CodeBlock wrap code={created.webhookSecret} label={t('apiTokens.secret.webhook')} />
        </div>
      ) : null}
      <div>
        <FieldLabel hint={<ConnectHelp />} action={<ClientChoice value={client} onChange={setClient} />}>{t('apiKeys.connectWith')}</FieldLabel>
        <CodeBlock wrap code={EXAMPLE[client](created.secret)} label={t(WHERE[client])} />
      </div>
    </FormDialog>
  )
}

/** Two columns: what reads faces what writes, and what goes without asking comes last. */
const READING_FIRST = [...SCOPES.filter((scope) => scope !== 'tasks:autonomous'), ...SCOPES.filter((scope) => scope === 'tasks:autonomous')]

/** What the server would refuse, told before it is asked. */
const NO_CLI = { text: 'apiTokens.policy.selectCli' } as const

/** Mounted only while open, so that each opening starts from the defaults. */
function NewKey({ onCreated, onClose }: { onCreated: (created: CreatedApiTokenDto) => void; onClose: () => void }) {
  const t = useTranslate()
  const projects = useProjects().data ?? []
  const create = useCreateApiToken()
  const form = useKeyForm((input) => create.mutate(input, { onSuccess: onCreated }))
  const { scopes, toggleScope, projectMode, projectIds, policy, rule } = form
  const runs = launchesTasks(scopes)
  const free = isPermissiveConfig(form.config)
  const scopesId = useId()
  return (
    <FormDialog open onOpenChange={(open) => { if (!open) onClose() }} title={t('apiTokens.create.title')} width="parts" submitLabel={t('apiKeys.create')} busy={create.isPending} onSubmit={form.submit}
      missing={!form.label.trim() ? { text: t('apiKeys.missing.name'), field: 'key-name' }
        : scopes.length === 0 ? { text: t('apiKeys.missing.scope'), field: scopesId }
          : projectMode === 'selected' && projectIds.length === 0 ? { text: t('apiTokens.projects.required') }
            : policy.agents.length === 0 ? { text: t(NO_CLI.text) }
              : free && !scopes.includes('tasks:autonomous') ? { text: t('apiKeys.missing.free'), field: scopesId } : null}>
      <div className="grid grid-cols-2 gap-4">
        <Field name="key-name" label={t('apiTokens.label.label')} explain={t('apiTokens.label.hint')} placeholder={t('apiKeys.name.example')} value={form.label} maxLength={100} autoFocus onChange={(event) => form.setLabel(event.target.value)} />
        <Select label={t('apiTokens.lifetime.label')} value={form.lifetime} onChange={form.setLifetime} options={[
          { value: 'none', label: t('apiTokens.lifetime.none') },
          { value: '30', label: t('apiTokens.lifetime.days', { days: 30 }) },
          { value: '90', label: t('apiTokens.lifetime.days', { days: 90 }) },
          { value: '365', label: t('apiTokens.lifetime.days', { days: 365 }) },
        ]} />
      </div>
      <div role="group" aria-label={t('apiTokens.scopes.label')}>
        <FieldLabel>{t('apiTokens.scopes.label')}</FieldLabel>
        <div className="grid grid-cols-2 gap-x-4">
          {READING_FIRST.map((scope, index) => (
            <span key={scope} className="flex min-w-0 items-center">
              <CheckBox id={index === 0 ? scopesId : undefined} checked={scopes.includes(scope)} onChange={() => toggleScope(scope)}>{t(SCOPE_LABEL_KEYS[scope])}</CheckBox>
              <InfoHint label={t(SCOPE_LABEL_KEYS[scope])}>{t(SCOPE_HINT_KEYS[scope])}<code className="mt-1 block font-mono">{scope}</code></InfoHint>
            </span>
          ))}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-4">
        <div className={projectMode === 'all' ? 'col-span-2' : undefined}>
          <Select label={t('apiTokens.projects.access')} value={projectMode} onChange={form.setProjectMode}
            options={[{ value: 'all', label: t('apiTokens.projects.all') }, { value: 'selected', label: t('apiTokens.projects.selected') }]} />
        </div>
        {projectMode === 'selected' ? <ProjectSelector multiple label={t('apiTokens.projects.label')} value={projectIds} onChange={form.setProjectIds} options={projects.map((project) => ({ value: project.id, label: project.name, project }))} /> : null}
      </div>
      <KeyRules value={policy} onChange={form.changePolicy} />
      <Unfold label={t('apiKeys.more')}>
        {!runs || policy.agents.length === 0 ? <RowCause tone="info">{t(runs ? NO_CLI.text : 'apiKeys.more.none')}</RowCause> : (
          <div className="flex flex-col gap-4 pt-1">
            <div className="grid grid-cols-2 gap-4">
              <Defaults agent={form.agent} agents={form.rules} onAgent={form.pickAgent}
                model={form.model} onModel={form.pickModel} effort={form.effort} onEffort={form.setEffort}
                models={[...(rule?.models ? [] : ['']), ...form.models.map((entry) => entry.value), ...(rule?.models ?? []).filter((value) => !form.models.some((entry) => entry.value === value))]}
                modelName={(value) => form.models.find((entry) => entry.value === value)?.displayName}
                efforts={[...(rule?.efforts ? [] : ['']), ...form.efforts.map((entry) => entry.value), ...(rule?.efforts ?? []).filter((value) => !form.efforts.some((entry) => entry.value === value))]}
                effortName={(value) => { const effort = form.efforts.find((entry) => entry.value === value); return effort && effortLabel(t, effort) }} />
              {form.agent === 'claude' ? (
                <Select label={t('apiTokens.permission.label')} explain={t('apiKeys.permission.hint')} value={form.permissionMode} onChange={form.pickPermission}
                  options={API_PERMISSION_MODES.map((mode) => ({ value: mode, label: t(PERMISSION_MODE_KEYS[mode]), hint: t(`${PERMISSION_MODE_KEYS[mode]}.hint` as MessageKey) }))} />
              ) : form.agent === 'antigravity' ? (
                <Select label={t('apiTokens.permission.label')} explain={t('apiKeys.permission.hint')} value={form.google.permissionMode} onChange={form.pickGooglePermission} options={[
                  { value: 'default', label: t('composer.permission.manual'), hint: t('composer.permission.manual.hint') },
                  { value: 'auto_edit', label: t('composer.permission.acceptEdits'), hint: t('composer.permission.acceptEdits.hint') },
                  { value: 'yolo', label: t('composer.permission.bypass'), hint: t('composer.permission.bypass.hint') },
                ]} />
              ) : form.agent === 'grok' ? (
                <Select label={t('apiTokens.permission.label')} explain={t('apiKeys.permission.hint')} value={form.grokPermissionMode} onChange={form.pickGrokPermission}
                  options={GROK_API_PERMISSION_MODES.map((mode) => ({ value: mode, label: t(GROK_PERMISSION_MODE_KEYS[mode].label), hint: t(GROK_PERMISSION_MODE_KEYS[mode].hint) }))} />
              ) : null}
              {policy.agents.map((entry) => <Budget key={entry.agent} agent={entry.agent} value={entry.maxBudgetUsd}
                onChange={(maxBudgetUsd) => form.changePolicy({ agents: policy.agents.map((other) => other.agent === entry.agent ? { ...other, maxBudgetUsd } : other) })} />)}
              <Field label={t('apiTokens.webhook.label')} explain={t('apiTokens.webhook.hint')} type="url" placeholder="https://" value={form.webhookUrl} onChange={(event) => form.setWebhookUrl(event.target.value)} />
            </div>
            {form.agent === 'antigravity' ? <AccountChoice config={form.google} enabled onChange={(next) => { if (next.agent === 'antigravity') form.setGoogle(next) }} /> : null}
            {free ? <RowCause icon={<ShieldAlert size={14} aria-hidden="true" className="text-caution" />}>{t('apiKeys.free')} {t('apiKeys.free.ticked', { scope: t('apiTokens.scopeLabel.autonomous') })}</RowCause> : null}
          </div>
        )}
      </Unfold>
      {create.error ? <PageNotice box tone="critical">{create.error.message}</PageNotice> : null}
    </FormDialog>
  )
}

/** The CLI's own default, which a key says with no value: a `Select` takes an empty one for nothing chosen. */
const OWN = ' own'

/** With what a session starts when the client does not say: the CLI, its model, its effort. */
function Defaults({ agent, agents, onAgent, model, models, modelName, onModel, effort, efforts, effortName, onEffort }: {
  agent: AgentKind
  agents: AgentKind[]
  onAgent: (agent: AgentKind) => void
  model: string
  /** Those it may take; empty for the CLI's own. */
  models: string[]
  modelName: (value: string) => string | undefined
  onModel: (model: string) => void
  effort: string
  efforts: string[]
  effortName: (value: string) => string | undefined
  onEffort: (effort: string) => void
}) {
  const t = useTranslate()
  const named = (values: string[], name: (value: string) => string | undefined, own: MessageKey) =>
    [...new Set(values)].map((value) => ({ value: value || OWN, label: value === '' ? t(own) : name(value) ?? value }))
  const group = { key: 'model', label: t('apiTokens.model.label'), value: model || OWN, options: named(models, modelName, 'apiTokens.model.default'), onChange: (value: string) => onModel(value === OWN ? '' : value) }
  return <>
    <Select label={t('apiTokens.agent.label')} explain={t('apiTokens.defaults.hint')} value={agent} onChange={onAgent}
      options={[...new Set<AgentKind>([...TOKEN_AGENTS, ...agents])].filter((kind) => agents.includes(kind)).map((kind) => ({ value: kind, label: agentLabel(kind), icon: <AgentIcon agent={kind} size={16} /> }))} />
    {isSearchableModels(group) ? <div><FieldLabel>{group.label}</FieldLabel><ModelField group={group} /></div>
      : <Select label={group.label} value={group.value} onChange={group.onChange} options={group.options} />}
    {efforts.some((value) => value !== '') ? <Select label={t('apiTokens.effort.label')} value={effort || OWN} onChange={(value) => onEffort(value === OWN ? '' : value)} options={named(efforts, effortName, 'apiTokens.effort.default')} /> : null}
  </>
}

/** A dollar cap only for a CLI that enforces one: the server refuses it for the others. */
function Budget({ agent, value, onChange }: { agent: AgentKind; value: number | null; onChange: (value: number | null) => void }) {
  const t = useTranslate()
  if (!useAgentCapabilities(agent).budgetCap) return null
  return (
    <div>
      <FieldLabel hint={t('apiTokens.policy.budgetHint')}>{t('apiTokens.policy.budget')}</FieldLabel>
      <NumberField label={t('apiTokens.policy.budget')} value={value} onChange={onChange} optional min={0.01} step={0.01} unit="$" placeholder={t('apiKeys.budget.none')} className="w-full" />
    </div>
  )
}

/** The limits of a key that exists: they hold from its next call on, and its secret stays the same. */
function KeyLimits({ token, onClose }: { token: ApiTokenDto; onClose: () => void }) {
  const t = useTranslate()
  const { update, permissions, setPermissions, delegate, policy, changePolicy, config, setConfig, pickAgent, rule, models, modelValues, efforts, effortValues, effort, submit } = useKeyLimits(token, onClose)
  return (
    <FormDialog open onOpenChange={(open) => { if (!open) onClose() }} title={t('apiKeys.edit.title', { name: token.label })} hint={t('apiTokens.edit.hint')} width="parts"
      submitLabel={t('apiTokens.edit.save')} busy={update.isPending} onSubmit={submit} missing={permissions?.length === 0 ? { text: t('mcpConsent.required') } : delegate && policy.agents.length === 0 ? { text: t(NO_CLI.text) } : null}>
      {permissions && <McpPermissions value={permissions} onChange={setPermissions} disabled={update.isPending} />}
      {delegate && <KeyRules value={policy} onChange={changePolicy} builtinsOnly={!!permissions} />}
      {!delegate || policy.agents.length === 0 ? null : (
        <div className="grid grid-cols-2 gap-4">
          <Defaults agent={config.agent} agents={policy.agents.map((entry) => entry.agent)} onAgent={pickAgent}
            model={config.model} onModel={(model) => setConfig({ ...config, model })} modelName={(value) => models.find((entry) => entry.value === value)?.displayName}
            models={[...(rule?.models ? [] : ['']), ...modelValues, ...(config.model ? [config.model] : [])]}
            effort={effort} onEffort={(value) => setConfig(withEffort(config, value))}
            effortName={(value) => effortLabel(t, efforts.find((entry) => entry.value === value) ?? { value, label: value, hint: null })}
            efforts={[...(!rule?.efforts && config.agent !== 'claude' ? [''] : []), ...effortValues, ...(effort ? [effort] : [])]} />
          {policy.agents.map((entry) => <Budget key={entry.agent} agent={entry.agent} value={entry.maxBudgetUsd}
            onChange={(maxBudgetUsd) => changePolicy({ agents: policy.agents.map((other) => other.agent === entry.agent ? { ...other, maxBudgetUsd } : other) })} />)}
        </div>
      )}
      {update.error ? <PageNotice box tone="critical">{update.error.message}</PageNotice> : null}
    </FormDialog>
  )
}
