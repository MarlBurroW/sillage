// Measures what journals are made of, off the daemon's thread: reading every event of a large
// instance takes minutes, during which the main connection must keep serving sessions.
//
// Plain JavaScript so it runs as is from `src` (tsx) and from `dist` (copied by the build), like
// `exports/scan-worker.mjs`. One pass, no ORDER BY or GROUP BY: SQLite would sort millions of rows
// through temporary files on the very disk this page is trying to relieve.
import { readdirSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { parentPort, workerData } from 'node:worker_threads'

const require = createRequire(import.meta.url)
const Database = require('better-sqlite3')

/** Outputs above this stay whole in replay pages' place: retention keeps their first part only. */
const { database, mediaDir, outputLimit } = workerData
const db = new Database(database, { readonly: true, fileMustExist: true })

const parts = { images: 0, raw: 0, tools: 0, events: 0 }
/** Per conversation: inline image bytes, and bytes retention would remove. */
const conversations = {}

const rows = db.prepare(`select conversation_id, type, octet_length(payload), coalesce(octet_length(raw), 0),
    (instr(payload, ';base64,') > 0 or (instr(payload, '"type":"base64"') > 0 and instr(payload, 'sillage-media:') = 0)),
    case when type = 'tool.completed' then coalesce(octet_length(payload -> '$.output'), 0) else 0 end
  from events`).raw(true)

let count = 0
for (const [id, type, payload, raw, image, output] of rows.iterate()) {
  const entry = conversations[id] ??= [0, 0]
  if (image) {
    parts.images += payload + raw
    entry[0] += payload + raw
  } else if (type === 'tool.completed' || type === 'tool.started') {
    parts.tools += payload
    parts.raw += raw
  } else {
    parts.events += payload
    parts.raw += raw
  }
  // Retention keeps turn ends' native lines (consumption repairs read them) and short outputs.
  // Rows holding images are left out: moving images out frees them, whether or not a rule applies.
  if (!image && type !== 'turn.completed') entry[1] += raw
  if (!image && output > outputLimit) entry[1] += output - outputLimit
  if (++count % 200_000 === 0) parentPort.postMessage({ progress: count })
}
db.close()

let mediaBytes = 0
for (const shard of safeList(mediaDir)) {
  for (const name of safeList(join(mediaDir, shard))) {
    try { mediaBytes += statSync(join(mediaDir, shard, name)).size } catch { /* Collected meanwhile. */ }
  }
}

parentPort.postMessage({ done: { parts, conversations, mediaBytes } })

function safeList(directory) {
  try { return readdirSync(directory) } catch { return [] }
}
