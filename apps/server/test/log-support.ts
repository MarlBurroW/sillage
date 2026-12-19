import type { TestContext } from 'node:test'
import { createRootLogger, installProcessLogger, type Logger } from '../src/logging/logger.js'

/** One line as pino wrote it: its level name, message and every other field. */
export interface LoggedLine {
  level: string
  msg: string
  subsystem?: string
  [field: string]: unknown
}

const LEVELS: Record<number, string> = { 10: 'trace', 20: 'debug', 30: 'info', 40: 'warn', 50: 'error', 60: 'fatal' }

/**
 * A real root logger, as `main.ts` builds it, writing into an array: what a test reads is the
 * JSON a daemon's journal would hold, serializers and redaction applied.
 */
export function logCapture(level: 'trace' | 'debug' | 'info' | 'warn' = 'debug'): { logger: Logger; lines: LoggedLine[] } {
  const lines: LoggedLine[] = []
  const destination = {
    write(text: string) {
      const line = JSON.parse(text) as Record<string, unknown>
      lines.push({ ...line, level: LEVELS[line.level as number] ?? String(line.level) } as LoggedLine)
    },
  }
  return { logger: createRootLogger({ level, pretty: false, destination }), lines }
}

/**
 * The same, installed as the process logger until the test ends: for what logs without a
 * service to hold one (`detach`, CLI runners, journal and checkpoint work).
 */
export function captureProcessLogs(t: Pick<TestContext, 'after'>, level?: 'trace' | 'debug' | 'info' | 'warn'): LoggedLine[] {
  const { logger, lines } = logCapture(level)
  t.after(installProcessLogger(logger))
  return lines
}
