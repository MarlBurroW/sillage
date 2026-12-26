import { closeSync, constants, openSync } from 'node:fs'
import type { IPty } from 'node-pty'

/**
 * Keeps what a process wrote to its pty readable after it exits.
 *
 * When the last descriptor of a pty's slave side closes, Linux hangs the pty up and the master
 * reports EIO even if output is still waiting to be read. A command that ends while the server
 * reads slowly (the emulator parsing a flood, a loaded machine) lost the end of its output that
 * way, and node-pty reported the exit with that tail gone: the last lines of a test run, its
 * `[exit 1]`. Measured on 6 Dec 2026: `seq 1 30000` read with 2 ms per chunk lost its tail six
 * times out of six, and none once a slave descriptor was held.
 *
 * So the server holds a slave descriptor of its own. The process's exit no longer hangs the pty up,
 * and node-pty, which waits for the pty to close before reporting an exit, gives up after 200 ms
 * and destroys its socket: that call is the sign the process ended. It is deferred until reading
 * has gone quiet; then the descriptor closes, the stream ends after its last byte, and node-pty
 * reports the exit. Internals of the pinned node-pty (`_pty`, `_socket`, `_writeStream`): if a bump
 * renames them, nothing is held and `test/terminal-manager.test.ts` catches the lost output.
 */

/** No output for this long, across a turn of the event loop, means everything was read. */
const QUIET_MS = 50
/** A reader paused by back-pressure resumes as the emulator catches up; past this, stop waiting. */
const MAX_DRAIN_MS = 5000
/** Once released, something else may still hold the pty (a background job): destroy after this. */
const RELEASE_TIMEOUT_MS = 1000

interface PtyInternals {
  /** Path of the slave device, `/dev/pts/N`. */
  _pty?: unknown
  _socket?: { destroy(error?: Error): unknown; destroyed?: boolean }
  /** What is still to be written, the first of which may be on its way, on another thread. */
  _writeStream?: { _writeQueue?: { buffer: Buffer; offset: number }[] }
}

/**
 * `readingPaused` tells when the caller paused the pty for back-pressure: quiet then means nothing,
 * since unread output waits in the kernel.
 */
export function holdPtyUntilDrained(pty: IPty, readingPaused: () => boolean = () => false): void {
  // Windows ptys (ConPTY) have no slave device to hold, nor this hang-up.
  if (process.platform === 'win32') return
  const internals = pty as unknown as PtyInternals
  const socket = internals._socket
  if (typeof internals._pty !== 'string' || !socket || typeof socket.destroy !== 'function') return
  let slave: number | null
  try {
    slave = openSync(internals._pty, constants.O_RDWR | constants.O_NOCTTY)
  } catch {
    return
  }

  let lastData = Date.now()
  pty.onData(() => {
    lastData = Date.now()
  })
  const typed = internals._writeStream?._writeQueue ?? []
  const quiet = () => !readingPaused() && typed.length === 0 && Date.now() - lastData >= QUIET_MS

  const destroy = socket.destroy.bind(socket)
  let draining = false
  socket.destroy = (error?: Error) => {
    if (slave === null) return destroy(error)
    if (draining) return socket
    draining = true
    // Nobody reads any more what was still to be typed. node-pty would go on writing it once the pty is
    // closed, to whatever file or connection then has its number: what waits is left with nothing to
    // write, and `quiet` waits for the write on its way.
    pty.write = () => {}
    for (const write of typed) write.offset = write.buffer.byteLength
    const started = Date.now()
    const release = () => {
      if (slave !== null) {
        try {
          closeSync(slave)
        } catch {
          // Already closed: nothing holds the pty any more.
        }
        slave = null
      }
      setTimeout(() => {
        if (!socket.destroyed) destroy(error)
      }, RELEASE_TIMEOUT_MS).unref()
    }
    const check = () => {
      const expired = Date.now() - started >= MAX_DRAIN_MS
      if (!expired && !quiet()) {
        setTimeout(check, QUIET_MS)
        return
      }
      // After a stalled loop, a timer runs before the reads that were waiting: look again once the
      // poll phase has had its turn.
      setImmediate(() => (expired || quiet() ? release() : setTimeout(check, QUIET_MS)))
    }
    check()
    return socket
  }
}
