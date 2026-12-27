import { hashKey, type QueryClient, type QueryKey } from '@tanstack/react-query'
import type { AgentAvailabilityListDto, ConversationDto, ProjectDto } from '@sillage/protocol'
import { rememberAgents } from './agent-identities'
import { JOURNAL_CACHE_BYTES, threadSnapshotKey, threadSnapshotKeys, type ThreadSnapshot } from './cache-budget'
import { attempt, currentAccount } from './persisted-map'
import { queryKeys } from './query-keys'

/**
 * What the app shows first, kept on the device: the next launch draws its last screen from here
 * before asking the server anything, then rereads all of it. A phone closes an app several times a
 * day, and a tailnet or a lift can leave the server out of reach for a while: neither should cost
 * more than a notice.
 *
 * Only query answers and folded threads the app already holds, each account's under its own key.
 * They are the account's conversations, code included: signing out and an ended session erase them.
 * Never a source: everything read here is stale from the start and replaced by the server's answer.
 */

/** Nothing the page asked may still be running, so nothing here may claim to be. */
const atRest = (list: ConversationDto[]) => list.map((entry): ConversationDto =>
  entry.status === 'running' || entry.status === 'awaiting_input' ? { ...entry, status: 'idle' } : entry)

/** The names and marks of the agents an administrator added are read out of this list, not from the query: they come back with it. */
const withNames = (list: AgentAvailabilityListDto) => {
  rememberAgents(list)
  return list
}

/**
 * Every query kept, by key; a shorter key keeps its whole family. Threads are apart: they are
 * large, and only one is needed to draw the first screen. `revive` corrects what time made wrong.
 */
const KEPT: readonly { key: QueryKey; revive?: (data: never) => unknown }[] = [
  { key: queryKeys.auth.me() },
  { key: queryKeys.system.instance() },
  { key: queryKeys.userSettings.root() },
  { key: queryKeys.projects.root(), revive: (list: ProjectDto[]) => list.map((entry) => ({ ...entry, activeTerminals: 0 })) },
  { key: queryKeys.conversations.visible(), revive: atRest },
  // What the rows of the session list say beside a title: their topic and their worktree.
  { key: queryKeys.topics.root() },
  { key: queryKeys.worktreeStatus.root() },
  { key: queryKeys.agents.availability(), revive: withNames },
]

const DATABASE = 'sillage'
const QUERIES = 'queries'
const THREADS = 'threads'
/** The threads kept and their weight, so that evicting one reads none. */
const THREAD_INDEX = '#threads'
const MAX_THREADS = 20
const MAX_THREAD_BYTES = 24 * 1024 * 1024
/** Writes wait for the end of a burst: a running turn rereads the lists again and again. */
const WRITE_DELAY_MS = 1_500
/** A database that does not open is never worth more waiting than the server itself. */
const OPEN_TIMEOUT_MS = 700

/**
 * Identifies the shape of what is stored (see `localShape` in vite.config.ts): a build whose
 * protocol or fold differs starts from nothing rather than read another build's data.
 */
const SHAPE = typeof __LOCAL_SHAPE__ === 'undefined' ? 'test' : __LOCAL_SHAPE__

type Kept = { shape: string; key: QueryKey; data: unknown }
type ThreadIndex = { id: string; at: number; bytes: number }[]

const done = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
  request.onsuccess = () => resolve(request.result)
  request.onerror = () => reject(request.error)
})
const committed = (transaction: IDBTransaction) => new Promise<void>((resolve, reject) => {
  transaction.oncomplete = () => resolve()
  transaction.onabort = () => reject(transaction.error)
  transaction.onerror = () => reject(transaction.error)
})

let opening: Promise<IDBDatabase | null> | null = null
/** Null wherever storage is refused (private browsing, a full disk): the app then starts as before. */
function database(): Promise<IDBDatabase | null> {
  opening ??= new Promise<IDBDatabase | null>((resolve) => {
    const request = attempt(() => indexedDB.open(DATABASE, 1))
    if (!request) return resolve(null)
    request.onupgradeneeded = () => {
      request.result.createObjectStore(QUERIES)
      request.result.createObjectStore(THREADS)
    }
    request.onsuccess = () => {
      // Another tab upgrading or deleting it must not wait for this one.
      request.result.onversionchange = () => { request.result.close(); opening = null }
      resolve(request.result)
    }
    request.onerror = () => resolve(null)
  })
  return opening
}

/** Every key of one account: arrays sort after strings, so an empty one closes the range. */
const ofAccount = (account: string) => IDBKeyRange.bound([account], [account, []])

let index: ThreadIndex = []
/** Moves when everything is erased: what was being read or written before that is dropped. */
let era = 0
/** Set while a value goes from the device to the cache, which must not send it back. */
let reviving = false
/** Queries that hold what the device kept, corrected since by the app or not: the server has yet to answer them. */
const unanswered = new Set<string>()

/** Whether what this query holds comes from the server, and not from the last visit. */
export function isAnswered(client: QueryClient, key: QueryKey): boolean {
  const hash = hashKey(key)
  return client.getQueryCache().get(hash)?.state.data !== undefined && !unanswered.has(hash)
}

function adopt(client: QueryClient, key: QueryKey, data: unknown): void {
  // An answer that came meanwhile is newer than anything kept.
  if (client.getQueryData(key) !== undefined) return
  reviving = true
  try {
    unanswered.add(hashKey(key))
    // As old as can be: stale whatever its own lifetime says.
    client.setQueryData(key, data, { updatedAt: 0 })
  } finally {
    reviving = false
  }
}

/** Exported for its test: only this file reads the device. */
export function adoptQuery(client: QueryClient, { key, data }: Kept): void {
  const rule = KEPT.find((entry) => entry.key.every((part, position) => part === key[position]))
  if (!rule || data === undefined || data === null) return
  // An answer that came meanwhile is newer than anything kept, and so are the names it gave.
  if (client.getQueryData(key) !== undefined) return
  const revived = attempt(() => rule.revive ? rule.revive(data as never) : data)
  if (revived === undefined) return
  adopt(client, key, revived)
  // Stale whatever its own lifetime says: the server is asked again as soon as something shows it.
  client.getQueryCache().find({ queryKey: key, exact: true })?.invalidate()
}

function adoptThread(client: QueryClient, conversationId: string, thread: ThreadSnapshot): void {
  client.setQueryDefaults(threadSnapshotKeys, { gcTime: Infinity })
  adopt(client, threadSnapshotKey(conversationId), thread)
}

/**
 * Before the first render: the lists and settings, and the thread about to be shown. Resolves in
 * any case, with nothing read when the device has nothing or takes too long.
 */
export async function openLocalStore(client: QueryClient, first: string | null): Promise<void> {
  const account = currentAccount()
  watch(client)
  if (!account) return
  let late = false
  const read = async () => {
    const db = await database()
    if (!db || late) return
    const transaction = db.transaction([QUERIES, THREADS])
    const rows = await done(transaction.objectStore(QUERIES).getAll(ofAccount(account)) as IDBRequest<Kept[]>)
    if (late) return
    if (rows.some((row) => row?.shape !== SHAPE)) return void forgetLocalStore()
    index = (rows.find((row) => row.key[0] === THREAD_INDEX)?.data as ThreadIndex | undefined) ?? []
    for (const row of rows) adoptQuery(client, row)
    const thread = first && index.some((entry) => entry.id === first)
      ? await done(transaction.objectStore(THREADS).get([account, first]) as IDBRequest<ThreadSnapshot | undefined>)
      : undefined
    if (first && thread && !late) adoptThread(client, first, thread)
  }
  await Promise.race([
    read().catch(() => undefined),
    new Promise<void>((resolve) => setTimeout(() => { late = true; resolve() }, OPEN_TIMEOUT_MS)),
  ])
}

/** One kept thread, for a conversation opened before its turn to be warmed came. */
export async function keptThread(conversationId: string): Promise<ThreadSnapshot | null> {
  const account = currentAccount()
  if (!account || !index.some((entry) => entry.id === conversationId)) return null
  const asked = era
  try {
    const db = await database()
    const thread = db && await done(db.transaction(THREADS).objectStore(THREADS).get([account, conversationId]) as IDBRequest<ThreadSnapshot | undefined>)
    return thread && asked === era && currentAccount() === account ? thread : null
  } catch {
    return null
  }
}

/** Once the first screen is up: the other threads, latest first, as far as memory allows. */
export async function warmThreads(client: QueryClient): Promise<void> {
  let weight = client.getQueryCache().findAll({ queryKey: threadSnapshotKeys })
    .reduce((sum, query) => sum + ((query.state.data as ThreadSnapshot | undefined)?.bytes ?? 0), 0)
  for (const { id, bytes } of [...index].sort((a, b) => b.at - a.at)) {
    if (weight + bytes > JOURNAL_CACHE_BYTES) break
    if (client.getQueryData(threadSnapshotKey(id))) continue
    const thread = await keptThread(id)
    if (!thread) continue
    adoptThread(client, id, thread)
    weight += bytes
  }
}

const pending = new Map<string, { key: QueryKey; data: unknown }>()
let timer: ReturnType<typeof setTimeout> | null = null

async function write(client: QueryClient): Promise<void> {
  if (timer !== null) clearTimeout(timer)
  timer = null
  const account = currentAccount()
  const rows = [...pending.values()]
  pending.clear()
  if (!account || rows.length === 0) return
  const asked = era
  const db = await database()
  if (!db || asked !== era || currentAccount() !== account) return
  const transaction = db.transaction([QUERIES, THREADS], 'readwrite')
  const queries = transaction.objectStore(QUERIES)
  const threads = transaction.objectStore(THREADS)
  let threadsChanged = false
  for (const { key, data } of rows) {
    if (key[0] !== threadSnapshotKeys[0]) {
      queries.put({ shape: SHAPE, key, data } satisfies Kept, [account, hashKey(key)])
      continue
    }
    const id = key[1] as string
    threads.put(data, [account, id])
    index = [...index.filter((entry) => entry.id !== id), { id, at: Date.now(), bytes: (data as ThreadSnapshot).bytes }]
    threadsChanged = true
  }
  if (threadsChanged) {
    const known = client.getQueryData<ConversationDto[]>(queryKeys.conversations.visible())
    let weight = 0
    const kept = [...index].reverse().filter((entry, position) => {
      weight += entry.bytes
      // A conversation deleted or no longer shared leaves the device with the next write.
      return position < MAX_THREADS && weight <= MAX_THREAD_BYTES && (!known || position === 0 || known.some(({ id }) => id === entry.id))
    }).reverse()
    for (const { id } of index) if (!kept.some((entry) => entry.id === id)) threads.delete([account, id])
    index = kept
    queries.put({ shape: SHAPE, key: [THREAD_INDEX], data: index } satisfies Kept, [account, THREAD_INDEX])
  }
  await committed(transaction).catch(() => undefined)
}

let watched: QueryClient | null = null
function watch(client: QueryClient): void {
  if (watched === client) return
  watched = client
  client.getQueryCache().subscribe((event) => {
    if (reviving || event.type !== 'updated' || event.action.type !== 'success') return
    const { queryKey: key, queryHash, state } = event.query
    if (!event.action.manual) unanswered.delete(queryHash)
    if (state.data === undefined || state.data === null) return
    const thread = key[0] === threadSnapshotKeys[0]
    if (!thread && !KEPT.some((entry) => entry.key.every((part, position) => part === key[position]))) return
    pending.set(queryHash, { key, data: state.data })
    timer ??= setTimeout(() => void write(client), WRITE_DELAY_MS)
  })
  const leave = () => {
    // Next tick: the open thread saves its own state on the same event.
    if (document.visibilityState === 'hidden') setTimeout(() => void write(client))
  }
  document.addEventListener('visibilitychange', leave)
  window.addEventListener('pagehide', () => void write(client))
}

/** Nothing of the account stays on the device, nor waits to be written. */
export async function forgetLocalStore(): Promise<void> {
  era += 1
  pending.clear()
  unanswered.clear()
  if (timer !== null) clearTimeout(timer)
  timer = null
  index = []
  try {
    const db = await database()
    if (!db) return
    const transaction = db.transaction([QUERIES, THREADS], 'readwrite')
    // Every account's: a device that signs one out keeps no trace of another's visit either.
    transaction.objectStore(QUERIES).clear()
    transaction.objectStore(THREADS).clear()
    await committed(transaction)
  } catch {
    // Refused storage held nothing.
  }
}
