import { createHmac, randomBytes } from 'node:crypto'
import type { Db, machineGrants } from '@sillage/db'
import type { MachineAction, MachinePreview, MachineReply } from '@sillage/protocol'
import type { WebSocket } from 'ws'
import { conflict, unauthorized } from '../errors.js'
import { previewListeners, type Loopback } from '../platform/listening-ports.js'
import { PreviewService, type LinkedPreview } from '../previews/service.js'
import { previewTargets } from '../previews/targets.js'
import { LAN_PORT } from './addresses.js'
import type { MachineChannel } from './channels.js'
import type { Runtime } from './operations.js'
import { serveMachinePreview } from './preview-relay.js'
import type { MachineTerminals } from './terminals.js'

export const previewNeedsTerminal = process.platform !== 'linux'

type Destination = { item: MachinePreview; host: Loopback }
type Grant = typeof machineGrants.$inferSelect
type Scope = Pick<Extract<MachineAction, { action: 'preview' }>, 'projectId' | 'sessionId'>

/** Linux Services know which session owns a process. For a terminal we can
 * follow its own child tree on all three platforms, including Desktop. */
export class MachinePreviews {
  private readonly key = randomBytes(32)
  private desktop?: Promise<PreviewService>
  private readonly scans = new Map<string, Promise<Destination[]>>()

  constructor(private readonly db: Db, private readonly runtime: Runtime, private readonly terminals: MachineTerminals) {}

  private async discover(grant: Grant, location: Scope, current: () => string | null, from?: MachinePreview['from']) {
    if (!grant.writable || !grant.access.includes('preview')) throw unauthorized()
    const { sessionId, projectId } = location
    const cwd = current()
    // The source is only a hint to narrow the search. A module requested from a
    // terminal need not enumerate every systemd service (and vice versa).
    const roots = from === 'session' ? new Map<number, string>() : this.terminals.roots(grant.id, projectId, sessionId, cwd)
    // Share an in-flight lookup for the burst of modules behind a page load. Never
    // reuse a finished lookup for a later request, even on the same connection.
    const key = JSON.stringify([grant.id, projectId, sessionId, cwd, from, [...roots]])
    let scan = this.scans.get(key)
    if (!scan) {
      scan = this.scan(grant, location, cwd, roots, from).finally(() => this.scans.delete(key))
      this.scans.set(key, scan)
    }
    const items = await scan
    if (current() !== cwd) throw unauthorized()
    return items
  }

  private async scan(grant: Grant, { sessionId, projectId }: Scope, cwd: string | null, roots: Map<number, string>, from?: MachinePreview['from']) {
    const { config, previews } = this.runtime
    const excluded = [config.server.port, LAN_PORT, ...(previews ? [previews.listenerPort] : [])]
    const [targets, { listeners, trees }] = await Promise.all([
      from === 'terminal' ? [] : previewTargets({ db: this.db, config }, excluded, grant.userId, false, true),
      previewListeners([...roots.keys()]),
    ])
    const found = new Map<number, Destination>()
    const add = (port: number, owner: string, from: MachinePreview['from'], label: string, path: string | null) => {
      const binding = listeners.get(port)
      if (!binding || excluded.includes(port) || found.has(port)) return
      const proof = JSON.stringify([grant.id, projectId, sessionId, cwd, owner, port, binding.host, binding.owner])
      const identity = createHmac('sha256', this.key).update(proof).digest('hex')
      found.set(port, { host: binding.host, item: { port, identity, from, label: label.slice(0, 512), path } })
    }
    for (const target of targets) {
      if (target.conversationId !== sessionId || target.projectId !== projectId || !target.stopId) continue
      add(target.port, target.stopId, 'session', target.title ?? target.label, target.path)
    }
    for (const [pid, ports] of trees) {
      const id = roots.get(pid)
      if (!id || this.runtime.terminals.pidOf(id) !== pid) continue
      for (const port of ports) add(port, 'terminal:' + id, 'terminal', '', null)
    }
    return [...found.values()].slice(0, 128)
  }

  async list(grant: Grant, location: Scope, current: () => string | null): Promise<MachineReply<'preview'>> {
    const destinations = await this.discover(grant, location, current)
    return { projectId: location.projectId, sessionId: location.sessionId, items: destinations.map(row => row.item),
      discovery: !previewNeedsTerminal }
  }

  async serve(grant: Grant, target: Extract<MachineChannel, { kind: 'preview' }>, socket: WebSocket, current: () => string | null) {
    const destinations = await this.discover(grant, target, current, target.from)
    const match = destinations.find(({ item }) => item.identity === target.identity && item.port === target.port)
    if (!match) throw unauthorized()
    if (socket.readyState === socket.OPEN) serveMachinePreview(socket, match.host, target.port)
  }

  async open(userId: string, item: MachinePreview, secure: boolean, opener: string | null, relay: LinkedPreview) {
    let service = this.runtime.previews
    if (!service) {
      // Desktop normally opens a local app directly. Here it needs a separate
      // loopback origin, with the same per-viewer sign-in as Server.
      this.desktop ??= (async () => {
        const proxy = new PreviewService(this.db, this.runtime.config, true)
        await proxy.listen()
        return proxy
      })().catch(error => { this.desktop = undefined; throw error })
      service = await this.desktop
    }
    if (!service.domain() || !service.listening) throw conflict('previews_unconfigured', 'No preview listener.')
    return service.open(userId, item.port, secure, item.path ?? undefined, opener, relay)
  }

  forget(linkId: string) {
    this.runtime.previews?.forgetLink(linkId)
    this.desktop?.then(service => service.forgetLink(linkId)).catch(() => {})
  }

  async close() {
    await this.desktop?.then(service => service.close(), () => {})
  }
}
