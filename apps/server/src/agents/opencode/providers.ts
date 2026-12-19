import { homedir } from 'node:os'
import type {
  BeginOpencodeAttemptBody,
  ConnectOpencodeBody,
  OpencodeAttemptDto,
  OpencodeAttemptStatusDto,
  OpencodeConnectionDto,
  OpencodeFormFieldDto,
  OpencodeMethodDto,
  OpencodeNeedsAuthDto,
  OpencodeProviderDto,
} from '@sillage/protocol'
import { probeConfig } from './probe.js'
import { OpencodeHttpError, OpencodeServer } from './server.js'
import { readFilled } from './v2/catalog.js'
import { opencodeGeneration } from './version-guard.js'

/**
 * Model providers of OpenCode 2, connected and disconnected through an OpenCode server of
 * Sillage's own, like the catalogs. OpenCode stores the credentials in its own database for the
 * machine's user; Sillage relays a typed key once, or follows a sign-in, and reads back only
 * names and IDs. `GET /api/credential` returns keys in clear text (probed 2.4.2), so it is never
 * read: the integration list already names each saved credential.
 *
 * The server is kept for a short while instead of started per request: a sign-in lives in the
 * process that began it (its pending attempt, and for browser sign-ins the local port the page
 * redirects to), and a settings visit reads the list several times.
 */

/** How long the server outlives its last request when no sign-in is pending. */
const IDLE_MS = 20_000
/** Left after an attempt's own deadline, so its last status still reads from OpenCode. */
const EXPIRY_GRACE_MS = 5_000

interface NativeStatus { status?: string; message?: string; url?: string }

interface Integration {
  id: string
  name: string
  methods: ({ type: string; id?: string; label?: string; form?: unknown; command?: string[] })[]
  connections: (
    | { type: 'credential'; id: string; label: string; method: 'key' | 'oauth' | 'external'; status?: NativeStatus; experimental?: { identity?: string } }
    | { type: 'env'; name: string; status?: NativeStatus }
  )[]
}

interface NativeAttempt {
  attemptID: string
  url?: string
  instructions?: string
  /** Not in every release: 2.5.1 leaves it out, the Google plan sign-in sets it when it is there. */
  notice?: string
  mode?: 'auto' | 'code'
  paste?: boolean
  time: { expires: number }
}

interface Attempt {
  providerId: string
  kind: 'oauth' | 'command'
  expiresAt: number
  /** Ends when the user brings a code back, not when OpenCode sees the sign-in end. */
  byCode: boolean
  /** The code was accepted: OpenCode may already have forgotten the attempt. */
  completed: boolean
}

export class OpencodeProvidersUnsupported extends Error {
  constructor() {
    super('Connecting providers from Sillage needs OpenCode 2.')
  }
}

export class OpencodeProviders {
  private server: Promise<OpencodeServer> | null = null
  /** The kept server once it is up: what `close` waits for. */
  private up: OpencodeServer | null = null
  private users = 0
  private idle: NodeJS.Timeout | null = null
  private readonly attempts = new Map<string, Attempt>()

  constructor(
    private readonly executable: () => Promise<string>,
    /** A connection changes which models exist: the catalogs read them again. */
    private readonly changed: () => void,
    /** Providers declared in Sillage, as OpenCode's `providers` configuration. */
    private readonly declared: () => Record<string, unknown> = () => ({}),
  ) {}

  /** Connected providers first, then by name. */
  list(): Promise<OpencodeProviderDto[]> {
    return this.with(async (server) => {
      const custom = new Set(Object.keys(this.declared()))
      return (await loaded(server)).map((integration) => toProvider(integration, custom.has(integration.id))).sort((a, b) =>
        Number(b.connections.length > 0) - Number(a.connections.length > 0) || a.name.localeCompare(b.name))
    })
  }

  async connect(providerId: string, body: ConnectOpencodeBody): Promise<void> {
    await this.with(async (server) => {
      // A fresh server knows no integration until the list has loaded: "Integration not found"
      // otherwise (probed 2.4.2).
      await loaded(server)
      const shared = { ...(body.answer ? { answer: body.answer } : {}), ...(body.label ? { label: body.label } : {}) }
      if (body.method === 'key') await server.post(`${integrationPath(providerId)}/connect/key`, { key: body.key, ...shared })
      else await server.post(`${integrationPath(providerId)}/connect/external`, { methodID: body.methodId, ...shared })
    })
    this.changed()
  }

  /** Starts a sign-in the user finishes elsewhere. The server stays up until it ends or expires. */
  begin(providerId: string, body: BeginOpencodeAttemptBody): Promise<OpencodeAttemptDto> {
    return this.with(async (server) => {
      await loaded(server)
      const label = body.label ? { label: body.label } : {}
      const { data } = body.method === 'oauth'
        ? await server.post<{ data: NativeAttempt }>(`${integrationPath(providerId)}/connect/oauth`,
          { methodID: body.methodId, ...(body.answer ? { answer: body.answer } : {}), ...label })
        : await server.post<{ data: NativeAttempt }>(`${integrationPath(providerId)}/connect/command`, { methodID: body.methodId, ...label })
      this.attempts.set(data.attemptID, { providerId, kind: body.method, expiresAt: data.time.expires, byCode: data.mode === 'code', completed: false })
      return {
        id: data.attemptID,
        url: data.url ?? null,
        instructions: data.instructions ?? null,
        notice: data.notice ?? null,
        // An automatic attempt ends when the page redirects to a port on OpenCode's machine. A
        // browser elsewhere cannot reach it: `paste` says the landing address can be brought back.
        input: data.mode === 'code' ? 'code' : data.paste ? 'redirect' : 'none',
        expiresAt: data.time.expires,
      }
    })
  }

  async status(attemptId: string): Promise<OpencodeAttemptStatusDto> {
    const attempt = this.attempts.get(attemptId)
    // Unknown here: it ended, or the server that held it is gone.
    if (!attempt) return { status: 'expired', message: null }
    if (attempt.completed) return this.finish(attemptId, { status: 'complete', message: null })
    try {
      const { data } = await this.with((server) =>
        server.get<{ data: { status: OpencodeAttemptStatusDto['status']; message?: string } }>(attemptPath(attemptId, attempt)))
      const status = { status: data.status, message: data.message ?? null }
      return data.status === 'pending' ? status : this.finish(attemptId, status)
    } catch (err) {
      if (err instanceof OpencodeHttpError && err.status === 404) return this.finish(attemptId, { status: 'expired', message: null })
      throw err
    }
  }

  /** Brings back what the sign-in page gave: a code, or the address it redirected to. */
  async complete(attemptId: string, code: string): Promise<void> {
    const attempt = this.attempts.get(attemptId)
    if (!attempt || attempt.kind !== 'oauth') throw new OpencodeHttpError('This sign-in has expired: start it again.', 404, null)
    await this.with((server) => server.post(`${attemptPath(attemptId, attempt)}/complete`, { code }))
    // A code-based attempt is stored by this request, and OpenCode may forget it at once; an
    // automatic one only reports through its status, which the interface keeps polling.
    if (attempt.byCode) attempt.completed = true
  }

  async cancel(attemptId: string): Promise<void> {
    const attempt = this.attempts.get(attemptId)
    if (!attempt) return
    this.attempts.delete(attemptId)
    // Already over on OpenCode's side is as good as cancelled.
    await this.with((server) => server.request('DELETE', attemptPath(attemptId, attempt))).catch(() => undefined)
  }

  async disconnect(credentialId: string): Promise<void> {
    await this.with((server) => server.request('DELETE', credentialPath(credentialId)))
    this.changed()
  }

  /** Forgets every account of a provider, before Sillage stops declaring it. */
  async disconnectAll(providerId: string): Promise<void> {
    await this.with(async (server) => {
      const integration = (await loaded(server)).find((entry) => entry.id === providerId)
      for (const connection of integration?.connections ?? []) {
        if (connection.type === 'credential') await server.request('DELETE', credentialPath(connection.id))
      }
    })
    this.changed()
  }

  /** Makes this account the one OpenCode uses for its provider. */
  async activate(credentialId: string): Promise<void> {
    await this.with((server) => server.post(`${credentialPath(credentialId)}/activate`))
    this.changed()
  }

  async rename(credentialId: string, label: string): Promise<void> {
    await this.with((server) => server.request('PATCH', credentialPath(credentialId), { label }))
  }

  /**
   * Stops the kept server: what Sillage declares changed, or the binary is about to be replaced.
   * A sign-in in progress is lost with it and reads as expired.
   */
  reset(): void {
    if (this.idle) clearTimeout(this.idle)
    this.idle = null
    this.attempts.clear()
    const server = this.server
    this.server = null
    this.up = null
    // A server that failed to start has nothing to close.
    if (server) server.then((started) => started.close()).catch(() => undefined)
  }

  /**
   * Stops for good, at shutdown. Waits for a server that is up until its process is gone, which
   * `OpencodeServer.close` bounds; one still starting is closed once up, without the shutdown
   * waiting for its start.
   */
  async close(): Promise<void> {
    const up = this.up
    this.reset()
    await up?.close()
  }

  private finish(attemptId: string, status: OpencodeAttemptStatusDto): OpencodeAttemptStatusDto {
    this.attempts.delete(attemptId)
    if (status.status === 'complete') this.changed()
    return status
  }

  private async with<T>(read: (server: OpencodeServer) => Promise<T>): Promise<T> {
    const binary = await this.executable()
    if ((await opencodeGeneration(binary)) !== 2) throw new OpencodeProvidersUnsupported()
    this.users++
    if (this.idle) clearTimeout(this.idle)
    this.idle = null
    try {
      return await read(await this.started(binary))
    } finally {
      this.users--
      this.rest()
    }
  }

  private started(binary: string): Promise<OpencodeServer> {
    if (this.server) return this.server
    const starting: Promise<OpencodeServer> = OpencodeServer.start({
      binary,
      cwd: homedir(),
      generation: 2,
      config: probeConfig(2, this.declared()),
      // The process died under us: the next request starts another, pending sign-ins are gone.
      onExit: () => {
        if (this.server !== starting) return
        this.server = null
        this.up = null
        this.attempts.clear()
      },
    })
    this.server = starting
    starting.then(
      (server) => { if (this.server === starting) this.up = server },
      () => { if (this.server === starting) this.server = null },
    )
    return starting
  }

  /** Schedules the server's end: soon when nothing is pending, after the last sign-in's deadline otherwise. */
  private rest(): void {
    if (this.users > 0 || !this.server) return
    if (this.idle) clearTimeout(this.idle)
    const now = Date.now()
    for (const [id, attempt] of this.attempts) if (attempt.expiresAt + EXPIRY_GRACE_MS <= now) this.attempts.delete(id)
    const until = Math.max(now + IDLE_MS, ...[...this.attempts.values()].map((attempt) => attempt.expiresAt + EXPIRY_GRACE_MS))
    this.idle = setTimeout(() => {
      this.idle = null
      if (this.users > 0) return
      // A sign-in began while the timer ran: wait for it too.
      if ([...this.attempts.values()].some((attempt) => attempt.expiresAt + EXPIRY_GRACE_MS > Date.now())) this.rest()
      else this.reset()
    }, until - now)
    this.idle.unref()
  }
}

const integrationPath = (id: string) => `/api/integration/${encodeURIComponent(id)}`
const credentialPath = (id: string) => `/api/credential/${encodeURIComponent(id)}`
const attemptPath = (id: string, attempt: Attempt) =>
  `${integrationPath(attempt.providerId)}/connect/${attempt.kind}/${encodeURIComponent(id)}`

/** Servers whose integration list has been seen to stop growing. */
const settled = new WeakSet<OpencodeServer>()

/**
 * Like every 2.x list, the first read starts a lazy load and may come back empty. This one also
 * fills in passes (probed 2.5.1: 333, 339, then 340 entries within a second of the start), so a
 * server's first list is read until two reads in a row agree. Best effort: a last pass that comes
 * later only adds a few providers, which the next read shows.
 */
async function loaded(server: OpencodeServer): Promise<Integration[]> {
  let list = await readFilled<Integration>(server, '/api/integration')
  if (settled.has(server)) return list
  for (let reads = 0; reads < 6; reads++) {
    await new Promise((resolve) => setTimeout(resolve, 300))
    const next = (await server.get<{ data: Integration[] }>('/api/integration')).data
    const same = next.length === list.length
    list = next
    if (same) break
  }
  settled.add(server)
  return list
}

const needsAuth = (status: NativeStatus | undefined): OpencodeNeedsAuthDto | null =>
  status?.status === 'needs_auth' ? { message: status.message ?? '', url: status.url ?? null } : null

function toProvider(integration: Integration, custom: boolean): OpencodeProviderDto {
  // OpenCode lists a provider's active account first (probed 2.5.1: activating one moves it to
  // the head), which spares reading `GET /api/credential` and its secrets to learn it.
  let first = true
  return {
    id: integration.id,
    name: integration.name,
    custom,
    methods: integration.methods.flatMap(toMethod),
    connections: integration.connections.map((connection): OpencodeConnectionDto => {
      if (connection.type === 'env') return { type: 'env', name: connection.name, needsAuth: needsAuth(connection.status) }
      const active = first
      first = false
      return {
        type: 'credential',
        id: connection.id,
        label: connection.label,
        method: connection.method,
        active,
        identity: connection.experimental?.identity ?? null,
        needsAuth: needsAuth(connection.status),
      }
    }),
  }
}

function toMethod(method: Integration['methods'][number]): OpencodeMethodDto[] {
  if (method.type === 'key') return [{ type: 'key', label: method.label ?? null, fields: toFields(method.form) }]
  // The other methods are named by an ID; one without it cannot be started.
  if (!method.id) return []
  const named = { id: method.id, label: method.label ?? method.id }
  if (method.type === 'oauth' || method.type === 'external') return [{ type: method.type, ...named, fields: toFields(method.form) }]
  if (method.type === 'command') return [{ type: 'command', ...named, command: method.command ?? [] }]
  // `env`, and whatever a later OpenCode adds: nothing to start from here.
  return []
}

const FIELD_TYPES = new Set(['string', 'number', 'integer', 'boolean', 'multiselect'])

/**
 * A method's form, reduced to what the dialog renders. A field of a type unknown here is left
 * out: if OpenCode requires it, its own refusal names the field.
 */
function toFields(form: unknown): OpencodeFormFieldDto[] {
  if (!Array.isArray(form)) return []
  return form.flatMap((raw): OpencodeFormFieldDto[] => {
    const field = raw as Record<string, unknown>
    if (typeof field.key !== 'string' || typeof field.type !== 'string' || !FIELD_TYPES.has(field.type)) return []
    const text = (value: unknown) => (typeof value === 'string' && value ? value : null)
    const fallback = field.default
    return [{
      key: field.key,
      type: field.type as OpencodeFormFieldDto['type'],
      title: text(field.title),
      description: text(field.description),
      required: field.required === true,
      placeholder: text(field.placeholder),
      options: Array.isArray(field.options)
        ? field.options.flatMap((option: { value?: unknown; label?: unknown; description?: unknown }) =>
          typeof option?.value === 'string' ? [{ value: option.value, label: text(option.label) ?? option.value, description: text(option.description) }] : [])
        : [],
      custom: field.custom === true,
      default: typeof fallback === 'string' || typeof fallback === 'number' || typeof fallback === 'boolean'
        ? fallback
        : Array.isArray(fallback) ? fallback.filter((entry): entry is string => typeof entry === 'string') : null,
      hidden: field.hidden === true,
      when: Array.isArray(field.when)
        ? field.when.flatMap((when: { key?: unknown; op?: unknown; value?: unknown }) =>
          typeof when?.key === 'string' && (when.op === 'eq' || when.op === 'neq')
            && (typeof when.value === 'string' || typeof when.value === 'number' || typeof when.value === 'boolean')
            ? [{ key: when.key, op: when.op, value: when.value }] : [])
        : [],
    }]
  })
}
