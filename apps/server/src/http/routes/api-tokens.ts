import { and, eq, inArray } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { apiTokens, projects } from '@sillage/db'
import {
  builtinAgentSchema,
  createApiTokenBodySchema,
  isPermissiveConfig,
  updateApiTokenBodySchema,
  updateMcpGrantBodySchema,
  type AgentConfig,
  type ApiExecutionPolicy,
  type CreatedApiTokenDto,
} from '@sillage/protocol'
import { assertKnownAgents } from '../../acp-agents/known.js'
import type { AgentRegistry } from '../../agents/registry.js'
import {
  apiTokenToDto,
  assertTokenReadable,
  createApiToken,
  editableMcpPermissions,
  findApiToken,
  listApiTokens,
  operationScopes,
  readExecutionPolicy,
} from '../../auth/api-tokens.js'
import type { AppContext } from '../context.js'
import { assertExecutionAllowed } from '../v1/execution-policy.js'
import { badRequest, conflict, notFound } from '../errors.js'
import { requireUser } from '../require-user.js'
import { canReadProject } from '../../projects/access.js'

const agentsAllowed = (policy: ApiExecutionPolicy | null) => policy?.agents.map((rule) => rule.agent) ?? []

/**
 * API token administration, reserved for session cookies.
 *
 * Lives under `/api/tokens`, outside `/api/v1`: tokens must not mint more tokens
 * or expand their scopes. Creating machine access remains a human action.
 */
export function registerApiTokenRoutes(
  app: FastifyInstance,
  ctx: AppContext,
  registry: AgentRegistry,
): void {
  const keyConfig = async (config: AgentConfig, policy: ApiExecutionPolicy | null, oauth = false) => {
    // Resolving an inherited model now would pin the local CLI's model and effort before we know the project.
    if (policy?.inheritProjectModel) {
      if (config.model) throw badRequest('config_model_conflict', 'Choose either a fixed model or the project model.')
      return config
    }
    // OAuth consent leaves the CLI choice open. Editing permissions or returning from project
    // inheritance must not freeze today's catalog entry. Personal keys still resolve it once.
    if (oauth && !config.model && !policy?.agents.find((rule) => rule.agent === config.agent)?.models) return config
    return registry.adapter(config.agent).resolveDefaults(config)
  }

  /** A token can only target projects its owner can already see. */
  const assertProjectsVisible = (userId: string, projectIds: string[]): void => {
    if (projectIds.length === 0) return

    const rows = ctx.db
      .select({ id: projects.id, ownerId: projects.ownerId, visibility: projects.visibility })
      .from(projects)
      .where(inArray(projects.id, projectIds))
      .all()

    const visible = new Set(
      rows.filter((row) => canReadProject(row, userId)).map((row) => row.id),
    )
    const missing = projectIds.find((id) => !visible.has(id))
    if (missing) throw notFound('project_not_found', 'Project {id} not found.', { id: missing })
  }

  app.get('/api/tokens', async (request) => {
    const user = requireUser(request)
    return listApiTokens(ctx.db, user.id).map(apiTokenToDto)
  })

  app.post('/api/tokens', async (request, reply) => {
    const user = requireUser(request)
    const body = createApiTokenBodySchema.parse(request.body)

    if (body.config.agent !== body.agent) {
      throw badRequest('config_agent_mismatch', 'The configuration does not match the selected CLI.')
    }
    if (isPermissiveConfig(body.config) && !body.scopes.includes('tasks:autonomous')) {
      throw badRequest(
        'config_requires_autonomous',
        'A configuration without guardrails requires the tasks:autonomous scope.',
      )
    }
    assertProjectsVisible(user.id, body.projectIds)
    assertKnownAgents(ctx.db, agentsAllowed(body.executionPolicy))

    const config = await keyConfig(body.config, body.executionPolicy)

    if (isPermissiveConfig(config) && !body.scopes.includes('tasks:autonomous')) {
      throw badRequest('config_requires_autonomous', 'A configuration without guardrails requires the tasks:autonomous scope.')
    }
    assertExecutionAllowed(body.executionPolicy, config, 'save')

    const { row, secret } = createApiToken(ctx.db, {
      userId: user.id,
      label: body.label,
      scopes: body.scopes,
      projectIds: body.projectIds,
      agent: body.agent,
      config,
      executionPolicy: body.executionPolicy,
      expiresAt: body.expiresAt,
      webhookUrl: body.webhookUrl,
    })

    const payload: CreatedApiTokenDto = {
      token: apiTokenToDto(row),
      secret,
      // Readable in the database unlike authentication secrets, but still displayed
      // only once: the interface has no reason to expose it again later.
      webhookSecret: row.webhookSecret ?? '',
    }
    return reply.status(201).send(payload)
  })

  /** Execution limits can be changed only by the cookie-authenticated owner. */
  app.patch('/api/tokens/:id', async (request) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    const body = request.body && typeof request.body === 'object' && 'mcpPermissions' in request.body
      ? updateMcpGrantBodySchema.parse(request.body)
      : updateApiTokenBodySchema.parse(request.body)

    const row = findApiToken(ctx.db, id, user.id)
    if (!row) throw notFound('token_not_found', 'Token not found.')
    if (row.revokedAt !== null) {
      throw conflict('token_revoked', 'This token is already revoked.')
    }

    if (!('revoked' in body)) {
      // New limits would erase what the newer version saved: this one only revokes.
      assertTokenReadable(row)
      const current = editableMcpPermissions(row)
      const changed: Partial<typeof row> = {}
      if ('mcpPermissions' in body) {
        if (!current) throw badRequest('not_mcp_grant', 'Only OAuth connections have MCP permissions.')
        if (body.mcpPermissions.length !== current.length || body.mcpPermissions.some((item) => !current.includes(item))) {
          changed.scopes = JSON.stringify(['projects:read', ...body.mcpPermissions])
        }
      }
      if ('executionPolicy' in body) {
        if (current && !body.executionPolicy.agents.every(({ agent }) => builtinAgentSchema.safeParse(agent).success)) {
          throw badRequest('config_requires_autonomous', 'Added agents require the tasks:autonomous scope.')
        }
        if (body.config.agent !== body.agent) throw badRequest('config_agent_mismatch', 'The configuration does not match the selected CLI.')
        assertKnownAgents(ctx.db, agentsAllowed(body.executionPolicy), agentsAllowed(readExecutionPolicy(row)))
        const config = await keyConfig(body.config, body.executionPolicy, !!current)
        if (isPermissiveConfig(config) && !operationScopes({ ...row, ...changed }).includes('tasks:autonomous')) {
          throw badRequest('config_requires_autonomous', 'A configuration without guardrails requires the tasks:autonomous scope.')
        }
        assertExecutionAllowed(body.executionPolicy, config, 'save')
        changed.agent = body.agent
        changed.config = JSON.stringify(config)
        changed.executionPolicy = JSON.stringify(body.executionPolicy)
      }
      if (Object.keys(changed).length) ctx.db.update(apiTokens).set(changed).where(eq(apiTokens.id, id)).run()
      return apiTokenToDto({ ...row, ...changed })
    }

    ctx.db.update(apiTokens).set({ revokedAt: Date.now() }).where(eq(apiTokens.id, id)).run()
    return apiTokenToDto({ ...row, revokedAt: Date.now() })
  })

  /**
   * Only revoked tokens can be deleted: deletion is permanent, so active tokens
   * must first be disabled to make this a two-step action. Their conversations
   * retain the origin marker copied onto them.
   */
  app.delete('/api/tokens/:id', async (request, reply) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }

    const row = findApiToken(ctx.db, id, user.id)
    if (!row) throw notFound('token_not_found', 'Token not found.')
    if (row.revokedAt === null) {
      throw conflict('token_not_revoked', 'Revoke the token before deleting it.')
    }

    ctx.db.delete(apiTokens).where(and(eq(apiTokens.id, id), eq(apiTokens.userId, user.id))).run()
    return reply.status(204).send()
  })
}
