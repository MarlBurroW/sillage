import { z } from 'zod'
import { newConversationPath } from './session-references.js'

/**
 * Dedicated terminal socket, separate from the journal socket.
 *
 * Shell output is not conversation content: it does not follow invariant I2, is never
 * persisted, and its throughput would queue thread events behind kilobytes of build output if
 * both shared one connection.
 */

/** Beyond this, input is an oversized paste rather than typing. */
export const MAX_TERMINAL_INPUT = 64 * 1024

/**
 * Simultaneously open terminals per project.
 *
 * Shells are live processes: without a limit, an open project would accumulate one for every
 * “+” click. Shared rather than server-only so the UI can disable the button before rejection.
 */
export const MAX_TERMINALS_PER_PROJECT = 6

/** `read_terminal` bounds, like `read_action_output`'s: enough for a stack trace, not a whole log. */
export const DEFAULT_TERMINAL_READ_LINES = 100
export const MAX_TERMINAL_READ_LINES = 500

export interface TerminalDto {
  id: string
  title: string
  /** False when the shell has exited but its tab remains displayed. */
  alive: boolean
  /** The process was lost in a daemon restart, but its screen remains. */
  interrupted: boolean
  /** Directory it opened in: the project workspace or a worktree. */
  cwd: string
  /**
   * Where the shell is now, after any `cd`; null when unknown (an ended shell, a command, a
   * platform that cannot tell). Optional for clients newer than the server during deployment.
   */
  currentCwd?: string | null
  createdAt: number
  /** Project action that opened this terminal to run its command. */
  actionId: string | null
  /** Exit code of a completed action command; null for shells or while running. */
  exitCode: number | null
}

/** The project page with this terminal selected in the panel: where a terminal's notification leads. */
export function terminalPath(projectId: string, terminalId: string): string {
  return newConversationPath(projectId, { terminal: terminalId })
}

export const renameTerminalBodySchema = z.object({ title: z.string().min(1).max(60) })

/** The project's tabs in the order the user dragged them to. */
export const reorderTerminalsBodySchema = z.object({ ids: z.array(z.string().min(1)).max(MAX_TERMINALS_PER_PROJECT * 4) })

const hexColor = z.string().regex(/^#[0-9a-f]{6}$/i)

/** A viewer's theme, which the server reports to programs asking for the terminal's colours. */
export const terminalColorsSchema = z.object({
  foreground: hexColor,
  background: hexColor,
  cursor: hexColor,
  ansi: z.array(hexColor).length(16),
})
export type TerminalColorsDto = z.infer<typeof terminalColorsSchema>

/**
 * Opened from a session, the terminal uses its directory, including the worktree; otherwise the
 * project workspace. `cwd` opens a shell in a given directory, which the server accepts only if it
 * names the workspace or a still-existing project worktree. (Interrupted shells now relaunch in
 * their own tab, `POST …/terminals/:id/relaunch`; clients from before that still send `cwd`.)
 */
export const openTerminalBodySchema = z.object({
  conversationId: z.string().min(1).optional(),
  cwd: z.string().min(1).optional(),
})

export const terminalClientMessageSchema = z.discriminatedUnion('t', [
  z.object({ t: z.literal('input'), data: z.string().max(MAX_TERMINAL_INPUT) }),
  z.object({
    t: z.literal('resize'),
    cols: z.number().int().min(1).max(1000),
    rows: z.number().int().min(1).max(1000),
  }),
  /** Liveness check: a socket a sleeping laptop left behind looks open until a write fails. */
  z.object({ t: z.literal('ping') }),
  /** The client fell behind and dropped output: it asks for a snapshot to redraw from. */
  z.object({ t: z.literal('resync') }),
  /** Whether a person sees this terminal now: a bell rung while nobody watches becomes a notification. */
  z.object({ t: z.literal('watching'), watching: z.boolean() }),
  /**
   * The viewer's theme. Sent first on every connection: it also tells the server this viewer
   * leaves query answers to it (a viewer whose first message is anything else answers itself).
   */
  z.object({ t: z.literal('colors'), colors: terminalColorsSchema }),
])
export type TerminalClientMessage = z.infer<typeof terminalClientMessageSchema>

export type TerminalServerMessage =
  /**
   * The screen to redraw from, on attachment and whenever the client must start over (it fell
   * behind, the shell was relaunched): a snapshot of the server's emulator, never raw output, so it
   * carries no query a terminal would answer again.
   */
  | {
      t: 'ready'
      replay: string
      cols: number
      rows: number
      exited: boolean
      /**
       * The server answers the program's queries (device attributes, cursor position, colours):
       * the viewer must not, or the program gets two answers. Absent from older servers, whose
       * viewers answer themselves.
       */
      answers?: boolean
    }
  | { t: 'output'; data: string }
  | { t: 'exit'; code: number }
  /** The pty's size, after any viewer's resize (the asking one's included): show that grid. */
  | { t: 'size'; cols: number; rows: number }
  | { t: 'pong' }
  | { t: 'error'; code: string; message: string }
