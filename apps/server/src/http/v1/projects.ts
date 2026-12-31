import type { FastifyInstance } from 'fastify'
import type { TaskProjectDto } from '@sillage/protocol'
import { createProject } from '../../projects/create.js'
import { readGitStatus } from '../../git.js'
import type { AppEvents } from '../../events/app-events.js'
import type { AppContext } from '../context.js'
import { forbidden } from '../errors.js'
import { requireScope } from '../require-user.js'
import { allowedProjectIds } from './access.js'
import { taskDefaultsForProjects } from './config.js'

export function registerProjectCreationRoutes(app: FastifyInstance, ctx: AppContext, events: AppEvents): void {
  app.post('/api/v1/projects', async (request, reply) => {
    const { token, user } = requireScope(request, 'projects:write')
    // Creating outside the allowlist would expand the rights granted to the token.
    if (allowedProjectIds(token).length > 0) {
      throw forbidden('project_creation_restricted', 'Creating projects requires a token without project restrictions.')
    }
    const row = await createProject(ctx, events, user.id, request.body)
    const dto: TaskProjectDto = {
      id: row.id,
      name: row.name,
      workspacePath: row.workspacePath,
      git: (await readGitStatus(row.workspacePath)) !== null,
      worktrees: [],
      defaults: taskDefaultsForProjects(ctx.db, token)(row),
    }
    return reply.status(201).send(dto)
  })
}
