import { mkdir, readFile, rm, statfs, writeFile } from 'node:fs/promises'
import { totalmem } from 'node:os'
import { join } from 'node:path'
import type { ParakeetStatusDto } from '@sillage/protocol'
import { badRequest, DomainError } from '../../errors.js'
import { fetchFile } from './download.js'
import { ParakeetEngine } from './engine.js'
import { parakeetDownloads, type Download } from './release.js'
import { pieces, readWav } from './sound.js'

const MB = 1_000_000
/** The model holds 1.2 GB while it listens, beside the server and its agents. */
const LEAST_MEMORY = 3_000 * MB
/** What unpacking adds, and some air: a full disk stops far more than dictation. */
const SPARE_DISK = 500 * MB

/** Overridden by tests: the real thing weighs 700 MB. */
export interface ParakeetOptions {
  downloads?: Download[] | null
  recognizer?: string
  memory?: number
}

/**
 * Listening on the machine itself, without key, quota or account: downloads Parakeet when an
 * administrator asks, then runs it. Unlike whisper.cpp, which one installs and starts by hand.
 */
export class ParakeetService {
  private readonly root: string
  private readonly engine: ParakeetEngine
  private readonly downloads: Download[] | null
  private readonly unsupported: ParakeetStatusDto['unsupported']
  private running: { controller: AbortController; done: Promise<void> } | null = null
  private received = 0
  private error: ParakeetStatusDto['error'] = null

  constructor(dataDir: string, options: ParakeetOptions = {}) {
    this.root = join(dataDir, 'voice', 'parakeet')
    this.engine = new ParakeetEngine(this.root, options.recognizer)
    this.downloads = options.downloads === undefined ? parakeetDownloads(platform()) : options.downloads
    // A container's limit is what it has, whatever the machine holds.
    const memory = options.memory ?? Math.min(totalmem(), process.constrainedMemory() || Infinity)
    this.unsupported = !this.downloads ? 'platform' : memory < LEAST_MEMORY ? 'memory' : null
  }

  async status(): Promise<ParakeetStatusDto> {
    return {
      state: this.running ? 'installing' : await this.installed() ? 'ready' : 'absent',
      unsupported: this.unsupported,
      received: this.received,
      total: this.total,
      error: this.error,
    }
  }

  /**
   * Downloads what is missing, tries it, then calls `ready`. In the background: closing the window
   * does not stop it, and a second request joins the first. A failure shows in the status.
   */
  install(ready: () => void): void {
    if (this.unsupported) throw badRequest('voice_model_unsupported', 'This machine cannot run the transcription model.')
    if (this.running) return
    this.error = null
    this.received = 0
    const controller = new AbortController()
    const done = this.fetchAndTry(controller.signal).then(ready).catch((err: unknown) => {
      if (controller.signal.aborted) return
      const { code, message, params } = err instanceof DomainError ? err : failed('voice_model_download', err)
      this.error = { code, message, ...(params ? { params } : {}) }
    }).finally(() => { this.running = null })
    this.running = { controller, done }
  }

  /** Leaves what came so far: the next attempt goes on from there. */
  async cancel(): Promise<void> {
    this.running?.controller.abort()
    await this.running?.done
  }

  /** Gives the disk back, a download in progress included. */
  async remove(): Promise<void> {
    await this.cancel()
    await this.engine.stop()
    await rm(this.root, { recursive: true, force: true, maxRetries: 5 })
    this.error = null
  }

  /** Stops with the server. */
  async close(): Promise<void> {
    await this.cancel()
    await this.engine.stop()
  }

  async transcribe(recording: Buffer): Promise<string> {
    if (!await this.installed()) throw badRequest('voice_model_missing', 'The transcription model is no longer on this machine: install it again from the voice settings.')
    const sound = readWav(recording)
    const texts: string[] = []
    for (const piece of pieces(sound)) texts.push(await this.hear(piece, sound.rate))
    return texts.map((text) => text.trim()).filter(Boolean).join(' ')
  }

  private get total(): number {
    return (this.downloads ?? []).reduce((sum, { bytes }) => sum + bytes, 0)
  }

  private hear(samples: Float32Array, rate: number): Promise<string> {
    return this.engine.hear(samples, rate).catch((err: unknown) => { throw failed('voice_model_failed', err) })
  }

  private async fetchAndTry(signal: AbortSignal): Promise<void> {
    if (await this.installed()) return
    await mkdir(this.root, { recursive: true })
    const { bavail, bsize } = await statfs(this.root)
    if (bavail * bsize < this.total + SPARE_DISK) {
      const [needed, free] = [this.total + SPARE_DISK, bavail * bsize].map((bytes) => Math.round(bytes! / MB))
      throw new DomainError('voice_model_space', 'Not enough disk space: {needed} MB needed, {free} MB free.', { params: { needed: needed!, free: free! } })
    }
    let before = 0
    for (const file of this.downloads!) {
      await fetchFile(this.root, file, (bytes) => { this.received = before + bytes }, signal)
      before += file.bytes
    }
    // Loading it says what no list of platforms does: a C library too old, a processor too plain.
    await this.hear(new Float32Array(16_000), 16_000)
    signal.throwIfAborted()
    await writeFile(this.marker, platform())
  }

  /** Written last, once it worked here: a data folder may move to another kind of machine. */
  private get marker(): string {
    return join(this.root, 'installed')
  }

  private async installed(): Promise<boolean> {
    return await readFile(this.marker, 'utf8').catch(() => null) === platform()
  }
}

const platform = () => `${process.platform}-${process.arch}`

function failed(code: 'voice_model_download' | 'voice_model_failed', err: unknown): DomainError {
  // fetch says « fetch failed », and why in its cause.
  const cause = err instanceof Error && err.cause instanceof Error ? err.cause : err
  const detail = cause instanceof Error ? cause.message : String(cause)
  return code === 'voice_model_download'
    ? new DomainError(code, 'The transcription model could not be downloaded: {detail}', { status: 502, params: { detail } })
    : new DomainError(code, 'The transcription model does not work on this machine: {detail}', { status: 500, params: { detail } })
}
