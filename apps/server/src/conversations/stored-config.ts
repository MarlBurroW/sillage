import { tryParseAgentConfig, type AgentConfig } from '@sillage/protocol'
import { DomainError } from '../errors.js'

/**
 * Conversations, scheduled tasks and benchmarks store the CLI configuration they run with. After a
 * return to an older Sillage, some of it may name a CLI or a setting this version does not know:
 * such a row is refused on its own, and left out of its list, instead of failing everything around it.
 */
const UNREADABLE = {
  conversation: { code: 'conversation_unreadable', message: 'This conversation was saved by a newer version of Sillage.' },
  schedule: { code: 'schedule_unreadable', message: 'This scheduled task was saved by a newer version of Sillage.' },
  benchmark: { code: 'benchmark_unreadable', message: 'This benchmark was saved by a newer version of Sillage.' },
}

export class UnreadableRow extends DomainError {
  constructor(kind: keyof typeof UNREADABLE) {
    super(UNREADABLE[kind].code, UNREADABLE[kind].message, { status: 409 })
  }
}

/** The configuration of a row someone reads or acts on; throws `UnreadableRow` when a newer version saved it. */
export function readStoredConfig(kind: 'conversation' | 'schedule', stored: string): AgentConfig {
  const config = tryParseAgentConfig(stored)
  if (!config) throw new UnreadableRow(kind)
  return config
}

/**
 * A list without the rows `toDto` finds unreadable. `leftOut` receives their number when there are
 * any, for the list to say so.
 */
export function listReadable<Row, Dto>(rows: Row[], toDto: (row: Row) => Dto, leftOut?: (count: number) => void): Dto[] {
  const readable: Dto[] = []
  for (const row of rows) {
    try {
      readable.push(toDto(row))
    } catch (err) {
      if (!(err instanceof UnreadableRow)) throw err
    }
  }
  if (readable.length < rows.length) leftOut?.(rows.length - readable.length)
  return readable
}
