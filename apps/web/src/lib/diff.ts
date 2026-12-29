import { unifiedDiff } from '@sillage/protocol'

/**
 * Unified diff parsing. Local implementation rather than a dependency: Git's output format fits in
 * roughly a hundred lines, while most diff libraries primarily compute diffs, which Git already
 * does.
 */

export interface DiffLine {
  kind: 'added' | 'removed' | 'context' | 'meta'
  text: string
  /** Line number in the old file, absent for additions. */
  before: number | null
  /** Line number in the new file, absent for deletions. */
  after: number | null
}

export interface DiffHunk {
  /** The `@@ ... @@` header, also containing the enclosing function name. Empty for an excerpt. */
  header: string
  lines: DiffLine[]
}

export interface DiffFile {
  path: string
  /** Original path for a moved file. */
  oldPath: string | null
  status: 'added' | 'removed' | 'renamed' | 'modified' | 'binary'
  hunks: DiffHunk[]
  added: number
  removed: number
}

/** `@@ -12,7 +12,9 @@ context`: only the two starting positions are needed. */
const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/

/**
 * Path from `diff --git a/x b/y`. Split halves at ` b/`, not spaces: filenames may contain spaces
 * and Git does not escape them in this line.
 */
function parseHeaderPaths(line: string): { from: string; to: string } | null {
  const body = line.slice('diff --git '.length)
  const at = body.indexOf(' b/')
  if (at === -1) return null
  return { from: body.slice(2, at), to: body.slice(at + 3) }
}

export function parseUnifiedDiff(patch: string): DiffFile[] {
  const files: DiffFile[] = []
  let file: DiffFile | null = null
  let hunk: DiffHunk | null = null
  let before = 0
  let after = 0

  const lines = patch.split('\n')
  // Git ends every patch with a newline: the empty string after it is no line of the file, and read
  // as context it added a phantom numbered row to the last hunk. A real blank context line is " ".
  if (lines.at(-1) === '') lines.pop()
  for (const line of lines) {
    if (line.startsWith('diff --git ')) {
      const paths = parseHeaderPaths(line)
      file = {
        path: paths?.to ?? '',
        oldPath: null,
        status: 'modified',
        hunks: [],
        added: 0,
        removed: 0,
      }
      hunk = null
      files.push(file)
      continue
    }

    if (!file) continue

    if (line.startsWith('new file mode')) {
      file.status = 'added'
      continue
    }
    if (line.startsWith('deleted file mode')) {
      file.status = 'removed'
      continue
    }
    if (line.startsWith('rename from ')) {
      file.oldPath = line.slice('rename from '.length)
      file.status = 'renamed'
      continue
    }
    if (line.startsWith('Binary files ')) {
      file.status = 'binary'
      continue
    }

    const bounds = HUNK.exec(line)
    if (bounds) {
      before = Number(bounds[1])
      after = Number(bounds[2])
      hunk = { header: line, lines: [] }
      file.hunks.push(hunk)
      continue
    }

    if (!hunk) continue

    if (line.startsWith('+')) {
      file.added += 1
      hunk.lines.push({ kind: 'added', text: line.slice(1), before: null, after })
      after += 1
    } else if (line.startsWith('-')) {
      file.removed += 1
      hunk.lines.push({ kind: 'removed', text: line.slice(1), before, after: null })
      before += 1
    } else if (line.startsWith('\\')) {
      // No-newline-at-end marker: an annotation on the preceding line, not a line itself.
      hunk.lines.push({ kind: 'meta', text: line.slice(2), before: null, after: null })
    } else {
      hunk.lines.push({ kind: 'context', text: line.slice(1), before, after })
      before += 1
      after += 1
    }
  }

  return files
}

/** `@@@ -1,3 -1,3 +1,9 @@@`: as many `-` as there are parents, then what is on disk. */
const COMBINED_HUNK = /^(@{3,}) -(\d+)[^+]*\+(\d+)(?:,\d+)? @{3,}/

/**
 * What Git shows of a file in conflict: one column per side before each line, where the usual diff
 * has a single one. A line neither side has, the conflict's own marks included, counts as added.
 */
export function parseCombinedDiff(patch: string): DiffFile | null {
  const head = /^diff --(?:cc|combined) (.+)$/m.exec(patch)
  if (!head) return null
  const file: DiffFile = { path: head[1]!, oldPath: null, status: 'modified', hunks: [], added: 0, removed: 0 }
  const lines = patch.split('\n')
  if (lines.at(-1) === '') lines.pop()
  let hunk: DiffHunk | null = null
  let sides = 0
  let before = 0
  let after = 0
  for (const line of lines) {
    const bounds = COMBINED_HUNK.exec(line)
    if (bounds) {
      sides = bounds[1]!.length - 1
      before = Number(bounds[2])
      after = Number(bounds[3])
      hunk = { header: `@@ -${before} +${after} @@`, lines: [] }
      file.hunks.push(hunk)
      continue
    }
    if (!hunk) continue
    const marks = line.slice(0, sides)
    const text = line.slice(sides)
    if (marks.includes('-')) {
      file.removed += 1
      // The numbers on the left are those of the branch one is on.
      hunk.lines.push({ kind: 'removed', text, before: marks[0] === '-' ? before++ : null, after: null })
    } else {
      const added = marks.includes('+')
      if (added) file.added += 1
      hunk.lines.push({ kind: added ? 'added' : 'context', text, before: marks[0] === ' ' ? before++ : null, after: after++ })
    }
  }
  return file
}

/** Lines of an excerpt, without what is no line of it: the last newline, and the other line ends. */
const excerpt = (text: string) => text.replace(/\r\n/g, '\n').replace(/\n$/, '')

/**
 * What an edit given as two excerpts changed. Nobody knows where in the file they were, so the
 * lines carry no number and the hunk no header: made-up ones would send the reader to a wrong line.
 */
export function excerptHunk(before: string, after: string): DiffHunk {
  const side = (kind: 'added' | 'removed', text: string): DiffLine[] =>
    text === '' ? [] : excerpt(text).split('\n').map((line) => ({ kind, text: line, before: null, after: null }))
  if (before === '' || after === '') return { header: '', lines: [...side('removed', before), ...side('added', after)] }
  const lines = parseUnifiedDiff(unifiedDiff('excerpt', excerpt(before), excerpt(after)))[0]?.hunks[0]?.lines ?? []
  return { header: '', lines: lines.map((line) => ({ ...line, before: null, after: null })) }
}

/**
 * The beginning of a diff, for a place that only shows some: at most `max` lines, starting just
 * before the first change, with the margin every line shares taken off. `rest` counts the others.
 */
export function diffPreview(hunks: DiffHunk[], max: number): { hunks: DiffHunk[]; rest: number } {
  const shown: DiffHunk[] = []
  let room = max
  for (const hunk of hunks) {
    if (room <= 0) break
    const first = hunk.lines.findIndex((line) => line.kind === 'added' || line.kind === 'removed')
    const lines = hunk.lines.slice(Math.max(0, first - 2)).slice(0, room)
    if (!lines.length) continue
    shown.push({ ...hunk, lines })
    room -= lines.length
  }
  const code = shown.flatMap((hunk) => hunk.lines).filter((line) => line.kind !== 'meta' && line.text.trim())
  let margin = /^\s*/.exec(code[0]?.text ?? '')![0]
  for (const { text } of code) while (margin && !text.startsWith(margin)) margin = margin.slice(0, -1)
  const all = hunks.reduce((sum, hunk) => sum + hunk.lines.length, 0)
  return {
    hunks: shown.map((hunk) => ({ ...hunk, lines: hunk.lines.map((line) => line.text.startsWith(margin) ? { ...line, text: line.text.slice(margin.length) } : line) })),
    rest: all - shown.reduce((sum, hunk) => sum + hunk.lines.length, 0),
  }
}
