/**
 * A damaged `.claude.json` (2.1.341, probed again on 2.1.348): every session ends on an
 * `error_during_execution` result whose `errors` is empty. The cause only goes to stderr, in
 * chunks that may split anywhere:
 *
 *   Claude configuration file at <file> is corrupted: <reason>
 *   The corrupted file has been backed up to: <dir>/backups/.claude.json.corrupted.<ts>
 *   A backup file exists at: <dir>/backups/.claude.json.backup.<ts>
 *   You can manually restore it by running: cp -f "<backup>" "<file>"
 *
 * The last two lines only appear when a backup exists. The file named is the one the CLI actually
 * read (`$CLAUDE_CONFIG_DIR/.claude.json`, else `~/.claude.json`): Claude accounts share the host
 * config directory and differ by token, so the path comes from the CLI's own words, never from a
 * guess about which directory the session used.
 */
export interface ConfigDamage {
  file: string
  reason: string | null
  /** Newest `.claude.json.backup.<ts>` the CLI offers, if any. */
  backup: string | null
  /** The CLI's copy of the unreadable file, kept before it starts over. */
  corruptedCopy: string | null
  restoreCommand: string | null
}

const DAMAGED = /Claude configuration file at (.+?) is corrupted(?::[ \t]*(.*))?$/m
const BACKUP = /A backup file exists at: (.+)$/m
const COPY = /The corrupted file has been backed up to: (.+)$/m
const RESTORE = /You can manually restore it by running: (.+)$/m

/** Last line of the message, with or without a backup: once seen, nothing more is coming. */
const FINAL = /^Configuration error in .+$/m

/** How long an empty failure waits for stderr; both pipes are read independently, so the result can overtake it. */
const SETTLE_MS = 400

/** The CLI prints this once at start; a few KB bounds the buffer on a chatty stderr. */
const MAX_BUFFER = 16_384

/** Collects stderr until the damage message can be read, whatever way the chunks were cut. */
export class ConfigDamageWatch {
  private buffer = ''
  private damage: ConfigDamage | null = null
  private complete = false
  private waiting: Array<() => void> = []

  feed(chunk: string): void {
    this.buffer = (this.buffer + chunk).slice(-MAX_BUFFER)
    this.read()
    if (this.complete) this.release()
  }

  /**
   * Gives stderr a moment to finish before an empty failure is explained: the process wrote its
   * message before the result, but the SDK reads the two pipes separately and under load the
   * result came first. Costs nothing when the message is already whole, or never comes, beyond a
   * short bounded wait on a failure that has no other explanation.
   */
  settle(): Promise<void> {
    if (this.complete) return Promise.resolve()
    return new Promise((resolve) => {
      const done = () => { clearTimeout(timer); resolve() }
      const timer = setTimeout(() => { this.waiting = this.waiting.filter((wake) => wake !== done); resolve() }, SETTLE_MS)
      timer.unref()
      this.waiting.push(done)
    })
  }

  private release(): void {
    const waiting = this.waiting
    this.waiting = []
    for (const wake of waiting) wake()
  }

  private read(): void {
    const damaged = DAMAGED.exec(this.buffer)
    if (!damaged) return
    // The backup lines follow the first one; a chunk cut between them is read on the next feed.
    this.damage = {
      file: damaged[1]!,
      reason: damaged[2]?.trim() || null,
      backup: BACKUP.exec(this.buffer)?.[1]?.trim() ?? null,
      corruptedCopy: COPY.exec(this.buffer)?.[1]?.trim() ?? null,
      restoreCommand: RESTORE.exec(this.buffer)?.[1]?.trim() ?? null,
    }
    this.complete = FINAL.test(this.buffer.slice(damaged.index))
  }

  current(): ConfigDamage | null {
    return this.damage
  }

  /** Forgets what was reported: the next process prints its own message, if the file is still damaged. */
  reset(): void {
    this.buffer = ''
    this.damage = null
    this.complete = false
  }
}
