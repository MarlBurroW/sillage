import type { machineGrants } from '@sillage/db'
import type { MachineAction, MachineTerminalResult } from '@sillage/protocol'
import type { WebSocket } from 'ws'
import { unauthorized } from '../errors.js'
import { TerminalError, type TerminalManager } from '../terminals/terminal-manager.js'
import { serveTerminal } from '../ws/terminal-hub.js'

type Grant = typeof machineGrants.$inferSelect
type Action = Extract<MachineAction, { action: 'terminal' }>
type Location = Pick<Action, 'projectId' | 'sessionId' | 'worktreeId'>
type Owned = Location & { projectId: string; grantId: string; root: string }

/** Opening a shell is explicit. Connecting to an existing project shell would also
 * expose its history and allow driving an unrelated process or action. */
export class MachineTerminals {
  private readonly shells = new Map<string, Owned>()
  constructor(private readonly manager?: TerminalManager) {}

  respond(grant: Grant, action: Action, root: string | null): MachineTerminalResult {
    const { request, projectId, sessionId, worktreeId } = action
    const manager = this.manager
    if (!grant.writable || !grant.access.includes('terminal') || !projectId || !root || !manager) throw unauthorized()
    const matches = (entry: Owned) => entry.grantId === grant.id && entry.projectId === projectId && entry.root === root &&
      entry.sessionId === sessionId && entry.worktreeId === worktreeId
    let opened: string | undefined
    try {
      if (request.kind === 'open') {
        const terminal = manager.open(projectId, root, undefined, grant.userId)
        this.shells.set(terminal.id, { grantId: grant.id, projectId, sessionId, worktreeId, root })
        opened = terminal.id
      } else if (request.kind === 'close') {
        const shell = this.shells.get(request.id)
        if (!shell || !matches(shell)) return { kind: 'error', code: 'missing' }
        this.shells.delete(request.id)
        manager.closeIn(projectId, request.id)
      }
      const items = []
      for (const [id, shell] of this.shells) {
        const terminal = manager.find(shell.projectId, id)
        if (!terminal) this.shells.delete(id)
        else if (matches(shell)) items.push({ id, title: terminal.title.slice(0, 512), alive: terminal.alive })
      }
      return { kind: 'terminals', items, opened }
    } catch (error) {
      return { kind: 'error', code: error instanceof TerminalError && error.code === 'too_many_terminals' ? 'limit' : 'failed' }
    }
  }

  viewer(grant: Grant, id: string, socket: WebSocket, current: (location: Location) => string | null) {
    const shell = this.shells.get(id)
    const manager = this.manager
    if (!shell || !manager || shell.grantId !== grant.id || !grant.writable || !grant.access.includes('terminal')) throw unauthorized()
    const allowed = () => {
      try {
        return this.shells.get(id) === shell && current(shell) === shell.root && !!manager.find(shell.projectId, id)
      } catch {
        return false
      }
    }
    if (!allowed()) throw unauthorized()
    serveTerminal(socket, manager, shell.projectId, id, allowed)
    return allowed
  }

  roots(grantId: string, projectId: string | null, sessionId: string, cwd: string | null) {
    const roots = new Map<number, string>()
    for (const [id, shell] of this.shells) {
      if (shell.grantId !== grantId || shell.projectId !== projectId || shell.sessionId !== sessionId || cwd !== shell.root) continue
      const pid = this.manager?.pidOf(id)
      if (pid) roots.set(pid, id)
    }
    return roots
  }

  revoke(grantId: string, keep?: string[]) {
    for (const [id, owned] of this.shells) {
      if (owned.grantId !== grantId || keep?.includes(owned.projectId)) continue
      this.shells.delete(id)
      this.manager?.close(id)
    }
  }
}
