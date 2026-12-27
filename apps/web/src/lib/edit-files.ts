import { excerptHunk, parseUnifiedDiff, type DiffHunk } from './diff'
import { toolEdits } from './tool-edits'
import { fields, text } from './tool-payload'

/** One file of a change, as the lines it took away and put in. */
export interface EditedFile {
  path: string
  kind: 'add' | 'delete' | 'update'
  hunks: DiffHunk[]
}

/**
 * The files of a patch, in either of the forms the CLIs send: Git's, or the one that opens with
 * « *** Begin Patch », which says no line number and so gets none.
 */
export function patchFiles(patch: string, path: string | null): EditedFile[] {
  if (!patch.startsWith('*** Begin Patch')) {
    const name = path ?? 'file'
    return parseUnifiedDiff(patch.startsWith('diff --git ') ? patch : `diff --git a/${name} b/${name}\n${patch}`)
      .map((file) => ({ path: file.path, kind: file.status === 'added' ? 'add' : file.status === 'removed' ? 'delete' : 'update', hunks: file.hunks }))
  }
  const files: EditedFile[] = []
  let hunk: DiffHunk | null = null
  for (const line of patch.split(/\r?\n/)) {
    const head = /^\*\*\* (Add|Update|Delete) File: (.+)$/.exec(line)
    const file = files.at(-1)
    if (head) {
      files.push({ path: head[2]!, kind: head[1]!.toLowerCase() as EditedFile['kind'], hunks: [] })
      hunk = null
    } else if (line.startsWith('*** Move to: ')) {
      if (file) file.path = line.slice('*** Move to: '.length)
    } else if (line.startsWith('***') || !file) continue
    else if (line.startsWith('@@')) {
      // What follows the marker is a line of the file to find the place by, when there is one.
      hunk = { header: line.replace(/^@@\s*/, '').replace(/\s*@@$/, ''), lines: [] }
      file.hunks.push(hunk)
    } else {
      if (!hunk) file.hunks.push(hunk = { header: '', lines: [] })
      const kind = line.startsWith('+') ? 'added' : line.startsWith('-') ? 'removed' : 'context'
      hunk.lines.push({ kind, text: line.slice(1), before: null, after: null })
    }
  }
  return files
}

/**
 * What a call asks to write, before it is allowed to: whoever answers for it should read the change
 * and not only the name of the file. Empty when the input does not say.
 */
export function proposedFiles(toolName: string, input: unknown): EditedFile[] {
  const path = text(input, 'file_path') ?? text(input, 'path')
  const values = fields(input)
  if (toolName === 'Write') {
    return path && typeof values?.content === 'string' ? [{ path, kind: 'update', hunks: [excerptHunk('', values.content)] }] : []
  }
  const edits = toolEdits({ kind: 'tool', id: '', ts: 0, name: toolName, input, output: null, outputBytes: null, status: 'running', durationMs: null, parentToolCallId: null })
  if (edits?.changes) {
    return edits.changes.map((change) => {
      const file = { path: text(change, 'path') ?? '', diff: text(change, 'diff') ?? '', kind: text(fields(change)?.kind, 'type') ?? 'update' }
      return file.kind === 'update' ? { path: file.path, kind: 'update', hunks: patchFiles(file.diff, file.path).flatMap((part) => part.hunks) }
        : { path: file.path, kind: file.kind === 'add' ? 'add' : 'delete', hunks: [file.kind === 'add' ? excerptHunk('', file.diff) : excerptHunk(file.diff, '')] }
    })
  }
  if (edits?.patch) return patchFiles(edits.patch, path)
  return path && typeof values?.old_string === 'string' && typeof values.new_string === 'string'
    ? [{ path, kind: 'update', hunks: [excerptHunk(values.old_string, values.new_string)] }] : []
}
