import { eq } from 'drizzle-orm'
import { machineLinks, type Db } from '@sillage/db'
import { resolveAgentTools, voiceReady, type FeatureSetup } from '@sillage/protocol'
import type { Config } from '../config.js'
import type { GitCredentialStore } from '../git-credentials/store.js'
import type { PushService } from '../push/push-service.js'
import { readAppSettings } from '../settings/app-settings.js'
import type { UserBrowserHub } from '../user-browser/hub.js'

/**
 * Whether what a feature needs is in place, as Settings › Features judges it (`useSetupDone`), for
 * an agent turning the feature on: on but not set up, it does nothing yet, and the agent says so.
 * Notifications count any of the account's devices: only the interface knows which one is in hand.
 */
export function setupReadiness(sources: {
  db: Db
  config: Config
  gitCredentials: Pick<GitCredentialStore, 'list'>
  push: Pick<PushService, 'hasSubscriptions'>
  userBrowsers: Pick<UserBrowserHub, 'hasDevices'>
}): (userId: string, setup: FeatureSetup) => boolean {
  return (userId, setup) => {
    switch (setup) {
      case 'machines': return !!sources.db.select({ id: machineLinks.id }).from(machineLinks).where(eq(machineLinks.userId, userId)).get()
      case 'voice': return voiceReady(readAppSettings(sources.db, sources.config).voice)
      case 'agentBrowser': return resolveAgentTools(readAppSettings(sources.db, sources.config).agentTools ?? {}, null).browser
      case 'git': return sources.gitCredentials.list(userId).length > 0
      case 'push': return sources.push.hasSubscriptions(userId)
      case 'extension': return sources.userBrowsers.hasDevices(userId)
    }
  }
}
