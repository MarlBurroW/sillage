import type { IPty } from 'node-pty'

/** More than any program asks at once, such as its 256 colours, and a few megabytes at most. */
const MAX_WAITING = 10_000

/**
 * Writes to a program the emulator's answer to one of its queries, unless it asks without reading.
 *
 * node-pty keeps what the kernel does not take yet, however much it is. Showing a file full of
 * queries (`cat`, whose input nobody reads) then filled the heap of the server, and stopped every
 * session with it: 40 MB a second, measured on 25 Dec 2026. Past `MAX_WAITING` pieces an answer is
 * dropped, and the next one is given once the program has read. Internals of the pinned node-pty
 * (`_writeStream`, Windows has none): if a bump renames them, `test/terminal-manager.test.ts` fails.
 */
export function answerPty(pty: IPty, answer: string): void {
  const { _writeStream: input } = pty as unknown as { _writeStream?: { _writeQueue?: unknown[] } }
  if ((input?._writeQueue?.length ?? 0) < MAX_WAITING) pty.write(answer)
}
