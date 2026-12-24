import type { FastifyInstance } from 'fastify'
import { restartResumeBodySchema } from '@sillage/protocol'
import type { RestartResumeService } from '../../restart-resume/service.js'
import { requireUser } from '../require-user.js'

/** Sessions a restart cut, for their owner alone: resuming one spends that account's quota. */
export function registerRestartResumeRoutes(app: FastifyInstance, resumes: RestartResumeService): void {
  app.get('/api/restart-resumes', async (request) => ({ sessions: resumes.list(requireUser(request).id) }))

  app.post('/api/restart-resumes/resume', async (request) => {
    const user = requireUser(request)
    return { sessions: resumes.request(user.id, restartResumeBodySchema.parse(request.body).conversationIds) }
  })

  app.post('/api/restart-resumes/dismiss', async (request) => {
    const user = requireUser(request)
    return { sessions: resumes.dismiss(user.id, restartResumeBodySchema.parse(request.body).conversationIds) }
  })
}
