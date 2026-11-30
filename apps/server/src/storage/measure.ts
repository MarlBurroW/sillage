import { Worker } from 'node:worker_threads'
import type { Db } from '@sillage/db'
import type { StorageMeasureDto } from '@sillage/protocol'
import { MAX_OUTPUT_BYTES } from '../events/tool-output.js'
import { readJson, writeJson } from './settings.js'

/** What the last measurement found, kept across restarts. */
export interface StoredMeasure {
  measuredAt: number
  parts: { images: number; raw: number; tools: number; events: number }
  mediaBytes: number
  /** Conversation id → [inline image bytes, bytes retention would remove]. */
  conversations: Record<string, [number, number]>
}

const KEY = 'storageMeasure'

/** Measures journals in a worker thread: one at a time, never on the daemon's own connection. */
export class StorageMeasure {
  private running: Promise<StoredMeasure> | null = null
  private error: string | null = null

  constructor(private readonly db: Db, private readonly database: string, private readonly mediaDir: string) {}

  stored(): StoredMeasure | null {
    const value = readJson(this.db, KEY) as StoredMeasure | undefined
    return value && typeof value.measuredAt === 'number' ? value : null
  }

  dto(): StorageMeasureDto {
    const stored = this.stored()
    return {
      state: this.running ? 'measuring' : this.error ? 'failed' : stored ? 'ready' : 'idle',
      measuredAt: stored?.measuredAt ?? null,
      parts: stored?.parts ?? null,
      mediaBytes: stored?.mediaBytes ?? null,
      error: this.error,
    }
  }

  /** Starts a measurement unless one runs; resolves with its result. */
  measure(): Promise<StoredMeasure> {
    return this.running ??= new Promise<StoredMeasure>((resolve, reject) => {
      this.error = null
      // `.mjs` beside this module in `src`, under `storage/` beside the bundled `main.js` in `dist`.
      const url = new URL(import.meta.url.endsWith('.ts') ? './measure-worker.mjs' : './storage/measure-worker.mjs', import.meta.url)
      const worker = new Worker(url, { workerData: { database: this.database, mediaDir: this.mediaDir, outputLimit: MAX_OUTPUT_BYTES } })
      worker.on('message', (message: { done?: Omit<StoredMeasure, 'measuredAt'> }) => {
        if (!message.done) return
        const result: StoredMeasure = { measuredAt: Date.now(), ...message.done }
        writeJson(this.db, KEY, result)
        resolve(result)
      })
      worker.on('error', reject)
      worker.on('exit', (code) => { if (code !== 0) reject(new Error(`measure worker exited with code ${code}`)) })
    }).catch((error: unknown) => {
      this.error = error instanceof Error ? error.message : String(error)
      throw error
    }).finally(() => { this.running = null })
  }
}
