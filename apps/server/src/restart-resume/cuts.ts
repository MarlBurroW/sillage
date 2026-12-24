import { randomUUID } from 'node:crypto'
import { and, eq, inArray } from 'drizzle-orm'
import { messageDeliveries, restartResumes, writeTransaction, type Db } from '@sillage/db'
import { readJson, writeJson } from '../storage/settings.js'

/**
 * What a stop or a crash leaves for the next start: the sessions it cut mid-turn, and whether the
 * server ended on its own terms. Free functions, called by the stop and the recovery alike.
 */

const RUN_KEY = 'serverRun'
/** Crashes older than this say nothing about the present one. */
const CRASH_WINDOW_MS = 30 * 60_000
/** From this many within the window, nothing resumes by itself. */
const CRASH_LOOP = 2

export interface PreviousRun {
  /** The previous server died without an orderly stop. */
  crashed: boolean
  crashLoop: boolean
}

interface ServerRun {
  clean: boolean
  /** Crash times within the window, noticed at the start that followed each. */
  crashes: number[]
}

function readRun(db: Db): ServerRun | null {
  const value = readJson(db, RUN_KEY) as Partial<ServerRun> | null | undefined
  if (!value || typeof value !== 'object') return null
  return { clean: value.clean === true, crashes: Array.isArray(value.crashes) ? value.crashes.filter(Number.isFinite) : [] }
}

/** Marks this server as running, and says how the previous one ended. Once per start, under the instance lock. */
export function beginServerRun(db: Db, now = Date.now()): PreviousRun {
  const previous = readRun(db)
  const crashed = previous !== null && !previous.clean
  const crashes = [...(previous?.crashes ?? []), ...(crashed ? [now] : [])].filter((at) => now - at < CRASH_WINDOW_MS)
  writeJson(db, RUN_KEY, { clean: false, crashes } satisfies ServerRun)
  return { crashed, crashLoop: crashed && crashes.length >= CRASH_LOOP }
}

/** An asked-for stop, written as it begins: one that then runs past its deadline was still no crash. */
export function markOrderlyStop(db: Db): void {
  writeJson(db, RUN_KEY, { clean: true, crashes: readRun(db)?.crashes ?? [] } satisfies ServerRun)
}

/** Notes a session cut mid-turn. Before its deliveries are held: their state tells whether the CLI got the message. */
export function recordRestartCut(db: Db, conversationId: string, awaiting: boolean, now = Date.now()): void {
  const undelivered = db.select({ position: messageDeliveries.position }).from(messageDeliveries)
    .where(and(eq(messageDeliveries.conversationId, conversationId), inArray(messageDeliveries.state, ['preparing', 'handing'])))
    .limit(1).get() !== undefined
  writeTransaction(db, (tx) => {
    // The new cut replaces what an earlier one left undecided.
    tx.update(restartResumes).set({ status: 'cancelled', reason: null, resolvedAt: now })
      .where(and(eq(restartResumes.conversationId, conversationId), inArray(restartResumes.status, ['cut', 'scheduled', 'offered']))).run()
    tx.insert(restartResumes).values({ id: randomUUID(), conversationId, status: 'cut', awaiting, undelivered, createdAt: now }).run()
  })
}
