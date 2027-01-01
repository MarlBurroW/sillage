import type { IncomingHttpHeaders } from 'node:http'
import type { WebSocket } from 'ws'
import { randomBytes, randomUUID } from 'node:crypto'
import { and, eq, gt, inArray, lt, sql } from 'drizzle-orm'
import { z } from 'zod'
import { machineGrants, machineLinks, projects, type Db } from '@sillage/db'
import { isSpawnTool, normalizeTopicName, MACHINE_FOLLOW_PAGE, writesGit, allowedMachineAccess, machineAccessSchema, machineProjectSelection, type MachineAccess, type MachineGrantEdit, MACHINE_INVITE_MINUTES, machineActionSchema, machineReplies, type MachineReply, type MachineAction, type MachineInvite, type Machines } from '@sillage/protocol'
import { sessionTokenHash } from '../auth/sessions.js'
import { badRequest, conflict, DomainError, notFound, unauthorized } from '../errors.js'
import { readableProjectsFilter, requireReadableProject } from '../projects/access.js'
import { decryptValue, encryptValue } from '../secrets/cipher.js'
import { MachineFiles, matchesFileReply } from './files.js'
import { LanRelocation, type Credentials } from './relocation.js'
import { MachineLan } from './lan.js'
import { lanOrigin, localAddresses, privateAddress } from './addresses.js'
import { machineName } from './discovery.js'
import { CHANNEL_HEADER, MachineChannels, connectChannel, readChannel, type MachineChannel } from './channels.js'
import { MachineWatches } from './watches.js'
import { MachinePreviews, previewNeedsTerminal } from './preview.js'
import { linkedPreview } from './preview-relay.js'
import { MachineTerminals } from './terminals.js'
import { allowed, machineWorkspace, overview, perform, type Runtime } from './operations.js'
import { ACTIVITY, AUTH, CLAIM, machineOrigin, requestPeer, type PeerRequest } from './transport.js'

const secret = () => randomBytes(32).toString('base64url')
const tokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/)
const receipt = z.object({
  version: z.literal(1), name: z.string().regex(/^[A-Za-z0-9-]{1,60}$/).nullable(),
  project: z.string().max(512).nullable(), projectCount: z.number().int().positive().max(5000).optional(), writable: z.boolean(), files: z.boolean().default(false), access: machineAccessSchema.default([]), token: tokenSchema,
})
type Selection = string[] | string | null
const changedAccess = () => conflict('machine_access_changed', 'Machine access changed. Refresh and try again.')
const invalid = () => badRequest('machine_code', 'Invalid invitation.')
const incompatible = () => conflict('machine_version', 'This Sillage uses an incompatible protocol.')
const missing = () => notFound('machine_missing', 'Link no longer available.')

// A rejected message must not put its text into the HTTP validation log.
export function parseMachineAction(payload: unknown): MachineAction {
  const action = machineActionSchema.safeParse(payload)
  if (!action.success) throw badRequest('machine_refused', 'Invalid machine request.')
  return action.data
}

export class MachinesService {
  readonly lan: MachineLan
  readonly relocation: LanRelocation
  private readonly files: MachineFiles
  private readonly previews?: MachinePreviews
  private readonly terminals: MachineTerminals
  private readonly watches = new MachineWatches()
  private readonly channels = new MachineChannels()

  constructor(private readonly db: Db, private readonly key: Buffer, private readonly peer: PeerRequest = requestPeer,
    private readonly runtime?: Runtime, private readonly channel = connectChannel) {
    this.relocation = new LanRelocation(db, key, peer)
    this.files = new MachineFiles(key)
    this.terminals = new MachineTerminals(runtime?.terminals)
    if (runtime) this.previews = new MachinePreviews(db, runtime, this.terminals)
    this.lan = new MachineLan(db, key, (path, auth, payload, signal) => this.receive(path, auth, payload, true, signal),
      (socket, headers) => this.acceptChannel(socket, headers, true))
  }

  acceptChannel(socket: WebSocket, headers: IncomingHttpHeaders, local = false) {
    socket.on('error', () => socket.terminate())
    try {
      if (!headers.authorization?.startsWith(AUTH) || headers.origin !== undefined || !this.runtime) throw unauthorized()
      const token = headers.authorization.slice(AUTH.length)
      const current = () => {
        const { grant } = this.authenticate(token, local)
        if (grant.expiresAt !== null || (target.kind !== 'watch' && (!grant.writable || !grant.access.includes(target.kind)))) throw unauthorized()
        return grant
      }
      const target = readChannel(headers[CHANNEL_HEADER])
      const grant = current()
      if (target.kind === 'watch') {
        this.watches.listen(this.db, this.runtime, socket, current)
        this.channels.add('grants:' + grant.id, socket, () => !!current())
        return
      }
      if (target.kind === 'preview') {
        if (!this.previews) throw unauthorized()
        const location = { projectId: target.projectId, sessionId: target.sessionId, worktreeId: null }
        const check = () => machineWorkspace(this.db, current(), location)
        const root = check()
        this.channels.add('grants:' + grant.id, socket, () => {
          try { return root === check() } catch { return false }
        })
        void this.previews.serve(grant, target, socket, check).catch(() => socket.close(4404, 'not_found'))
        return
      }
      const allowed = this.terminals.viewer(grant, target.id, socket, location => machineWorkspace(this.db, current(), location))
      this.channels.add('grants:' + grant.id, socket, allowed)
    } catch {
      socket.close(4401, 'unauthorized')
    }
  }

  async connectChannel(userId: string, id: string, target: MachineChannel) {
    const where = and(eq(machineLinks.id, id), eq(machineLinks.userId, userId))
    const link = this.db.select().from(machineLinks).where(where).get()
    if (!link || (target.kind !== 'watch' && (!link.writable || !link.access.includes(target.kind)))) throw unauthorized()
    const { token, certificate, origin } = JSON.parse(decryptValue(this.key, link))
    if (origin !== link.origin) throw missing()
    const socket = await this.channel(origin, token, certificate, target)
    const allowed = () => !!this.db.select({ id: machineLinks.id }).from(machineLinks).where(where).get()
    if (!allowed()) {
      socket.terminate()
      throw missing()
    }
    this.channels.add('links:' + id, socket, allowed)
    return socket
  }

  async openPreview(userId: string, id: string, projectId: string | null, sessionId: string, identity: string, secure: boolean, opener: string | null, path?: string) {
    if (!this.previews) throw unauthorized()
    const result = await this.activity(userId, id, { action: 'preview', projectId, sessionId })
    const { items } = machineReplies.preview.parse(result)
    const item = items.find(row => row.identity === identity)
    if (!item) throw notFound('preview_target_gone', 'The preview has stopped.')
    const relay = linkedPreview(JSON.stringify([id, projectId, sessionId, identity]), id, () =>
      this.connectChannel(userId, id, { kind: 'preview', projectId, sessionId, identity, port: item.port, from: item.from }))
    return this.previews.open(userId, path ? { ...item, path } : item, secure, opener, relay)
  }

  async stopChannels() {
    this.channels.close()
    await this.previews?.close()
  }

  receive(path: string, auth: string, payload: unknown, local = false, signal?: AbortSignal) {
    if (!auth.startsWith(AUTH)) throw unauthorized()
    const token = auth.slice(AUTH.length)
    if (path === CLAIM) return this.claim(token, local)
    if (path === ACTIVITY) return this.feed(token, payload, local, signal)
    throw unauthorized()
  }

  list(userId: string, origin: string | null, admin = false): Machines {
    const links = this.db.select({ id: machineLinks.id, name: machineLinks.name,
      accessVersion: machineLinks.accessVersion, writable: machineLinks.writable, files: machineLinks.files, access: machineLinks.access, origin: machineLinks.origin, project: machineLinks.project, projectCount: machineLinks.projectCount, pins: machineLinks.pins })
      .from(machineLinks).where(eq(machineLinks.userId, userId)).all()
    const grants = this.db.select({ id: machineGrants.id, label: machineGrants.label, local: machineGrants.local,
      expiresAt: machineGrants.expiresAt, accessVersion: machineGrants.accessVersion, writable: machineGrants.writable, files: machineGrants.files, access: machineGrants.access, projectIds: machineGrants.projectIds, project: projects.name })
      .from(machineGrants).leftJoin(projects, and(
        sql`json_array_length(${machineGrants.projectIds}) = 1`,
        eq(projects.id, sql`json_extract(${machineGrants.projectIds}, '$[0]')`),
        readableProjectsFilter(userId, { includeArchived: false }),
      ))
      .where(eq(machineGrants.userId, userId)).all()
    const lan = admin ? { address: this.lan.address, active: this.lan.active, addresses: localAddresses(), requests: this.lan.pairings.requests() } : null
    return { origin, lan, links, previewNeedsTerminal, grants: grants.filter((grant) => grant.expiresAt === null || grant.expiresAt > Date.now()) }
  }

  // Only an explicit null permits all projects. Never turn a missing or
  // inaccessible selection into that broader grant.
  private selection(userId: string, value: Selection) {
    if (value === null) return null
    const ids = machineProjectSelection.parse(typeof value === 'string' ? [value] : value).sort()
    if (ids.length === 1) requireReadableProject(this.db, ids[0]!, userId, { archived: 'exclude' })
    else {
      const visible = this.db.select({ id: projects.id }).from(projects).where(and(
        inArray(projects.id, ids), readableProjectsFilter(userId, { includeArchived: false }),
      )).all()
      if (visible.length !== ids.length) throw unauthorized()
    }
    return ids
  }

  invite(userId: string, origin: string | null, selection: Selection, label: string, writable = false, local = false, files = false, access: MachineAccess = []): MachineInvite {
    const cert = local && this.lan.active ? this.lan.certificate : null
    if (local) origin = cert && this.lan.address ? lanOrigin(this.lan.address) : null
    if (!origin) throw conflict('machine_address', 'This machine needs an HTTPS address.')
    const projectIds = this.selection(userId, selection)
    const token = secret()
    const expiresAt = Date.now() + MACHINE_INVITE_MINUTES * 60_000
    this.grant(userId, projectIds, label, writable, local, expiresAt, sessionTokenHash(token), files, access)
    return { code: 'sillage1 ' + origin + ' ' + token + (cert ? ' ' + cert : ''), expiresAt }
  }

  approve(userId: string, id: string, selection: Selection, label: string, writable: boolean, files = false, access: MachineAccess = []) {
    const projectIds = this.selection(userId, selection)
    const { pair, tokenHash } = this.lan.pairings.take(id)
    this.grant(userId, projectIds, label, writable, true, pair.expiresAt, tokenHash, files, access)
  }

  /** Only the granting account on this host can change rights. The other
   * end keeps the same credential and refreshes the catalog on reconnect. */
  changeGrant(userId: string, id: string, change: MachineGrantEdit) {
    const where = and(eq(machineGrants.id, id), eq(machineGrants.userId, userId))
    const grant = this.db.select().from(machineGrants).where(where).get()
    if (!grant || grant.expiresAt !== null) throw missing()
    if (grant.accessVersion !== change.accessVersion) throw changedAccess()
    const projectIds = change.projectIds === undefined ? grant.projectIds : this.selection(userId, change.projectIds)
    const projectsChanged = JSON.stringify(projectIds) !== JSON.stringify(grant.projectIds)
    const { writable, files } = change
    const access = allowedMachineAccess(change.access, writable, files, previewNeedsTerminal)
    if (!projectsChanged && grant.writable === writable && grant.files === files && grant.access.length === access.length &&
        grant.access.every(key => access.includes(key))) return
    const result = this.db.update(machineGrants).set({ writable, files, access, projectIds, accessVersion: grant.accessVersion + 1 })
      .where(and(where, eq(machineGrants.accessVersion, grant.accessVersion))).run()
    if (!result.changes) throw changedAccess()
    // Close the watch too. Its reconnect requests a fresh catalog even when
    // the host has no active sessions. Unrelated running CLI jobs continue.
    this.channels.remove('grants:' + id)
    if (projectsChanged || !files || !writable) this.files.revoke(id)
    if (!access.includes('terminal')) this.terminals.revoke(id)
    else if (projectsChanged && projectIds) this.terminals.revoke(id, projectIds)
  }

  private grant(userId: string, projectIds: string[] | null, label: string, writable: boolean, local: boolean, expiresAt: number, tokenHash: string, files: boolean, requested: MachineAccess) {
    this.db.delete(machineGrants).where(lt(machineGrants.expiresAt, Date.now())).run()
    const access = allowedMachineAccess(requested, writable, files, previewNeedsTerminal)
    this.db.insert(machineGrants).values({ id: randomUUID(), userId, projectIds, label, writable, files, access, local, expiresAt, tokenHash }).run()
  }

  async finish(userId: string, id: string) {
    const { pair, token, certificate } = this.lan.pairings.outgoingFor(userId, id)
    const result = await this.redeem(userId, lanOrigin(pair.address), token, certificate)
    this.lan.pairings.forget(id)
    return result
  }

  private authenticate(token: string, local: boolean) {
    if (!tokenSchema.safeParse(token).success) throw unauthorized()
    const grant = this.db.select().from(machineGrants).where(eq(machineGrants.tokenHash, sessionTokenHash(token))).get()
    if (!grant || grant.local !== local) throw unauthorized()
    if (grant.projectIds === null) return { grant, project: null }
    const project = this.db.select({ name: projects.name }).from(projects).where(allowed(grant)).limit(1).get()
    if (!project) throw unauthorized()
    return { grant, project: grant.projectIds.length === 1 ? project : null }
  }

  claim(code: string, local = false) {
    const { grant, project } = this.authenticate(code, local)
    const token = secret()
    // Compare and consume in one write. The invitation cannot read the feed, even after pairing.
    const changed = this.db.update(machineGrants).set({ tokenHash: sessionTokenHash(token), expiresAt: null })
      .where(and(eq(machineGrants.id, grant.id), eq(machineGrants.tokenHash, grant.tokenHash), gt(machineGrants.expiresAt, Date.now()))).run()
    if (!changed.changes) throw unauthorized()
    return { version: 1, project: project?.name ?? null, projectCount: grant.projectIds?.length, writable: grant.writable, files: grant.files, access: grant.access, name: local ? machineName() : null, token }
  }

  feed(token: string, payload: unknown = { action: 'list' }, local = false, signal?: AbortSignal) {
    const { grant } = this.authenticate(token, local)
    if (grant.expiresAt !== null) throw unauthorized()
    const action = parseMachineAction(payload)
    if (action.action === 'list') return overview(this.db, grant, this.runtime, action)
    if (!this.runtime) throw unauthorized()
    const recheck = () => {
      const current = this.authenticate(token, local).grant
      if (current.accessVersion !== grant.accessVersion) throw changedAccess()
      return current
    }
    if (action.action === 'preview') {
      if (!this.previews) throw unauthorized()
      return this.previews.list(grant, action, () => machineWorkspace(this.db, recheck(), { ...action, worktreeId: null }))
    }
    if (action.action === 'terminal') {
      const { projectId, sessionId, worktreeId } = action
      const result = this.terminals.respond(grant, action, machineWorkspace(this.db, grant, action))
      return { projectId, sessionId, worktreeId, result }
    }
    return perform(this.db, grant, this.runtime, action, recheck, this.files, signal)
      .then(result => { recheck(); return result })
  }

  async connect(userId: string, code: string, address?: string) {
    const [prefix, host, token, certificate, extra] = code.trim().split(/\s+/)
    const lan = host && /^https:\/\/([0-9.]+):[0-9]+$/.exec(host)?.[1]
    if (address && !privateAddress(address)) throw invalid()
    const origin = lan && certificate && host === lanOrigin(lan) && privateAddress(lan) ? lanOrigin(address || lan)
      : host && !address && !certificate && machineOrigin(host)
    if (prefix !== 'sillage1' || !origin || !token || !tokenSchema.safeParse(token).success || extra) throw invalid()
    return this.redeem(userId, origin, token, certificate)
  }

  private async redeem(userId: string, origin: string, token: string, certificate?: string) {
    if (this.db.select({ id: machineGrants.id }).from(machineGrants).where(eq(machineGrants.tokenHash, sessionTokenHash(token))).get()) {
      throw badRequest('machine_self', 'Use the invitation on another machine.')
    }
    const result = receipt.safeParse(await this.peer(origin, CLAIM, token, certificate))
    if (!result.success) throw incompatible()
    const id = randomUUID()
    const encrypted = encryptValue(this.key, JSON.stringify({ token: result.data.token, certificate, origin }))
    const { name, project, projectCount, writable, files } = result.data
    const access = allowedMachineAccess(result.data.access, writable, files)
    this.db.insert(machineLinks).values({ id, userId, origin, name: name ?? new URL(origin).hostname, project, projectCount, writable, files, access, ...encrypted }).run()
    return { id }
  }

  async activity(userId: string, id: string, action: MachineAction = { action: 'list', offset: 0 }, signal?: AbortSignal): Promise<MachineReply<MachineAction['action']>> {
    const where = and(eq(machineLinks.userId, userId), eq(machineLinks.id, id))
    const link = this.db.select().from(machineLinks).where(where).get()
    if (!link) throw missing()
    if ((action.action === 'organize' || action.action === 'topics' || (action.action === 'list' && action.archived)) &&
        (!link.writable || !link.access.includes('organize'))) throw unauthorized()
    if ((action.action === 'targets' || action.action === 'fork' || action.action === 'handoff' || action.action === 'mark' || action.action === 'receipt' || action.action === 'aside' || action.action === 'commands') && !link.writable) throw unauthorized()
    if ((action.action === 'file' || action.action === 'postFiles') && !link.files) throw unauthorized()
    if ((action.action === 'terminal' || action.action === 'preview' || action.action === 'actions') && (!link.writable || !link.access.includes(action.action))) throw unauthorized()
    if (action.action === 'worktree' && (!link.writable || !link.access.includes('worktrees'))) throw unauthorized()
    if (action.action === 'git' && (!link.access.includes(action.action) || (writesGit(action.request) && !link.writable))) throw unauthorized()
    if (action.action === 'file' && ['inspect', 'create', 'move', 'delete'].includes(action.request.kind)
      && (!link.access.includes('entries') || !link.writable)) {
      const { projectId, sessionId, worktreeId } = action
      return { projectId, sessionId, worktreeId, result: { kind: 'error', code: 'forbidden' } }
    }
    if (!link.writable && (action.action === 'toolBody' || (action.action === 'timeline' && action.parent))) throw unauthorized()
    if (action.action === 'timeline' && !link.files) delete action.files
    const credentials = JSON.parse(decryptValue(this.key, link)) as Credentials
    if (credentials.origin !== link.origin) throw missing()
    const reading = action.action === 'list' || action.action === 'timeline' || action.action === 'follow' || action.action === 'find' || action.action === 'thread'
    const read = this.peer(link.origin, ACTIVITY, credentials.token, credentials.certificate, action,
      reading || action.action === 'aside' || action.action === 'commands' || action.action === 'toolBody' || action.action === 'file' || action.action === 'git' ? signal : undefined)
    const data = await (reading && credentials.certificate ? read.catch(async error => {
      if (signal?.aborted || !(error instanceof DomainError) || error.code !== 'machine_offline') throw error
      // An in-flight read can finish after a sibling has repaired the link.
      // Keep that timeout from hiding a new request. Commands never get a retry.
      let moved = this.db.select().from(machineLinks).where(where).get()
      if (moved?.origin === link.origin) {
        const catalog = await this.relocation.recover(link, credentials, error)
        if (action.action === 'list' && action.catalog) return catalog
        moved = this.db.select().from(machineLinks).where(where).get()
      }
      if (!moved) throw missing()
      const current = JSON.parse(decryptValue(this.key, moved)) as Credentials
      if (signal?.aborted || current.origin !== moved.origin || current.certificate !== credentials.certificate ||
          current.token !== credentials.token || moved.origin === link.origin) throw error
      const fresh = action.action === 'timeline' ? { ...action, wait: false } : action
      return this.peer(current.origin, ACTIVITY, current.token, current.certificate, fresh, signal)
    }) : read)
    const current = this.db.select({ accessVersion: machineLinks.accessVersion }).from(machineLinks).where(where).get()
    if (!current) throw missing()
    if (current.accessVersion !== link.accessVersion && action.action !== 'list') throw changedAccess()
    if (action.action === 'follow') {
      const result = machineReplies.follow.safeParse(data)
      if (!result.success) throw incompatible()
      const { rows, next, tag, unchanged } = result.data
      if (unchanged) {
        if (!action.directory || !tag || tag !== action.known || rows.length || (next && next <= (action.after ?? ''))) throw incompatible()
        return result.data
      }
      if (!action.directory && rows.length > MACHINE_FOLLOW_PAGE) throw incompatible()
      // Reject missing progress instead of looping forever on a malformed page.
      if ((next && next !== rows.at(-1)?.id) || rows.some((row, i) =>
        (action.projectId && row.projectId !== action.projectId) ||
        row.id <= (rows[i - 1]?.id ?? action.after ?? '') || (!link.writable && (row.marks || row.silent || row.metrics || row.organize || row.topic)))) throw incompatible()
      return result.data
    }
    if (action.action === 'preview') {
      const result = machineReplies.preview.safeParse(data)
      if (!result.success || result.data.projectId !== action.projectId || result.data.sessionId !== action.sessionId) throw incompatible()
      return result.data
    }
    if (action.action === 'terminal') {
      const result = machineReplies.terminal.safeParse(data)
      if (!result.success || result.data.projectId !== action.projectId || result.data.sessionId !== action.sessionId ||
        result.data.worktreeId !== action.worktreeId) throw incompatible()
      return result.data
    }
    if (action.action === 'actions') {
      const result = machineReplies.actions.safeParse(data)
      if (!result.success || result.data.projectId !== action.projectId || result.data.sessionId !== action.sessionId ||
        result.data.worktreeId !== action.worktreeId) throw incompatible()
      const reply = result.data.result
      if (reply.kind !== 'error' && (reply.kind !== action.request.kind ||
        ('id' in reply && (!('id' in action.request) || reply.id !== action.request.id)))) throw incompatible()
      return result.data
    }
    if (action.action === 'git') {
      const result = machineReplies.git.safeParse(data)
      if (!result.success || result.data.projectId !== action.projectId || result.data.sessionId !== action.sessionId ||
        result.data.worktreeId !== action.worktreeId) throw incompatible()
      const expected = writesGit(action.request) ? 'updated' : action.request.kind === 'show' || action.request.kind === 'diff'
        ? 'patch' : action.request.kind
      if (result.data.result.kind !== 'error' && result.data.result.kind !== expected) throw incompatible()
      return result.data
    }
    if (action.action === 'file') {
      const result = machineReplies.file.safeParse(data)
      if (!result.success || !matchesFileReply(action, result.data)) throw incompatible()
      return result.data
    }
    if (action.action === 'postFiles') {
      const result = machineReplies.postFiles.safeParse(data)
      if (!result.success || ('id' in action.message && result.data.id !== action.message.id)) throw incompatible()
      return result.data
    }
    if (action.action === 'toolBody') {
      const result = machineReplies.toolBody.safeParse(data)
      if (!result.success || result.data.projectId !== action.projectId || result.data.id !== action.id
        || result.data.ref.position !== action.ref.position || result.data.ref.seq !== action.ref.seq
        || result.data.ref.parent?.position !== action.ref.parent?.position || result.data.ref.parent?.id !== action.ref.parent?.id
        || result.data.ref.field !== action.ref.field) throw incompatible()
      return result.data
    }
    if (action.action === 'topics') {
      const result = machineReplies.topics.safeParse(data)
      if (!result.success || result.data.projectId !== action.projectId) throw incompatible()
      const topics = result.data.result
      if ((topics.kind === 'list') !== (action.request.kind === 'list') ||
          (topics.kind === 'created' && action.request.kind === 'create' && topics.topic.name !== normalizeTopicName(action.request.name))) throw incompatible()
      return result.data
    }
    const result = machineReplies[action.action].safeParse(data)
    if (!result.success) throw incompatible()
    if ('sessions' in result.data) {
      // Only a list can advertise updated rights. A late reply must not
      // reinstate a permission that a newer catalog already revoked.
      const { accessVersion = 0, writable } = result.data
      if (accessVersion < current.accessVersion) throw changedAccess()
      const files = accessVersion > current.accessVersion ? !!result.data.files : link.files
      const access = accessVersion > current.accessVersion
        ? allowedMachineAccess(result.data.access ?? [], writable, files) : link.access
      if (accessVersion > current.accessVersion) {
        const projectCount = result.data.personal ? null : result.data.projects.length
        const project = projectCount === 1 ? result.data.projects[0]?.name ?? null : null
        this.db.update(machineLinks).set({ accessVersion, writable, files, access, project, projectCount }).where(where).run()
        this.previews?.forget(id)
      } else if (link.accessVersion !== current.accessVersion) throw changedAccess()
      if (!files) delete result.data.files
      if (result.data.access) result.data.access = result.data.access.filter(right => access.includes(right))
    }
    if ('projectId' in result.data && 'projectId' in action && result.data.projectId !== action.projectId) throw incompatible()
    if (action.action === 'worktree' && (!('name' in result.data) || result.data.name !== action.name)) throw incompatible()
    if (action.action === 'draft' && 'newTopic' in result.data && !link.access.includes('organize')) delete result.data.newTopic
    if (action.action === 'draft' && 'treeBase' in result.data && !link.access.includes('worktrees')) delete result.data.treeBase
    if ((action.action === 'fork' || action.action === 'handoff') && (!('source' in result.data) ||
        result.data.source !== action.source || result.data.requestId !== action.requestId ||
        (result.data.result.kind === 'created' && result.data.result.id === action.source))) throw incompatible()
    if (action.action === 'aside' && (!('answer' in result.data) || !('id' in result.data) || result.data.id !== action.id)) throw incompatible()
    if (action.action === 'commands' && (!('commands' in result.data) || result.data.agent !== action.agent
      || result.data.sessionId !== action.sessionId || result.data.worktreeId !== action.worktreeId
      || result.data.account !== action.account)) throw incompatible()
    if (action.action === 'receipt' && (!('clientMessageId' in result.data) || result.data.clientMessageId !== action.clientMessageId
      || (action.id && result.data.receivedIn && result.data.receivedIn !== action.id))) throw incompatible()
    if ('usage' in result.data && action.action === 'usage' && (result.data.account !== action.account || result.data.agent !== action.agent
      || (result.data.usage && result.data.usage.agent !== action.agent))) throw incompatible()
    if ('config' in result.data && (action.action === 'settings' || action.action === 'configure')) {
      if (result.data.sessionId !== (action.id ?? null)
        || result.data.config.agent !== action.agent || (result.data.applied && result.data.applied.agent !== action.agent)) throw incompatible()
    }
    if ('id' in result.data && (action.action === 'targets' || action.action === 'send' || action.action === 'control' || action.action === 'mark' || action.action === 'organize') && result.data.id !== action.id) throw incompatible()
    if ('session' in result.data && (action.action === 'thread' || action.action === 'timeline') &&
      (result.data.session.id !== action.id || result.data.session.projectId !== action.projectId)) throw incompatible()
    if (action.action === 'timeline' && 'page' in result.data &&
      (action.parent?.id !== result.data.parent?.id || action.parent?.position !== result.data.parent?.position ||
        (result.data.page && (result.data.page.spawn?.position !== action.parent?.position || result.data.page.spawn?.id !== action.parent?.id)) ||
        (result.data.page?.spawn && !isSpawnTool(result.data.page.spawn.name)) ||
        (result.data.page?.stopAgent && (result.data.page.stopAgent.parent.position !== action.parent?.position ||
          result.data.page.stopAgent.parent.id !== action.parent?.id || result.data.page.stopAgent.taskId !== result.data.page.spawn?.task?.id)) ||
        (action.parent && (!result.data.writable || result.data.page?.items.some(item => item.kind !== 'tool' && item.kind !== 'message'))))) throw incompatible()
    if ('sessions' in result.data && action.action === 'list' && action.projectId !== undefined &&
      result.data.sessions.some(row => row.projectId !== action.projectId)) throw incompatible()
    return result.data
  }

  setPins(userId: string, id: string, pins: string[]) {
    if (!this.db.update(machineLinks).set({ pins: [...new Set(pins)] })
      .where(and(eq(machineLinks.userId, userId), eq(machineLinks.id, id))).run().changes) throw missing()
  }

  remove(userId: string, kind: 'links' | 'grants', id: string) {
    const table = kind === 'links' ? machineLinks : machineGrants
    if (!this.db.delete(table).where(and(eq(table.userId, userId), eq(table.id, id))).run().changes) throw missing()
    this.channels.remove(kind + ':' + id)
    if (kind === 'links') this.previews?.forget(id)
    if (kind === 'grants') {
      this.files.revoke(id)
      this.terminals.revoke(id)
    }
  }
}
