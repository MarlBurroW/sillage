import { createHash } from 'node:crypto'
import { eq, isNull, or } from 'drizzle-orm'
import { mcpServers, type Db } from '@sillage/db'
import {
  agentConfigSchema, catalogModel, clampServiceTier, configAccount, effortOf, machineChanges, machineComposerSchema,
  machineFields, machineSelectionSchema, resolveModel, type AcpOption, type AgentConfig, type AgentModelsDto, type MachineAction,
} from '@sillage/protocol'
import { modelCatalog } from '../agents/model-catalog.js'
import { conflict } from '../errors.js'
import type { Runtime } from './operations.js'
import { probe } from './probe.js'
import { MAX_PEER_REPLY_BYTES } from './transport.js'

type Edit = Extract<MachineAction, { action: 'configure' | 'launch' | 'launchIn' | 'handoff' }>
type Settings = Extract<MachineAction, { action: 'settings' }>
export interface Target {
  userId: string
  sessionId: string | null
  projectId: string | null
  config: AgentConfig
}

export const refused = () => conflict('machine_refused', 'The selected settings are no longer available.')
// A peer may edit only the state it has seen. Local settings outside this projection are preserved.
export function revision(config: AgentConfig) {
  return createHash('sha256').update(JSON.stringify([config.agent, machineChanges(config)])).digest('hex')
}

export function selection(host: Runtime, target: Target) {
  const { config, sessionId, projectId } = target
  return machineSelectionSchema.parse({
    projectId, sessionId, revision: revision(config), config,
    applied: sessionId ? host.sessions.appliedConfig(sessionId) : null,
  })
}

function servers(db: Db, projectId: string | null) {
  return db.select({ id: mcpServers.id, name: mcpServers.name, enabled: mcpServers.enabled, projectId: mcpServers.projectId })
    .from(mcpServers).where(or(isNull(mcpServers.projectId), projectId ? eq(mcpServers.projectId, projectId) : undefined))
    .orderBy(mcpServers.name).all()
}

function sessionOptions(host: Runtime, { config, sessionId }: Target) {
  if (!('options' in config) || !sessionId) return undefined
  const last = host.log.latest(sessionId, ['agent_options.updated'], 1, { bodies: true })[0]?.event
  return last?.type === 'agent_options.updated' ? last.options : undefined
}

function accounts(host: Runtime, { config, userId }: Target) {
  return host.accounts.get(config.agent).list(userId).filter(row => row.ready).map(({ id, label, quota }) => ({ id, label, quota }))
}

async function catalog(host: Runtime, target: Target, account: string | null, refresh = false) {
  const agent = target.config.agent
  const credential = account ? host.accounts.get(agent).credential(target.userId, account) : undefined
  if (account && !credential) throw refused()
  // Added agents supply their last check. Forcing a fresh handshake is an administrator action.
  return probe(modelCatalog(host.registry.adapter(agent), host.prices, credential ?? undefined, refresh && !('options' in target.config)))
}

/** The dedicated request keeps CLI probes out of the rail, polling and read-only access. */
export async function composer(db: Db, host: Runtime, target: Target, action: Settings, recheck: () => Target) {
  const saved = configAccount(target.config)
  const available = accounts(host, target)
  const requested = action.account === undefined ? saved : action.account
  const account = available.some(row => row.id === requested) ? requested : null
  if (requested && requested !== saved && !account) throw refused()
  // Some CLI accounts may use the host login when deleted. Respect the same refusal as a session.
  const missing = requested && !account ? host.accounts.get(action.agent).resolve(target.userId, requested) : null
  const refusedLogin = missing && 'missing' in missing && missing.refuse
  const [listing, support] = await Promise.all([
    refusedLogin ? null : catalog(host, target, account, action.refresh),
    'bashSandbox' in target.config ? probe(host.sandboxSupport.read(action.refresh)) : null,
  ])
  const current = recheck()
  // Catalogs belong to an account, not to an effort or budget. If the owner changed a setting
  // during the probe, return its current value along with the matching revision.
  if (configAccount(current.config) !== saved) throw refused()
  const ready = accounts(host, current)
  if (account && !ready.some(row => row.id === account)) throw refused()
  const draft = !!current.projectId && !current.sessionId && !refusedLogin && host.registry.adapter(action.agent).capabilities(null)
  const data = {
    draftCommands: draft && draft.draftCommands ? { skillsAsCommands: draft.skillsAsCommands } : undefined,
    ...selection(host, current), catalogAccount: account, accounts: ready,
    agentOptions: sessionOptions(host, current),
    sandbox: support ? { state: support.state, checkedAt: support.checkedAt, reason: null } : null,
    libraryAvailable: host.config.skills.library, sillageAvailable: host.config.mcp.sillageServer,
    servers: servers(db, current.projectId),
  }
  // An unusually large or malformed third-party catalog should not make a healthy machine
  // appear offline. Project once before sizing it, and keep the saved controls on failure.
  if (listing) {
    const result = machineComposerSchema.safeParse({
      ...data,
      catalog: { ...listing, account: null, agents: [], fastMode: listing.fastMode && { available: listing.fastMode.available, reason: null } },
    })
    if (result.success && Buffer.byteLength(JSON.stringify(result.data)) <= MAX_PEER_REPLY_BYTES) return result.data
  }
  return machineComposerSchema.parse({ ...data, catalog: null })
}

function checkOptions(base: AgentConfig, next: AgentConfig, options: AcpOption[]) {
  if (!('options' in base) || !('options' in next)) throw refused()
  const accepts = (option: AcpOption | undefined, value: string | boolean) => option && (option.type === 'boolean'
    ? typeof value === 'boolean' : option.choices.some(choice => choice.value === value))
  for (const role of ['model', 'effort', 'mode'] as const) {
    if (base[role] !== next[role] && next[role] && !accepts(options.find(row => row.role === role), next[role])) throw refused()
  }
  for (const [id, value] of Object.entries(next.options)) {
    if (value !== base.options[id] && !accepts(options.find(row => row.role === 'other' && row.id === id), value)) throw refused()
  }
}

function checkChoices(base: AgentConfig, next: AgentConfig, listing: AgentModelsDto | null, options?: AcpOption[]) {
  if ('options' in next) return checkOptions(base, next, options ?? listing?.options ?? [])
  const models = listing?.models ?? []
  const entry = catalogModel(models, resolveModel(next, listing))
  const changes = machineChanges(next, base)
  if (changes.model && !models.some(row => row.value === next.model)) throw refused()
  const effort = effortOf(next)
  if (effort && (effortOf(base) !== effort || changes.model) && !entry?.efforts.some(row => row.value === effort)
    && !('effort' in next && entry && !entry.efforts.length)) throw refused()
  if ('serviceTier' in next && ('model' in changes || 'serviceTier' in changes)
    && clampServiceTier(next.serviceTier, entry?.serviceTiers ?? []) !== next.serviceTier) throw refused()
  if ('primaryAgent' in next && changes.primaryAgent && !listing?.modes.some(row => row.mode === next.primaryAgent)) throw refused()
  if ('autoTier' in next && changes.autoTier && !['balance', 'intelligence'].includes(next.autoTier)) throw refused()
  if ('fastMode' in next) {
    if ((changes.model || changes.fastMode) && next.fastMode && (!listing?.fastMode?.available || !entry?.supportsFastMode)) throw refused()
    if ((changes.model || changes.ultracode) && next.ultracode && !entry?.efforts.some(row => row.value === 'xhigh')) throw refused()
    if (changes.outputStyle && !listing?.outputStyles.includes(next.outputStyle)) throw refused()
    if (changes.advisorModel && !models.some(row => row.value === next.advisorModel)) throw refused()
    if (changes.webSearchModel && next.webSearchModel !== 'inherit' && !models.some(row => row.value === next.webSearchModel)) throw refused()
  }
}

/** Merge an untrusted delta into a fresh host configuration, never a browser-provided base. */
export function mergeSelection(db: Db, host: Runtime, target: Target, action: Edit) {
  const { config: base } = target
  const keys = machineFields(base.agent)
  if (base.agent !== action.agent || action.revision !== revision(base)
    || Object.keys(action.changes).some(key => !keys.includes(key))) throw refused()
  const result = agentConfigSchema.safeParse({ ...base, ...action.changes })
  if (!result.success) throw refused()
  const next = result.data
  const changes = machineChanges(next, base)
  const account = configAccount(next)
  if (account !== null && ('account' in changes || action.action !== 'configure') && !accounts(host, target).some(row => row.id === account)) {
    if ('account' in changes) throw refused()
    const login = host.accounts.get(next.agent).resolve(target.userId, account)
    if ('missing' in login && login.refuse) throw refused()
  }
  if ('skillLibrary' in changes && !host.config.skills.library) throw refused()
  if ('sillageMcp' in changes && !host.config.mcp.sillageServer) throw refused()
  if ('mcpServers' in changes) {
    const allowed = servers(db, target.projectId).filter(row => row.projectId === null && row.enabled)
    if (new Set(next.mcpServers).size !== next.mcpServers.length ||
      next.mcpServers.some(id => !base.mcpServers.includes(id) && !allowed.some(row => row.id === id))) throw refused()
  }
  return next
}

export async function validateSelection(host: Runtime, target: Target, next: AgentConfig) {
  const changes = machineChanges(next, target.config)
  // Static switches and budgets remain usable even when the CLI cannot list its models.
  const needsCatalog = Object.keys(changes).some(key => ['model', 'effort', 'reasoningEffort', 'variant', 'serviceTier', 'primaryAgent',
    'fastMode', 'ultracode', 'outputStyle', 'advisorModel', 'webSearchModel', 'autoTier', 'options', 'mode', 'account'].includes(key))
  if (!changes.bashSandbox && !needsCatalog) return
  const selected = configAccount(next)
  const account = selected && accounts(host, target).some(row => row.id === selected) ? selected : null
  const [listing, support] = await Promise.all([
    needsCatalog ? catalog(host, target, account) : null,
    changes.bashSandbox ? probe(host.sandboxSupport.read()) : null,
  ])
  if (changes.bashSandbox && support?.state !== 'available') throw refused()
  if (needsCatalog) checkChoices(target.config, next, listing, sessionOptions(host, target))
}
