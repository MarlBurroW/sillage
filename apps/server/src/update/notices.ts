import { eq } from 'drizzle-orm'
import { appSettings, users, type Db } from '@sillage/db'
import type { NotificationAction, NotificationSource, UpdateChannel } from '@sillage/protocol'
import { subsystemLogger, type Logger } from '../logging/logger.js'
import type { Notifications } from '../notifications/dispatcher.js'
import type { ReleaseChecker } from './release-checker.js'

const CHECK_MS = 60 * 60_000
/** Out of the way of startup; the checker's hour-long cache keeps later checks free. */
const FIRST_CHECK_MS = 2 * 60_000
const SOURCE: NotificationSource = { type: 'system', id: 'update' }
/** The latest version announced, so a restart does not announce it again. */
const NOTIFIED_KEY = 'updateNotifiedVersion'

/**
 * Tells administrators when a newer Sillage release is out, once per version, and settles the
 * notice once the instance runs it. Only where Sillage can tell how to update: the installer
 * updates from About, where Docker also finds its pull command. Desktop prompts from the app
 * itself, and a development checkout has no update path.
 */
export class UpdateNotices {
  private timers: NodeJS.Timeout[] = []

  constructor(
    private readonly db: Db,
    private readonly checker: Pick<ReleaseChecker, 'getVersionInfo'>,
    private readonly notifications: Pick<Notifications, 'dispatch' | 'resolve'>,
    private readonly channel: UpdateChannel,
    private readonly logger: Logger = subsystemLogger('updates'),
  ) {}

  start(): void {
    if (this.timers.length > 0 || (this.channel !== 'installer' && this.channel !== 'docker')) return
    const tick = () => { this.check().catch((err: unknown) => this.logger.warn({ err }, 'update notice check failed')) }
    this.timers = [setTimeout(tick, FIRST_CHECK_MS), setInterval(tick, CHECK_MS)]
    for (const timer of this.timers) timer.unref()
  }

  stop(): void {
    for (const timer of this.timers) clearTimeout(timer)
    this.timers = []
  }

  async check(): Promise<void> {
    const info = await this.checker.getVersionInfo()
    // Nothing known yet (GitHub unreachable since startup): nothing to say either way.
    if (!info.latest) return
    if (!info.updateAvailable) {
      this.notifications.resolve(SOURCE)
      return
    }
    if (this.db.select().from(appSettings).where(eq(appSettings.key, NOTIFIED_KEY)).get()?.value === info.latest) return
    // The installer's update runs from About, behind its own confirmation.
    const actions: NotificationAction[] = this.channel === 'installer' ? [{ id: 'update', kind: 'open', label: 'update', to: '/settings/a-propos?update=1' }] : []
    const admins = this.db.select({ id: users.id }).from(users).where(eq(users.isAdmin, true)).all()
    for (const admin of admins) {
      await this.notifications.dispatch(admin.id, {
        kind: 'update',
        source: SOURCE,
        actions,
        push: {
          kind: 'update',
          title: `Sillage ${info.latest} is available`,
          body: 'See what changed in Settings › About.',
          url: '/settings/a-propos',
          tag: 'sillage-update',
          version: info.latest,
        },
        toast: { kind: 'update', version: info.latest },
      })
    }
    const updatedAt = Date.now()
    this.db.insert(appSettings).values({ key: NOTIFIED_KEY, value: info.latest, updatedAt })
      .onConflictDoUpdate({ target: appSettings.key, set: { value: info.latest, updatedAt } }).run()
  }
}
