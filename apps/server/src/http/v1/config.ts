import type { ApiTokenRow, Db, ProjectRow } from '@sillage/db'
import {
  agentDefaultOf,
  effortFieldOf,
  effortOf,
  hasBudgetCap,
  mergeAgentConfig,
  parseAgentConfig,
  readProjectDefaults,
  type AgentConfig,
  type AgentDefaults,
  type AgentKind,
  type AgentModelsDto,
  type CreateTaskBody,
} from '@sillage/protocol'
import { installedModels, type AgentRegistry } from '../../agents/registry.js'
import { readExecutionPolicy } from '../../auth/api-tokens.js'
import { readUserSettings } from '../../settings/user-settings.js'
import { assertAgentAllowed, assertTokenExecution } from './execution-policy.js'
import { badRequest } from '../errors.js'

/**
 * Configuration a task will run with.
 *
 * The request overrides a key's defaults for its own CLI. Other CLIs start
 * from the matching project preset or the account defaults.
 */
export async function resolveTaskConfig(
  registry: AgentRegistry,
  token: ApiTokenRow,
  project: ProjectRow,
  body: CreateTaskBody,
  defaults: AgentDefaults,
  modelsFor?: (config: AgentConfig) => Promise<AgentModelsDto>,
): Promise<{ agent: AgentKind; config: AgentConfig }> {
  const agent = body.agent ?? token.agent
  const policy = readExecutionPolicy(token)
  assertAgentAllowed(policy, agent)
  const base = agent === token.agent
    ? keyConfigForProject(parseAgentConfig(token.config), project, policy.inheritProjectModel ? defaults : null)
    : projectOrAccount(agent, project, defaults)

  let catalog: AgentModelsDto | undefined
  try {
    catalog = await (modelsFor ? modelsFor(base) : installedModels(registry.adapter(agent)))
  } catch {
    // Explicit policies still apply when a CLI catalog is unavailable.
  }
  // What the last check of an added agent listed: without models or levels there, it has none to choose.
  const checked = catalog?.options?.length ? catalog.options : null
  const override = { ...body.config }
  const effortField = effortFieldOf(agent)
  if (body.model !== undefined) override.model = body.model
  if (body.effort !== undefined) override[effortField] = body.effort
  const requestedModel = override.model
  if (typeof requestedModel === 'string' && requestedModel) {
    const exact = catalog?.models.find((entry) => entry.value.toLowerCase() === requestedModel.toLowerCase())
    const named = catalog?.models.filter((entry) => entry.displayName.toLowerCase() === requestedModel.toLowerCase()) ?? []
    const model = exact ?? (named.length === 1 ? named[0] : undefined)
    const approvedCustomModel = policy.agents.find((rule) => rule.agent === agent)?.models?.includes(requestedModel)
    if (!model && catalog && (catalog.models.length || checked) && !approvedCustomModel) {
      throw badRequest('model_unknown', 'Unknown model {model} for {agent}. Known: {known}.', {
        model: requestedModel, agent, known: catalog.models.map((entry) => entry.value).join(', '),
      })
    }
    if (model) override.model = model.value
  }
  // Resolve the model before normalizing "max": Codex's native enum calls it "xhigh".
  const modelConfig = await registry.adapter(agent).resolveDefaults({ ...base, ...(typeof override.model === 'string' ? { model: override.model } : {}) })
  const model = catalog?.models.find((entry) => entry.value === modelConfig.model)
  const requestedEffort = override[effortField]
  // An added agent left to choose its model has no row here, and takes the same levels with all of them.
  const levels = model?.efforts ?? (checked && (checked.find((option) => option.role === 'effort')?.choices ?? []))
  if (typeof requestedEffort === 'string' && requestedEffort && levels) {
    const efforts = levels.map((entry) => entry.value)
    const effort = requestedEffort === 'max' && !efforts.includes('max') ? efforts.at(-1) : requestedEffort
    if (!effort || !efforts.includes(effort)) {
      throw badRequest('effort_unknown', 'Unknown effort {effort} for {model}. Allowed: {allowed}.', {
        effort: requestedEffort, model: modelConfig.model || agent, allowed: efforts.join(', '),
      })
    }
    override[effortField] = effort
  } else if (requestedModel && model?.defaultEffort && !model.efforts.some((entry) => entry.value === effortOf(modelConfig))) {
    override[effortField] = model.defaultEffort
  }
  let merged: AgentConfig
  let rejected: string[]
  try {
    ;({ config: merged, rejected } = mergeAgentConfig(modelConfig, override))
  } catch {
    throw badRequest('config_invalid', 'The configuration override is not valid for {agent}. See GET /api/v1/agents.', { agent })
  }
  if (rejected.length > 0) {
    throw badRequest('config_field_locked', 'These safeguard or budget settings cannot be overridden: {fields}. Model and effort may be selected within the token permissions.', { fields: rejected.join(', ') })
  }
  let resolved = await registry.adapter(agent).resolveDefaults(merged)
  const cap = policy.agents.find((rule) => rule.agent === agent)?.maxBudgetUsd
  if (hasBudgetCap(resolved) && cap != null && body.config?.maxBudgetUsd === undefined) {
    resolved = { ...resolved, maxBudgetUsd: Math.min(resolved.maxBudgetUsd ?? cap, cap) }
  }
  assertTokenExecution(token, resolved)
  return { agent, config: resolved }
}

function projectOrAccount(agent: AgentKind, project: Pick<ProjectRow, 'defaultConfig'>, defaults: AgentDefaults): AgentConfig {
  return readProjectDefaults(project.defaultConfig)[agent] ?? agentDefaultOf(defaults, agent)
}

/** A model preference must never import project credentials, permissions, directories or effort. */
function keyConfigForProject(config: AgentConfig, project: Pick<ProjectRow, 'defaultConfig'>, inheritFrom: AgentDefaults | null): AgentConfig {
  if (!inheritFrom) return config
  return { ...config, model: projectOrAccount(config.agent, project, inheritFrom).model }
}

/** Discovery returns the same starting configuration as a launch, with one account lookup per list. */
export function taskDefaultsForProjects(db: Db, token: ApiTokenRow) {
  const config = parseAgentConfig(token.config)
  const defaults = readExecutionPolicy(token).inheritProjectModel ? readUserSettings(db, token.userId).agentDefaults : null
  return (project: Pick<ProjectRow, 'defaultConfig'>) => ({
    agent: token.agent,
    config: keyConfigForProject(config, project, defaults),
  })
}
