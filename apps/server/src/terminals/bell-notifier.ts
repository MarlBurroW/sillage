import { eq } from 'drizzle-orm'
import { projects } from '@sillage/db'
import { terminalPath } from '@sillage/protocol'
import type { AppContext } from '../context.js'
import { findReadableProject } from '../projects/access.js'
import type { Notifications } from '../notifications/dispatcher.js'
import type { TerminalBell } from './terminal-manager.js'
import { subsystemLogger, type Logger } from '../logging/logger.js'

/**
 * A bell from a terminal nobody watches becomes a notification: a long build that ends with
 * `printf '\a'`, a program that rings for attention. It goes to whoever opened the terminal, or to
 * the project's owner for runs nobody in particular started, and repeats of one terminal merge.
 */
export function notifyTerminalBells(ctx: AppContext, notifications: Notifications, logger: Logger = subsystemLogger('terminals')): (bell: TerminalBell) => void {
  return (bell) => {
    const project = ctx.db
      .select({ name: projects.name, ownerId: projects.ownerId })
      .from(projects)
      .where(eq(projects.id, bell.projectId))
      .get()
    if (!project) return
    // The opener may have left a shared project since.
    const recipient = bell.openedBy && findReadableProject(ctx.db, bell.projectId, bell.openedBy, { archived: 'include' }) ? bell.openedBy : project.ownerId
    const { terminal } = bell
    void notifications
      .dispatch(recipient, {
        kind: 'terminal',
        source: { type: 'system', id: `terminal:${terminal.id}` },
        projectId: bell.projectId,
        push: {
          kind: 'terminal',
          title: 'A terminal rang',
          body: `${terminal.title} · ${project.name}`,
          url: terminalPath(bell.projectId, terminal.id),
          tag: `terminal-bell-${terminal.id}`,
        },
        toast: {
          kind: 'terminal',
          projectId: bell.projectId,
          projectName: project.name,
          terminalId: terminal.id,
          terminalTitle: terminal.title,
        },
      })
      .catch((err: unknown) => logger.warn({ err, terminalId: terminal.id }, 'terminal bell notification failed'))
  }
}
