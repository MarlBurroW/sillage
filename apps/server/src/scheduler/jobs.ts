import type { Db } from '@sillage/db'
import type { FastifyBaseLogger } from 'fastify'
import type { AttachmentStore } from '../attachments/store.js'
import type { Notifications } from '../notifications/dispatcher.js'
import { purgeGrants } from '../mcp-provider/grants.js'
import { purgeIdempotencyKeys } from '../auth/api-tokens.js'
import { purgeExpiredSessions } from '../auth/sessions.js'
import type { Config } from '../config.js'
import type { ListEvents } from '../events/app-events.js'
import type { StorageService } from '../storage/service.js'
import { runArchivePass } from '../conversations/auto-archive.js'
import { readAppSettings } from '../settings/app-settings.js'
import type { Scheduler } from './scheduler.js'

/** Named so settings routes can identify and reschedule it. */
export const ARCHIVE_JOB = 'archive-stale-conversations'

/** Housekeeping also performed by `createServices` at startup, registered here for repetition. Offset schedules: simultaneous deletions would serialize behind SQLite's sole writer precisely when active turns need it. */
export function registerMaintenanceJobs(
  scheduler: Scheduler,
  deps: { db: Db; events: ListEvents; attachments: AttachmentStore; log: FastifyBaseLogger; config: Config; storage: StorageService; notifications: Notifications },
): void {
  scheduler.register({
    name: 'purge-expired-sessions',
    schedule: '0 * * * *',
    run: () => purgeExpiredSessions(deps.db),
  })

  scheduler.register({
    name: 'purge-idempotency-keys',
    schedule: '15 4 * * *',
    run: () => {
      purgeIdempotencyKeys(deps.db)
      purgeGrants(deps.db)
    },
  })

  scheduler.register({
    name: 'purge-orphan-attachments',
    schedule: '30 4 * * *',
    run: async () => {
      const orphans = await deps.attachments.purgeOrphans()
      if (orphans > 0) deps.log.info({ orphans }, 'orphan attachments removed')
      const outputs = await deps.attachments.purgeOrphanOutputs()
      if (outputs > 0) deps.log.info({ outputs }, 'orphan conversation outputs folders removed')
    },
  })

  scheduler.register({
    name: 'purge-old-notifications',
    schedule: '45 4 * * *',
    run: () => {
      const purged = deps.notifications.purge()
      if (purged > 0) deps.log.info({ purged }, 'old notifications removed from the history')
    },
  })

  scheduler.register({
    name: 'storage-maintenance',
    // After the archive pass's usual time: sessions it archives are lightened the same night.
    schedule: '15 5 * * *',
    // Settings › Storage rules, a paused image move, orphan files, space back, alerts.
    run: () => deps.storage.nightly(),
  })

  scheduler.register({
    name: ARCHIVE_JOB,
    // Only nonconstant schedule: configurable through the interface,
    // whose settings route rearms it with the new value.
    schedule: readAppSettings(deps.db, deps.config).autoArchiveSchedule,
    run: () => {
      // Reread delays each pass rather than fix them at registration:
      // settings are editable through the interface, and deferring changes until restart
      // would defeat that purpose.
      const archived = runArchivePass(deps.db, deps.events, deps.config)
      if (archived) deps.log.info({ archived }, 'conversations archived for inactivity')
    },
  })
}
