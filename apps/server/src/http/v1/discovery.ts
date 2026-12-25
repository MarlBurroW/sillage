import { and, asc, eq, inArray, isNull } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { projects, worktrees } from '@sillage/db'
import {
  agentDefaultOf,
  effortFieldOf,
  isAcpAgent,
  parseAgentConfig,
  type TaskAgentDto,
  type TaskProjectDto,
} from '@sillage/protocol'
import type { AgentRegistry } from '../../agents/registry.js'
import type { SessionManager } from '../../sessions/session-manager.js'
import { readUserSettings } from '../../settings/user-settings.js'
import { readGitStatus } from '../../git.js'
import type { AppContext } from '../context.js'
import { readExecutionPolicy, savedExecutionPolicy } from '../../auth/api-tokens.js'
import { allowedModels } from './execution-policy.js'
import { requireScope } from '../require-user.js'
import { readableProjectsFilter } from '../../projects/access.js'

/**
 * The two discovery calls: clients make them once, then cache their results.
 *
 * Address by ID, never by name: `projects.name` has no uniqueness constraint, so
 * identically named projects would make name-based addressing ambiguous.
 */
export function registerDiscoveryRoutes(
  app: FastifyInstance,
  ctx: AppContext,
  registry: AgentRegistry,
  sessions: SessionManager,
): void {
  app.get('/api/v1/projects', async (request) => {
    const { token, user } = requireScope(request, 'projects:read')
    const allowed = JSON.parse(token.projectIds) as string[]

    const rows = ctx.db
      .select()
      .from(projects)
      .where(
        and(
          readableProjectsFilter(user.id, { includeArchived: false }),
          allowed.length > 0 ? inArray(projects.id, allowed) : undefined,
        ),
      )
      .orderBy(asc(projects.position))
      .all()

    const tokenConfig = parseAgentConfig(token.config)

    return Promise.all(
      rows.map(async (project): Promise<TaskProjectDto> => {
        const trees = ctx.db
          .select()
          .from(worktrees)
          .where(and(eq(worktrees.projectId, project.id), isNull(worktrees.removedAt)))
          .orderBy(asc(worktrees.createdAt))
          .all()

        return {
          id: project.id,
          name: project.name,
          workspacePath: project.workspacePath,
          git: (await readGitStatus(project.workspacePath)) !== null,
          worktrees: trees.map((tree) => ({
            id: tree.id,
            name: tree.name,
            // A worktree's name is its branch; `baseRef` only identifies its starting point.
            branch: tree.name,
          })),
          // Defaults a task gets when it specifies nothing: the token overrides the
          // project, whose preset only applies to a different CLI.
          defaults: { agent: token.agent, config: tokenConfig },
        }
      }),
    )
  })

  /**
   * Overrides accepted by each CLI.
   *
   * Catalogs come from installed CLIs and may be unreachable. Report missing
   * agents as `available: false` with an empty list instead of failing the whole
   * call because of an agent the caller does not use.
   */
  app.get('/api/v1/agents', async (request) => {
    const { token, user } = requireScope(request, 'projects:read')

    const policy = readExecutionPolicy(token)
    const agents = await Promise.all(
      registry.all().filter((adapter) => policy.agents.some((rule) => rule.agent === adapter.kind)).map(async (adapter): Promise<TaskAgentDto> => {
        const base: TaskAgentDto = {
          agent: adapter.kind,
          label: adapter.label,
          ...(isAcpAgent(adapter.kind) ? { agentName: adapter.label } : {}),
          available: false,
          effortField: effortFieldOf(adapter.kind),
          models: [],
          outputStyles: [],
        }

        try {
          const config = token.agent === adapter.kind ? parseAgentConfig(token.config) : agentDefaultOf(readUserSettings(ctx.db, user.id).agentDefaults, adapter.kind)
          const catalog = await sessions.modelsFor(user.id, config)
          // An added agent's lists come from its last check: they do not say that its program is still there.
          if (catalog.options && !(await adapter.cli.status()).found) return base
          return {
            ...base,
            available: true,
            models: allowedModels(policy, adapter.kind, catalog.models).map((model) => ({
              value: model.value,
              displayName: model.displayName,
              isDefault: model.isDefault,
              efforts: model.efforts.map((effort) => effort.value),
            })),
            outputStyles: catalog.outputStyles,
          }
        } catch {
          return base
        }
      }),
    )

    return { agents, executionPolicy: savedExecutionPolicy(token), defaults: { agent: token.agent, config: parseAgentConfig(token.config) } }
  })
}
