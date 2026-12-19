import { homedir, hostname } from 'node:os'
import { count } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { users } from '@sillage/db'
import type { InstanceInfo, ReleaseHistory, UpdateStatus, VersionInfo } from '@sillage/protocol'
import { workingSessions } from '../../conversations/working.js'
import { instanceInfo } from '../../instance/profile.js'
import type { AppContext } from '../context.js'
import { UpdateError, UpdateExecutor } from '../../update/executor.js'
import { ContributorsChecker } from '../../update/contributors.js'
import { ReleaseChecker } from '../../update/release-checker.js'
import { conflict } from '../errors.js'
import { parseQuery, queryFlag } from '../query.js'
import { requireAdmin, requireUser } from '../require-user.js'

/** `?refresh=1` asks GitHub again instead of the hourly cache; administrators only. */
const versionQuerySchema = z.object({ refresh: queryFlag })

/** Installed version, update availability and update controls. Any signed-in user can check; only administrators can force a refresh or start an update. */
export function registerSystemRoutes(app: FastifyInstance, ctx: AppContext, checker = new ReleaseChecker()): void {
  const contributors = new ContributorsChecker()
  const executor = new UpdateExecutor(checker, app.log)

  // Public like health checks: the interface needs this before login, and the profile
  // reveals nothing visitors cannot infer from the screen. The absence of accounts
  // is equally visible: the login page would reveal it by rejecting everyone. The home
  // directory names the system account, so only signed-in users receive it.
  app.get('/api/system/instance', async (request): Promise<InstanceInfo> => {
    const info = instanceInfo()
    const [tally] = ctx.db.select({ total: count() }).from(users).all()
    return {
      ...info,
      // The tour's account step: what `/api/auth/setup` creates, where it exists.
      needsSetup: info.capabilities.passwordAuth && (tally?.total ?? 0) === 0,
      hostname: hostname(),
      ...(request.user ? { homeDir: homedir() } : {}),
    }
  })

  app.get(
    '/api/system/version',
    async (request): Promise<VersionInfo> => {
      const { refresh } = parseQuery(versionQuerySchema, request)
      if (refresh) requireAdmin(request)
      else requireUser(request)
      return checker.getVersionInfo(refresh)
    },
  )

  // Shares the version check's hourly cache, so opening the notes adds no GitHub request.
  app.get('/api/system/releases', async (request): Promise<ReleaseHistory> => {
    requireUser(request)
    return checker.getReleaseHistory()
  })

  app.get('/api/system/contributors', async (request) => {
    requireUser(request)
    return contributors.get()
  })

  app.post('/api/system/update', async (request, reply): Promise<UpdateStatus> => {
    requireAdmin(request)
    // The target comes from server state rather than the client: always update to
    // the latest known release, never an arbitrary version.
    const info = await checker.getVersionInfo()
    if (!info.updateAvailable || !info.latest) {
      throw conflict('no_update', 'No update is available.')
    }
    try {
      executor.start(info.latest)
    } catch (err) {
      if (err instanceof UpdateError) throw conflict(err.code, err.message)
      throw err
    }
    return reply.status(202).send(executor.getStatus())
  })

  app.get('/api/system/update/status', async (request): Promise<UpdateStatus> => {
    requireUser(request)
    // Read live: the confirmation says how many sessions an update would interrupt now.
    return { ...executor.getStatus(), workingSessions: workingSessions(ctx.db) }
  })
}
