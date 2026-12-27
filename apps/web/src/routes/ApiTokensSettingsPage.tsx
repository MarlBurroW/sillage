import { ProjectSelector } from '../components/ProjectSelector'
import { BookOpen, Check, Copy, KeyRound, List, Pencil, Plug, Plus, Terminal, Trash2, Unplug } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import {
  DEFAULT_ANTIGRAVITY_CONFIG,
  DEFAULT_CLAUDE_CONFIG,
  DEFAULT_GROK_CONFIG,
  apiScopeSchema,
  defaultConfigFor,
  isPermissiveConfig,
  withEffort,
  type AgentConfig,
  type ApiExecutionPolicy,
  type CreatedApiTokenDto,
  type AgentKind,
  type AntigravityConfig,
  type ApiScope,
  type ApiTokenDto,
} from '@sillage/protocol'
import {
  Badge,
  Banner,
  Button,
  ConfirmDialog,
  EmptyState,
  Field,
  IconButton,
  InfoHint,
  Select,
  cx,
} from '../components/ui'
import * as Sheet from '../components/ui/Sheet'
import { Tooltip } from '../components/ui/Tooltip'
import { FormDialog, HeaderAction, SettingsGroup, SettingsHeader, SettingsRow } from '../components/settings/SettingsKit'
import { ApiTokenPermissionsEditor } from '../components/ApiTokenPermissionsEditor'
import { ApiExecutionPolicyEditor, unrestrictedAgent } from '../components/ApiExecutionPolicyEditor'
import { AccountChoice } from '../components/chat/AccountChoice'
import { AgentIcon } from '../components/AgentIcon'
import { agentLabel } from '../lib/agent-identities'
import { ApiRequestError } from '../lib/api'
import { useAgentModels, effortLabel, effortsFor, useConversationAgent } from '../lib/agents'
import {
  TOKEN_AGENTS,
  impliedPolicyText,
  useApiTokens,
  useCreateApiToken,
  useDeleteApiToken,
  useRevokeApiToken,
} from '../lib/api-tokens'
import { copyText } from '../lib/clipboard'
import { formatDateTime } from '../lib/dates'
import { useTranslate, type MessageKey } from '../lib/i18n'
import { useProjects } from '../lib/projects'

/** One set of keys and permissions, with two equivalent transports. */

const SCOPES = apiScopeSchema.options

/** What each scope allows, in plain language: the name alone does not explain the limits of `tasks:write`. */
const SCOPE_HINT_KEYS: Record<ApiScope, MessageKey> = {
  'projects:read': 'apiTokens.scope.projects:read',
  'projects:write': 'apiTokens.scope.projects:write',
  'tasks:read': 'apiTokens.scope.tasks:read',
  'tasks:write': 'apiTokens.scope.tasks:write',
  'tasks:autonomous': 'apiTokens.scope.tasks:autonomous',
  mcp: 'apiTokens.scope.mcp',
}

const SCOPE_LABEL_KEYS: Record<ApiScope, MessageKey> = {
  'projects:read': 'apiTokens.scopeLabel.projectsRead',
  'projects:write': 'apiTokens.scopeLabel.projectsWrite',
  'tasks:read': 'apiTokens.scopeLabel.tasksRead',
  'tasks:write': 'apiTokens.scopeLabel.tasksWrite',
  'tasks:autonomous': 'apiTokens.scopeLabel.autonomous',
  mcp: 'apiTokens.scopeLabel.tools',
}

/**
 * Token permission modes that retain a CLI safeguard. `bypassPermissions` is deliberately
 * absent: it belongs to the phase-3 `tasks:autonomous` scope, not an ordinary form option.
 */
const API_PERMISSION_MODES = ['manual', 'auto', 'acceptEdits', 'dontAsk', 'bypassPermissions'] as const
type ApiPermissionMode = (typeof API_PERMISSION_MODES)[number]
const PERMISSION_MODE_KEYS = {
  manual: 'composer.permission.manual',
  auto: 'composer.permission.auto',
  acceptEdits: 'composer.permission.acceptEdits',
  dontAsk: 'composer.permission.dontAsk',
  bypassPermissions: 'composer.permission.bypass',
} as const
/**
 * Grok modes configurable on a token: plan mode makes no sense for tasks nobody reviews before
 * execution. “Ask” reuses Claude's label.
 */
const GROK_API_PERMISSION_MODES = ['default', 'auto', 'bypassPermissions'] as const
type GrokApiPermissionMode = (typeof GROK_API_PERMISSION_MODES)[number]
const GROK_PERMISSION_MODE_KEYS = {
  default: { label: 'composer.permission.manual', hint: 'composer.permission.manual.hint' },
  auto: { label: 'composer.permission.auto', hint: 'composer.grokPermission.auto.hint' },
  bypassPermissions: { label: 'composer.permission.bypass', hint: 'composer.permission.bypass.hint' },
} as const

/** Token purpose determines initially selected scopes and displayed fields. */
const DEFAULT_SCOPES: ApiScope[] = ['projects:read', 'tasks:read', 'tasks:write', 'mcp']

/** Both task operations and project tools can launch sessions. */
const launchesTasks = (scopes: ApiScope[]) => scopes.includes('mcp') || scopes.includes('tasks:write')

/** Public documentation readable without signing into the instance. */
const DOCS = {
  api: 'https://github.com/MarlBurroW/sillage/blob/main/docs/api.md',
  mcp: 'https://github.com/MarlBurroW/sillage/blob/main/docs/mcp.md',
}

/**
 * Addresses users copy elsewhere: those used to view the UI, which their tools will also reach.
 */
const apiEndpoint = () => `${window.location.origin}/api/v1`
const mcpEndpoint = () => `${window.location.origin}/api/v1/mcp`

/**
 * MCP client configuration examples. Special cases of the guide's three inputs (transport,
 * address, header): MCP is a standard, and every streamable HTTP client configures the same
 * information under different field names. Probed formats: Codex 0.162.1 `http_headers` (`codex
 * mcp get --json`), and `claude mcp add --header`.
 */
const mcpJsonExample = (token: string) =>
  JSON.stringify(
    { mcpServers: { sillage: { type: 'http', url: mcpEndpoint(), headers: { Authorization: `Bearer ${token}` } } } },
    null,
    2,
  )
const codexTomlExample = (token: string) =>
  `[mcp_servers.sillage]\nurl = "${mcpEndpoint()}"\nhttp_headers = { "Authorization" = "Bearer ${token}" }`
const claudeCommandExample = (token: string) =>
  `claude mcp add --transport http sillage ${mcpEndpoint()} --header "Authorization: Bearer ${token}"`

/** Suggested lifetimes in days. `none` keeps the token valid until revoked. */
const LIFETIMES = { none: null, '30': 30, '90': 90, '365': 365 } as const
type LifetimeChoice = keyof typeof LIFETIMES
const DAY_MS = 24 * 60 * 60 * 1000

const errorOf = (error: unknown): string | null =>
  error instanceof ApiRequestError ? error.message : null

export function ApiTokensSettingsPage() {
  const t = useTranslate()
  const { data: tokens } = useApiTokens()
  const [adding, setAdding] = useState(false)
  const [created, setCreated] = useState<CreatedApiTokenDto | null>(null)
  const [guide, setGuide] = useState(false)

  const active = tokens?.filter((token) => token.revokedAt === null) ?? []
  const revoked = tokens?.filter((token) => token.revokedAt !== null) ?? []
  return (
    <div className="flex min-w-0 flex-col gap-4" data-api-settings>
      <SettingsHeader
        title={t('apiTokens.section.title')}
        description={t('apiTokens.section.description')}
        hint={t('apiTokens.banner')}
        action={<HeaderAction icon={<Plus size={15} />} label={t('apiTokens.new')} onClick={() => { setCreated(null); setAdding(true) }} />}
      />
      {active.length ? (
        <SettingsGroup title={t('apiTokens.existing.title')} count={active.length}>
          {active.map((token) => <TokenRow key={token.id} token={token} />)}
        </SettingsGroup>
      ) : <EmptyState icon={<KeyRound size={22} />} title={t('apiTokens.empty.title')} description={t('apiTokens.empty.description')} />}
      {revoked.length ? (
        <SettingsGroup title={t('apiTokens.revokedList', { count: revoked.length })}>
          {revoked.map((token) => <TokenRow key={token.id} token={token} />)}
        </SettingsGroup>
      ) : null}
      {/*
       * Sillage's two entry points: what each exposes and its address. Addresses are copyable
       * because they go into another tool's configuration, where a typo would cause an unhelpful
       * error.
       */}
      <SettingsGroup title={t('apiTokens.connect')}>
        <SurfaceRow icon={<Terminal size={16} />} title={t('apiTokens.surface.api.title')}
          hint={<><p>{t('apiTokens.surface.api.description')}</p><p className="mt-2">{t('apiTokens.surface.api.scopes')}</p></>}
          endpoint={apiEndpoint()} docs={DOCS.api} />
        <SurfaceRow icon={<List size={16} />} title={t('apiTokens.catalog')} endpoint={`${apiEndpoint()}/tools`} />
        <SurfaceRow icon={<Plug size={16} />} title={t('apiTokens.surface.mcp.title')}
          hint={<><p>{t('apiTokens.surface.mcp.description')}</p><p className="mt-2">{t('apiTokens.surface.mcp.scopes')}</p></>}
          endpoint={mcpEndpoint()} docs={DOCS.mcp}>
          <Button size="sm" variant="secondary" onClick={() => setGuide(true)}>{t('apiTokens.mcpGuide.toggle')}</Button>
        </SurfaceRow>
      </SettingsGroup>

      {adding ? <CreateTokenDialog onCreated={(token) => { setCreated(token); setAdding(false) }} onClose={() => setAdding(false)} /> : null}
      {created ? <SecretReveal created={created} onDismiss={() => setCreated(null)} /> : null}
      <FormDialog open={guide} onOpenChange={setGuide} title={t('apiTokens.mcpGuide.toggle')} footer={null}>
        <McpConnectGuide token={null} />
      </FormDialog>
    </div>
  )
}

/** One of Sillage's entry points: its address to copy, and its documentation. */
function SurfaceRow({
  icon,
  title,
  hint,
  endpoint,
  docs,
  children,
}: {
  icon: ReactNode
  title: string
  hint?: ReactNode
  endpoint: string
  docs?: string
  /** Additional help for using this entry point, before the copy button. */
  children?: ReactNode
}) {
  const t = useTranslate()
  return (
    <SettingsRow icon={icon} title={title} hint={hint} detail={<span className="font-mono">{endpoint}</span>}>
      {children}
      <CopyButton value={endpoint} label={t('apiTokens.surface.endpoint')} />
      {docs ? (
        <Tooltip label={t('apiTokens.surface.docs')}>
          <a
            href={docs}
            target="_blank"
            rel="noreferrer"
            aria-label={t('apiTokens.surface.docs')}
            className="inline-flex size-11 shrink-0 items-center justify-center rounded-md text-ink-faint transition-colors hover:bg-surface-high hover:text-ink"
          >
            <BookOpen size={15} />
          </a>
        </Tooltip>
      ) : null}
    </SettingsRow>
  )
}

/** Copies a value that is already on screen; the tooltip names what is copied. */
function CopyButton({ value, label }: { value: string; label: string }) {
  const t = useTranslate()
  const [copied, setCopied] = useState(false)
  return (
    <IconButton label={copied ? t('apiTokens.secret.copied') : `${t('apiTokens.secret.copy')} · ${label}`}
      onClick={() => void copyText(value).then((done) => { if (done) setCopied(true) })}>
      {copied ? <Check size={15} /> : <Copy size={15} />}
    </IconButton>
  )
}

/**
 * Secrets appear only here, once.
 *
 * The token because only its hash is stored; the webhook secret because the screen has no
 * reason to reveal it again. A window that holds the page until it is closed, rather than a
 * subtle banner users could lose on their first navigation.
 */
function SecretReveal({
  created,
  onDismiss,
}: {
  created: CreatedApiTokenDto
  onDismiss: () => void
}) {
  const t = useTranslate()

  return (
    <FormDialog
      open
      onOpenChange={(open) => { if (!open) onDismiss() }}
      title={t('apiTokens.secret.title')}
      sticky
      footer={(
        <Sheet.Footer>
          <Button size="sm" onClick={onDismiss}>{t('apiTokens.secret.dismiss')}</Button>
        </Sheet.Footer>
      )}
    >
      <Banner tone="caution">{t('apiTokens.secret.once')}</Banner>
      <CopyableValue label={t('apiTokens.secret.token')} value={created.secret} />
      {created.token.webhookUrl ? (
        <CopyableValue
          label={t('apiTokens.secret.webhook')}
          value={created.webhookSecret}
        />
      ) : null}
      {/*
       * Immediately after token creation is the only time the guide can include it:
       * afterwards it no longer exists in cleartext anywhere.
       */}
      <details open><summary className="cursor-pointer text-sm font-medium">{t('apiTokens.mcpGuide.toggle')}</summary><div className="pt-3"><McpConnectGuide token={created.secret} /></div></details>
    </FormDialog>
  )
}

/**
 * Connecting any MCP client to Sillage.
 *
 * MCP is a standard: all clients need transport, address and authentication under varying
 * names. The guide provides these first, then explains how to recognize them in a form, where
 * users make mistakes. Collapsed examples follow as special cases. Without a token, they
 * contain a replacement placeholder.
 */
function McpConnectGuide({ token }: { token: string | null }) {
  const t = useTranslate()
  const value = token ?? t('apiTokens.mcpGuide.placeholder')
  const examples: { label: string; value: string }[] = [
    { label: t('apiTokens.mcpGuide.example.json'), value: mcpJsonExample(value) },
    { label: t('apiTokens.mcpGuide.example.codex'), value: codexTomlExample(value) },
    { label: t('apiTokens.mcpGuide.example.claude'), value: claudeCommandExample(value) },
  ]
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-ink-soft">{t('apiTokens.mcpGuide.intro')}</p>
      <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-[auto_1fr]">
        <dt className="font-medium text-ink">{t('apiTokens.mcpGuide.transport')}</dt>
        <dd className="text-ink-soft">{t('apiTokens.mcpGuide.transport.value')}</dd>
        <dt className="font-medium text-ink">{t('apiTokens.mcpGuide.url')}</dt>
        <dd className="min-w-0">
          <code className="break-all font-mono text-xs text-ink">{mcpEndpoint()}</code>
        </dd>
        <dt className="font-medium text-ink">{t('apiTokens.mcpGuide.auth')}</dt>
        <dd className="min-w-0">
          <code className="break-all font-mono text-xs text-ink">Authorization: Bearer {value}</code>
        </dd>
      </dl>

      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-medium text-ink">{t('apiTokens.mcpGuide.fields')}</span>
        <ul className="flex list-disc flex-col gap-1 pl-5 text-sm text-ink-soft">
          <li>{t('apiTokens.mcpGuide.fields.headers')}</li>
          <li>{t('apiTokens.mcpGuide.fields.bearer')}</li>
          <li>{t('apiTokens.mcpGuide.fields.env')}</li>
        </ul>
      </div>

      <details className="rounded-md border border-line px-3 py-2">
        <summary className="cursor-pointer text-sm font-medium text-ink-soft">
          {t('apiTokens.mcpGuide.examples')}
        </summary>
        <div className="flex flex-col gap-3 pt-3">
          {examples.map((example) => (
            <CopyableValue key={example.label} label={example.label} value={example.value} multiline />
          ))}
        </div>
      </details>
    </div>
  )
}

function CopyableValue({
  label,
  value,
  multiline = false,
}: {
  label: string
  value: string
  /** Multiline commands retain line breaks; secrets wrap wherever possible. */
  multiline?: boolean
}) {
  const t = useTranslate()
  const [copied, setCopied] = useState(false)

  const copy = async () => {
    if (!(await copyText(value))) return
    setCopied(true)
  }

  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs font-medium text-ink-soft">{label}</span>
      <div className="flex items-center gap-2">
        <code
          className={cx(
            'min-w-0 flex-1 break-all rounded-md bg-sunken px-3 py-2 font-mono text-xs text-ink',
            multiline && 'whitespace-pre-wrap',
          )}
        >
          {value}
        </code>
        <Button
          size="sm"
          icon={copied ? <Check size={15} /> : <Copy size={15} />}
          onClick={() => void copy()}
        >
          {copied ? t('apiTokens.secret.copied') : t('apiTokens.secret.copy')}
        </Button>
      </div>
    </div>
  )
}

/** Mounted only while open, so each opening starts from the defaults. */
function CreateTokenDialog({
  onCreated,
  onClose,
}: {
  onCreated: (created: CreatedApiTokenDto) => void
  onClose: () => void
}) {
  const t = useTranslate()
  const { data: projects } = useProjects()
  const createToken = useCreateApiToken()

  const [policy, setPolicy] = useState<ApiExecutionPolicy>({ agents: [unrestrictedAgent('claude')] })
  const [label, setLabel] = useState('')
  const [agent, setAgent] = useState<AgentKind>('claude')
  const [model, setModel] = useState('')
  const [effort, setEffort] = useState('')
  const [scopes, setScopes] = useState<ApiScope[]>(DEFAULT_SCOPES)
  const [projectIds, setProjectIds] = useState<string[]>([])
  const [projectMode, setProjectMode] = useState<'all' | 'selected'>('all')
  const [lifetime, setLifetime] = useState<LifetimeChoice>('none')
  const [webhookUrl, setWebhookUrl] = useState('')
  const [permissionMode, setPermissionMode] = useState<ApiPermissionMode>('manual')
  const [grokPermissionMode, setGrokPermissionMode] = useState<GrokApiPermissionMode>('default')

  const [google, setGoogle] = useState<AntigravityConfig>(DEFAULT_ANTIGRAVITY_CONFIG)
  const { usable } = useConversationAgent(agent)
  const { data: catalog } = useAgentModels(agent, usable, agent === 'antigravity' ? google.account : null)
  const rules = policy.agents.map((entry) => entry.agent)
  const rule = policy.agents.find((entry) => entry.agent === agent)
  const models = (catalog?.models ?? []).filter((entry) => !rule?.models || rule.models.includes(entry.value))
  const efforts = effortsFor(models, model).filter((entry) => !rule?.efforts || rule.efforts.includes(entry.value))
  const validPolicy = policy.agents.length > 0 && policy.agents.every((entry) => entry.models?.length !== 0 && entry.efforts?.length !== 0)
  const changePolicy = (next: ApiExecutionPolicy) => {
    setPolicy(next)
    const nextAgent = next.agents.find((entry) => entry.agent === agent) ?? next.agents[0]
    if (!nextAgent) return
    if (nextAgent.agent !== agent) chooseAgent(nextAgent.agent)
    if (nextAgent.models && !nextAgent.models.includes(model)) setModel(nextAgent.models[0] ?? '')
    if (nextAgent.efforts && !nextAgent.efforts.includes(effort)) setEffort(nextAgent.efforts[0] ?? '')
  }

  const toggle = <T,>(list: T[], value: T): T[] =>
    list.includes(value) ? list.filter((entry) => entry !== value) : [...list, value]

  /**
   * Allowing everything requires the dedicated scope: selecting it by hand would be easy to forget,
   * and the server would reject the whole form. The rule is the server's own (`isPermissiveConfig`).
   */
  const grantAutonomyIfNeeded = (next: AgentConfig) => {
    if (isPermissiveConfig(next) && !scopes.includes('tasks:autonomous')) setScopes([...scopes, 'tasks:autonomous'])
  }

  /** A CLI whose defaults already ask nothing brings the scope with it, as a mode chosen by hand does. */
  const chooseAgent = (next: AgentKind) => {
    setAgent(next)
    grantAutonomyIfNeeded(defaultConfigFor(next))
  }

  const submit = () => {
    // Send a complete configuration built from CLI defaults: the form exposes only
    // what a caller might change; everything else retains its known value.
    let config: AgentConfig = { ...(agent === 'antigravity' ? google : defaultConfigFor(agent)), model }
    if (effort) config = withEffort(config, effort)
    if (config.agent === 'claude') config = { ...config, permissionMode }
    if (config.agent === 'grok') config = { ...config, permissionMode: grokPermissionMode }

    const days = LIFETIMES[lifetime]
    createToken.mutate(
      {
        label: label.trim(),
        scopes,
        projectIds: projectMode === 'all' ? [] : projectIds,
        executionPolicy: policy,
        agent,
        config,
        expiresAt: days === null ? null : Date.now() + days * DAY_MS,
        // Hidden without task scopes: values entered before deselection must not be sent.
        webhookUrl: (launchesTasks(scopes) && webhookUrl.trim()) || null,
      },
      { onSuccess: onCreated },
    )
  }

  return (
    <FormDialog
      open
      onOpenChange={(open) => { if (!open) onClose() }}
      title={t('apiTokens.create.title')}
      submitLabel={createToken.isPending ? t('apiTokens.create.pending') : t('apiTokens.create.action')}
      busy={createToken.isPending}
      submitDisabled={scopes.length === 0 || !validPolicy || (projectMode === 'selected' && projectIds.length === 0)}
      onSubmit={submit}
    >
          <div className="grid items-start gap-4 sm:grid-cols-[2fr_1fr]">
          <Field
            label={t('apiTokens.label.label')}
            hint={t('apiTokens.label.hint')}
            value={label}
            onChange={(event) => setLabel(event.target.value)}
            autoFocus
            required
          />

          <Select
            label={t('apiTokens.lifetime.label')}
            value={lifetime}
            onChange={setLifetime}
            options={[
              { value: 'none', label: t('apiTokens.lifetime.none') },
              { value: '30', label: t('apiTokens.lifetime.days', { days: 30 }) },
              { value: '90', label: t('apiTokens.lifetime.days', { days: 90 }) },
              { value: '365', label: t('apiTokens.lifetime.days', { days: 365 }) },
            ]}
          />

          </div>

          <fieldset className="flex flex-col gap-1.5">
            <legend className="mb-1.5 text-sm font-medium text-ink-soft">
              {t('apiTokens.scopes.label')}
            </legend>
            {/*
             * One row per scope, explaining access: `tasks:write` alone does not say whether
             * stopping tasks is allowed.
             */}
            <div className="grid gap-2">
              {SCOPES.map((scope) => (
                <label
                  key={scope}
                  className={cx(
                    'flex cursor-pointer items-start gap-2.5 rounded-md border px-3 py-2 text-sm text-ink transition-colors',
                    'has-checked:border-accent has-checked:bg-accent-wash',
                    'border-line hover:border-line-strong',
                  )}
                >
                  <input
                    type="checkbox"
                    checked={scopes.includes(scope)}
                    onChange={() => setScopes(toggle(scopes, scope))}
                    className="mt-0.5 size-4 shrink-0 accent-accent"
                  />
                  <span className="min-w-0">
                    <span className="font-medium">{t(SCOPE_LABEL_KEYS[scope])}</span>
                    <span className="block text-xs text-ink-faint">{t(SCOPE_HINT_KEYS[scope])}</span>
                    <code className="mt-1 block font-mono text-[0.625rem] text-ink-faint">{scope}</code>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          <ApiExecutionPolicyEditor value={policy} onChange={changePolicy} />
          {launchesTasks(scopes) ? (
            <fieldset className="min-w-0 space-y-4 border-t border-line pt-4">
              <legend className="flex items-center gap-0.5 pt-4 text-sm font-semibold">
                {t('apiTokens.defaults.title')}
                <InfoHint label={t('apiTokens.defaults.title')} size={13}>{t('apiTokens.defaults.hint')}</InfoHint>
              </legend>
              {/* Two columns at most: the window is narrower than the page the form used to fill. */}
              <div className="grid gap-4 sm:grid-cols-2">
                <Select
                  label={t('apiTokens.agent.label')}
                  value={agent}
                  onChange={(value) => {
                    chooseAgent(value)
                    const next = policy.agents.find((entry) => entry.agent === value)
                    setModel(next?.models?.[0] ?? '')
                    setEffort(next?.efforts?.[0] ?? '')
                  }}
                  options={[...new Set<AgentKind>([...TOKEN_AGENTS, ...rules])].filter((kind) => rules.includes(kind)).map((kind) => ({
                    value: kind,
                    label: agentLabel(kind),
                    icon: <AgentIcon agent={kind} size={13} />,
                  }))}
                />
                <Select
                  label={t('apiTokens.model.label')}
                  value={model}
                  onChange={(value) => {
                    setModel(value)
                    setEffort(rule?.efforts?.[0] ?? '')
                  }}
                  placeholder={t('apiTokens.model.default')}
                  options={[
                    ...(!rule?.models ? [{ value: '', label: t('apiTokens.model.default') }] : []),
                    ...models.map((entry) => ({ value: entry.value, label: entry.displayName })),
                    ...(rule?.models?.filter((value) => !models.some((entry) => entry.value === value)).map((value) => ({ value, label: value })) ?? []),
                  ]}
                />
                <Select
                  label={t('apiTokens.effort.label')}
                  value={effort}
                  onChange={setEffort}
                  placeholder={t('apiTokens.effort.default')}
                  disabled={efforts.length === 0 && !rule?.efforts?.length}
                  options={[
                    ...(!rule?.efforts ? [{ value: '', label: t('apiTokens.effort.default') }] : []),
                    ...efforts.map((entry) => ({ value: entry.value, label: effortLabel(t, entry) })),
                    ...(rule?.efforts?.filter((value) => !efforts.some((entry) => entry.value === value)).map((value) => ({ value, label: value })) ?? []),
                  ]}
                />
              </div>

              {agent === 'claude' ? (
                <Select
                  label={t('apiTokens.permission.label')}
                  value={permissionMode}
                  onChange={(mode) => {
                    setPermissionMode(mode)
                    grantAutonomyIfNeeded({ ...DEFAULT_CLAUDE_CONFIG, permissionMode: mode })
                  }}
                  className="sm:max-w-xs"
                  options={API_PERMISSION_MODES.map((mode) => ({
                    value: mode,
                    label: t(PERMISSION_MODE_KEYS[mode]),
                    hint: t(`${PERMISSION_MODE_KEYS[mode]}.hint` as Parameters<typeof t>[0]),
                  }))}
                />
              ) : null}
              {agent === 'antigravity' ? <>
                <AccountChoice config={google} enabled onChange={(next) => { if (next.agent === 'antigravity') setGoogle(next) }} />
                <Select
                  label={t('apiTokens.permission.label')}
                  value={google.permissionMode}
                  onChange={(mode) => {
                    const next = { ...google, permissionMode: mode }
                    setGoogle(next)
                    grantAutonomyIfNeeded(next)
                  }}
                  options={[
                    { value: 'default', label: t('composer.permission.manual'), hint: t('composer.permission.manual.hint') },
                    { value: 'auto_edit', label: t('composer.permission.acceptEdits'), hint: t('composer.permission.acceptEdits.hint') },
                    { value: 'yolo', label: t('composer.permission.bypass'), hint: t('composer.permission.bypass.hint') },
                  ]}
                />
              </> : null}
              {agent === 'grok' ? (
                <Select
                  label={t('apiTokens.permission.label')}
                  value={grokPermissionMode}
                  onChange={(mode) => {
                    setGrokPermissionMode(mode)
                    // `auto` and `bypassPermissions` retain no human in the loop.
                    grantAutonomyIfNeeded({ ...DEFAULT_GROK_CONFIG, permissionMode: mode })
                  }}
                  className="sm:max-w-xs"
                  options={GROK_API_PERMISSION_MODES.map((mode) => ({
                    value: mode,
                    label: t(GROK_PERMISSION_MODE_KEYS[mode].label),
                    hint: t(GROK_PERMISSION_MODE_KEYS[mode].hint),
                  }))}
                />
              ) : null}

              <details><summary className="cursor-pointer text-sm text-ink-soft">{t('apiTokens.webhook.label')}</summary><div className="mt-3">
              <Field
                label={t('apiTokens.webhook.label')}
                hint={t('apiTokens.webhook.hint')}
                type="url"
                placeholder="https://..."
                value={webhookUrl}
                onChange={(event) => setWebhookUrl(event.target.value)}
              /></div></details>
            </fieldset>
          ) : null}

          <fieldset className="flex flex-col gap-1.5">
            <legend className="text-sm font-medium text-ink-soft">
              {t('apiTokens.projects.label')}
            </legend>
            <Select label={t('apiTokens.projects.access')} value={projectMode} onChange={setProjectMode}
              options={[{ value: 'all', label: t('apiTokens.projects.all') }, { value: 'selected', label: t('apiTokens.projects.selected') }]} />
            {projectMode === 'selected' ? <>
            <ProjectSelector multiple label={t('apiTokens.projects.label')} value={projectIds} onChange={setProjectIds}
              options={(projects ?? []).map(project => ({ value: project.id, label: project.name, project }))} />
            {projectIds.length === 0 ? <p role="alert" className="text-xs sg-notice sg-notice-critical sg-notice-message">{t('apiTokens.projects.required')}</p> : null}
            </> : null}
          </fieldset>

          {errorOf(createToken.error) ? <Banner>{errorOf(createToken.error)}</Banner> : null}
    </FormDialog>
  )
}

function TokenRow({ token }: { token: ApiTokenDto }) {
  const t = useTranslate()
  const revoke = useRevokeApiToken()
  const remove = useDeleteApiToken()
  const [confirming, setConfirming] = useState<'revoke' | 'delete' | null>(null)
  const revoked = token.revokedAt !== null
  const [editing, setEditing] = useState(false)

  return (
    <SettingsRow
      icon={<KeyRound size={16} />}
      title={<>
        <span className="truncate">{token.label}</span>
        <code className="font-mono text-xs font-normal text-ink-faint">{t('apiTokens.hint', { hint: token.hint })}</code>
        {revoked ? <Badge tone="critical">{t('apiTokens.revoked')}</Badge> : null}
        {token.unreadable ? <Badge tone="caution">{t('apiTokens.unreadable')}</Badge> : null}
      </>}
      hintLabel={token.label}
      // What the key may do, behind the info icon: the row keeps to who uses it and when.
      hint={<div className="flex flex-col gap-2">
        <p>{token.scopes.map((scope) => t(SCOPE_LABEL_KEYS[scope])).join(', ')}</p>
        {token.executionPolicy ? token.executionPolicy.agents.map((rule) => <p key={rule.agent}>
          <span className="font-medium">{agentLabel(rule.agent)}</span>
          {' · '}{rule.models?.join(', ') ?? t('apiTokens.policy.allModels')}
          {' · '}{t('apiTokens.policy.efforts')}: {rule.efforts?.join(', ') ?? t('apiTokens.policy.allEfforts')}
          {rule.maxBudgetUsd !== null ? <>{' · '}{t('apiTokens.policy.cap', { value: rule.maxBudgetUsd })}</> : null}
        </p>) : <p>{token.unreadable ? t('apiTokens.unreadable.hint') : impliedPolicyText(token.agent, t)}</p>}
      </div>}
      detail={[
        token.projectIds.length === 0 ? t('apiTokens.projects.all') : t('apiTokens.projects.count', { count: token.projectIds.length }),
        token.lastUsedAt === null ? t('apiTokens.lastUsed.never') : t('apiTokens.lastUsed', { date: formatDateTime(token.lastUsedAt) }),
        ...(token.expiresAt === null ? [] : [t('apiTokens.expires', { date: formatDateTime(token.expiresAt) })]),
      ].join(' · ')}
    >
      {revoked ? (
        <IconButton label={t('apiTokens.action.delete')} onClick={() => setConfirming('delete')} className="hover:text-critical">
          <Trash2 size={15} />
        </IconButton>
      ) : <>
        {token.unreadable ? null : <IconButton label={t('apiTokens.edit.action')} onClick={() => setEditing(true)}><Pencil size={15} /></IconButton>}
        <IconButton label={t('apiTokens.action.revoke')} onClick={() => setConfirming('revoke')} className="hover:text-critical">
          <Unplug size={15} />
        </IconButton>
      </>}

      {/* The editor carries its own Save; mounted only while open so it starts from the stored limits. */}
      {editing ? (
        <FormDialog open onOpenChange={setEditing} title={t('apiTokens.edit.action')} hint={t('apiTokens.edit.hint')} footer={null}>
          <ApiTokenPermissionsEditor token={token} onDone={() => setEditing(false)} />
        </FormDialog>
      ) : null}
      <ConfirmDialog
        open={confirming !== null}
        onOpenChange={(open) => setConfirming(open ? confirming : null)}
        title={
          confirming === 'delete'
            ? t('apiTokens.delete.title', { label: token.label })
            : t('apiTokens.revoke.title', { label: token.label })
        }
        confirmLabel={
          confirming === 'delete'
            ? t('apiTokens.action.delete')
            : t('apiTokens.action.revoke')
        }
        tone="critical"
        busy={revoke.isPending || remove.isPending}
        onConfirm={() =>
          confirming === 'delete' ? remove.mutate(token.id) : revoke.mutate(token.id)
        }
      >
        {confirming === 'delete' ? t('apiTokens.delete.body') : t('apiTokens.revoke.body')}
      </ConfirmDialog>
    </SettingsRow>
  )
}
