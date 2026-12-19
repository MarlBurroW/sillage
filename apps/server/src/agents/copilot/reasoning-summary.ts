import { chmodSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseJsonc } from '../../copilot-accounts/homes.js'
import { subsystemLogger } from '../../logging/logger.js'

/**
 * Copilot 1.0.126 added a `reasoningSummary` setting (`auto`, `none`, `concise`, `detailed`).
 * `auto` leaves the choice to GitHub's experiments, which may hide the summaries behind the
 * thread's thinking rows. Claude (`--thinking-display summarized`) and Codex (`summary: 'auto'`)
 * are always asked for a summary, and the display is then chosen in Appearance. Copilot has no
 * launch flag or ACP parameter for it (1.0.128: neither `initialize` nor `session/new` takes
 * one), only this key in the `settings.json` of the process's `COPILOT_HOME`, read at launch.
 */
const DEFAULT_SUMMARY = 'concise'

/**
 * The text with `"reasoningSummary": "concise"` added as the first key, or null when there is
 * nothing to do: the key is present (whatever its value, `none` included, since that is the
 * user's choice) or the text is not a settings object we can read. Inserted in place rather than
 * re-serialized, so comments, key order and layout survive.
 */
export function withReasoningSummary(text: string): string | null {
  const settings = parseJsonc(text)
  if (!settings || 'reasoningSummary' in settings) return null
  const open = /^((?:\s*\/\/[^\n]*\n)*\s*)\{/.exec(text)
  if (!open) return null
  const end = open[0].length
  return `${text.slice(0, end)}\n  "reasoningSummary": "${DEFAULT_SUMMARY}"${Object.keys(settings).length ? ',' : '\n'}${text.slice(end)}`
}

/**
 * Makes sure the home's `settings.json` asks for reasoning summaries. Called before every launch
 * on the home the process will use, the machine's own included: a read when the key is there, a
 * single write otherwise. A file Sillage cannot read is left alone (and said so in the journal)
 * rather than replaced, and a missing file is created. Never throws: a launch must not depend on it.
 */
export function ensureReasoningSummary(home: string): void {
  const path = join(home, 'settings.json')
  let text: string | null = null
  let mode = 0o600
  try {
    text = readFileSync(path, 'utf8')
    mode = statSync(path).mode & 0o777
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      subsystemLogger('copilot').warn({ err: error, path }, 'Copilot settings not read, reasoningSummary left unset')
      return
    }
  }
  const next = text === null ? `{\n  "reasoningSummary": "${DEFAULT_SUMMARY}"\n}\n` : withReasoningSummary(text)
  if (next === null) {
    if (text !== null && !parseJsonc(text)) subsystemLogger('copilot').warn({ path }, 'Copilot settings are not valid JSON, reasoningSummary left unset')
    return
  }
  // Atomic, so a Copilot reading the file at the same moment sees the old or the new one.
  const temporary = `${path}.sillage-${process.pid}.tmp`
  try {
    writeFileSync(temporary, next, { mode })
    chmodSync(temporary, mode)
    renameSync(temporary, path)
  } catch (error) {
    subsystemLogger('copilot').warn({ err: error, path }, 'Copilot settings not written, reasoningSummary left unset')
  }
}
