import type { Services } from '../composition.js'

/** Token-created tasks also need their terminal webhook when stopped from either UI. */
export async function interruptByUser(
  { sessions, webhooks }: Pick<Services, 'sessions' | 'webhooks'>,
  id: string, user: { id: string; displayName: string },
) {
  await sessions.interrupt(id)
  webhooks.taskStopped(id, { kind: 'user', id: user.id, label: user.displayName })
}
