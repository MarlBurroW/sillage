import type { FastifyBaseLogger } from 'fastify'
import pino from 'pino'
import type { LogLevel } from '../config.js'
import { serializeRequest } from '../http/redact.js'

/**
 * What every part of the daemon logs through: pino, as Fastify's request logs always were. One
 * channel, so a line from a sweep, a CLI runner or `detach` lands beside the requests it relates
 * to, in the same format, with the same redaction, and at the level `SILLAGE_LOG_LEVEL` sets.
 */
export type Logger = FastifyBaseLogger

/**
 * Applied to every line, whichever child logs it. Fastify used to add its own `res` and `err`
 * next to `req` when it built the logger; with a logger handed to it, it only adds them to its own
 * child, so they are here too: a reply logged from anywhere else gives its status, never its
 * headers (`set-cookie` carries a session).
 */
const serializers = {
  req: serializeRequest,
  res: (reply: { statusCode?: number }) => ({ statusCode: reply.statusCode }),
  err: pino.stdSerializers.err,
}

export interface RootLoggerOptions {
  level: LogLevel
  /** pino-pretty's coloured lines (development); JSON otherwise, for journald and the log files. */
  pretty: boolean
  /** Where lines go instead of stdout: tests read them back. */
  destination?: pino.DestinationStream
}

/**
 * The daemon's one logger, built in `main.ts` before anything else and handed to Fastify, to
 * `createServices` and to `detach`. Each part logs through a child naming its `subsystem`.
 */
export function createRootLogger({ level, pretty, destination }: RootLoggerOptions): Logger {
  const options: pino.LoggerOptions = { level, serializers }
  if (destination) return pino(options, destination)
  if (!pretty) return pino(options)
  return pino({
    ...options,
    transport: {
      target: 'pino-pretty',
      // The subsystem leads the message rather than trailing as a property under it.
      options: { translateTime: 'HH:MM:ss', ignore: 'pid,hostname,subsystem', messageFormat: '{if subsystem}[{subsystem}] {end}{msg}' },
    },
  })
}

let processWide: Logger | null = null

/**
 * The logger for what runs without a service to hold one: `detach`, the fault policy, and the
 * code a conversation builds for itself (CLI runners and clients, journal and checkpoint work).
 * `main.ts` installs the root logger here before building anything; until then (tests, the
 * command-line tools) lines go to stderr as JSON, synchronously, so none is lost to an exit.
 */
export function processLogger(): Logger {
  processWide ??= createRootLogger({ level: 'info', pretty: false, destination: pino.destination({ dest: 2, sync: true }) })
  return processWide
}

/** Called once by `main.ts`; tests install theirs and put the previous one back. */
export function installProcessLogger(logger: Logger): () => void {
  const previous = processWide
  processWide = logger
  return () => { processWide = previous }
}

/**
 * A child of the process logger for one part of the daemon. Called when a logger is needed, never
 * at import: a module's top level runs before `main.ts` installs the root logger.
 */
export function subsystemLogger(subsystem: string, bindings: Record<string, unknown> = {}): Logger {
  return processLogger().child({ subsystem, ...bindings })
}
