import { z } from 'zod'
import type { Db } from '@sillage/db'
import { changePullRequestWatchSchema, watchPullRequestSchema } from '@sillage/protocol'
import type { PullRequestWatchService } from '../pull-requests/service.js'
import { listWatches, watchSettings } from '../pull-requests/store.js'
import { Refusal, type Requester } from './agent-requests-shared.js'

export async function pullRequestTool(
  db: Db, service: PullRequestWatchService | undefined, kind: string, requester: Requester, payload: Record<string, unknown>,
) {
  if (!service || !requester.id || requester.personal || requester.fromProject) throw new Refusal('PR watches require a session in this project.')
  const { projectId, userId, id: conversationId } = requester
  switch (kind) {
    case 'watch_pull_request': {
      const { url } = watchPullRequestSchema.parse(payload)
      const id = await service.watch(projectId, conversationId, userId, url)
      return `Watch ${id} registered for ${url}. Sillage checks GitHub in the background. End your turn rather than polling.`
    }
    case 'update_pull_request_watch': {
      const { id, action } = changePullRequestWatchSchema.extend({ id: z.string().min(1) }).parse(payload)
      service.change(id, userId, action, conversationId)
      return `Watch ${id}: ${action} applied.`
    }
    case 'list_pull_request_watches':
      return JSON.stringify(listWatches(db, userId, { conversationId }).map(({ history, ...watch }) =>
        ({ ...watch, history: history.slice(-5) })))
    case 'get_pull_request_watch_settings':
      return JSON.stringify(watchSettings(db, projectId))
    case 'update_pull_request_watch_settings':
      return JSON.stringify(service.updateSettings(projectId, userId, payload))
    default:
      throw new Refusal('Unknown PR watch operation.')
  }
}
