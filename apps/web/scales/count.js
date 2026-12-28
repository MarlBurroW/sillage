import { Linter } from 'eslint'
import { closeSync, existsSync, openSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { offScaleCss } from './css.js'
import { PHONE_STYLES } from './phone.js'
import { scalesConfig } from './plugin.js'

/**
 * What each file still holds off the scales and out of the frame, against `baseline.json`: one line
 * a file, one figure a kind, that only go down. A file the baseline does not name starts at zero.
 */

const WEB = join(import.meta.dirname, '..')
const SRC = join(WEB, 'src')
export const BASELINE = join(import.meta.dirname, 'baseline.json')

/** Every file the guard reads, relative to `src`. */
export function guardedFiles(under = SRC) {
  return readdirSync(under, { withFileTypes: true })
    .flatMap((entry) => (entry.isDirectory() ? guardedFiles(join(under, entry.name)) : [relative(SRC, join(under, entry.name)).split(sep).join('/')]))
    .filter((file) => /\.(tsx?|css)$/.test(file) && !PHONE_STYLES.test(file) && file !== 'styles/tokens.css')
    .sort()
}

const linter = new Linter({ cwd: WEB })

/** What is off in a source, or null when it does not parse: someone may be typing in it. */
export function readSource(file, text) {
  if (file.endsWith('.css')) return offScaleCss(text)
  // A disabling comment does not take a value back on the scale.
  const messages = linter.verify(text, scalesConfig, { filename: join(SRC, file), allowInlineConfig: false })
  if (messages.some((message) => message.fatal)) return null
  return messages.filter((message) => message.ruleId).map(({ line, column, messageId, message }) => ({ kind: messageId, line, column, message }))
}

/** File by file, what is off. A file that vanished or does not parse is left out. */
export function readFiles(files) {
  const found = new Map()
  for (const file of files) {
    let text
    try {
      text = readFileSync(join(SRC, file), 'utf8')
    } catch { continue }
    const hits = readSource(file, text)
    if (hits) found.set(file, hits.map((hit) => ({ ...hit, message: hit.message ?? `${hit.text}: ${hit.instead}.` })))
  }
  return found
}

export function tally(hits) {
  const counts = {}
  for (const { kind } of hits) counts[kind] = (counts[kind] ?? 0) + 1
  return Object.fromEntries(Object.entries(counts).sort(([a], [b]) => (a < b ? -1 : 1)))
}

export const readBaseline = (path = BASELINE) => (existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {})

/** What went up: `{ file, kind, from, to, hits }`. */
export function increases(found, baseline) {
  const up = []
  for (const [file, hits] of found) {
    for (const [kind, to] of Object.entries(tally(hits))) {
      const from = baseline[file]?.[kind] ?? 0
      if (to > from) up.push({ file, kind, from, to, hits: hits.filter((hit) => hit.kind === kind) })
    }
  }
  return up
}

export function explain(up) {
  return up.map(({ file, kind, from, to, hits }) => [
    `${file}: ${kind} went from ${from} to ${to}`,
    ...hits.map(({ line, column, message }) => `  src/${file}:${line}:${column}  ${message}`),
  ].join('\n')).join('\n')
}

/**
 * Two people may lower their own files at the same moment: the file is read again and written under
 * a lock, and only the lines asked for change.
 */
function rewrite(path, change) {
  const lock = `${path}.lock`
  for (let tries = 0; ; tries += 1) {
    try {
      closeSync(openSync(lock, 'wx'))
      break
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
      // Left behind by a run that was killed.
      if (tries > 100 || Date.now() - (statSync(lock, { throwIfNoEntry: false })?.mtimeMs ?? Date.now()) > 5000) throw new Error(`${lock} is held: delete it if nothing is running`)
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20)
    }
  }
  try {
    const baseline = readBaseline(path)
    change(baseline)
    const lines = Object.keys(baseline).sort().map((file) => ` ${JSON.stringify(file)}: ${JSON.stringify(baseline[file])}`)
    writeFileSync(`${path}.new`, `{\n${lines.join(',\n')}\n}\n`)
    renameSync(`${path}.new`, path)
  } finally {
    unlinkSync(lock)
  }
}

/** Brings the baseline down to what `found` holds, never up. Returns what changed. */
export function lower(found, gone = [], path = BASELINE) {
  const changed = []
  rewrite(path, (baseline) => {
    for (const [file, hits] of found) {
      const before = baseline[file]
      if (!before) continue
      const now = tally(hits)
      const after = Object.fromEntries(Object.keys(before).map((kind) => [kind, Math.min(before[kind], now[kind] ?? 0)]).filter(([, count]) => count > 0))
      if (JSON.stringify(after) === JSON.stringify(before)) continue
      changed.push({ file, before, after })
      if (Object.keys(after).length) baseline[file] = after
      else delete baseline[file]
    }
    for (const file of gone) if (baseline[file]) { changed.push({ file, before: baseline[file], after: {} }); delete baseline[file] }
  })
  return changed
}

/** Starts over from what is there. Only when a rule itself changes: it also takes what went up. */
export function restart(found, path = BASELINE) {
  rewrite(path, (baseline) => {
    for (const file of Object.keys(baseline)) delete baseline[file]
    for (const [file, hits] of found) if (hits.length) baseline[file] = tally(hits)
  })
}
