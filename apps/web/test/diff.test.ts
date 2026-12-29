import assert from 'node:assert/strict'
import { test } from 'node:test'
import { diffPreview, excerptHunk, parseCombinedDiff, parseUnifiedDiff } from '../src/lib/diff'
import { patchFiles } from '../src/lib/edit-files'

const MODIFIED = [
  'diff --git a/src/app.ts b/src/app.ts',
  'index 1111111..2222222 100644',
  '--- a/src/app.ts',
  '+++ b/src/app.ts',
  '@@ -10,3 +10,4 @@ export function main() {',
  ' const a = 1',
  '-const b = 2',
  '+const b = 3',
  '+const c = 4',
  ' return a',
  '\\ No newline at end of file',
].join('\n')

test('numbers old and new lines independently across additions and removals', () => {
  const [file] = parseUnifiedDiff(MODIFIED)
  assert.ok(file)
  assert.equal(file.path, 'src/app.ts')
  assert.equal(file.status, 'modified')
  // `--- a/` and `+++ b/` start with change markers but precede the first hunk: not counted.
  assert.equal(file.added, 2)
  assert.equal(file.removed, 1)
  assert.equal(file.hunks[0]!.header, '@@ -10,3 +10,4 @@ export function main() {')
  assert.deepEqual(
    file.hunks[0]!.lines.map(({ kind, before, after }) => [kind, before, after]),
    [
      ['context', 10, 10],
      ['removed', 11, null],
      ['added', null, 11],
      ['added', null, 12],
      ['context', 12, 13],
      // The no-newline marker annotates the previous line and must not shift the numbering.
      ['meta', null, null],
    ],
  )
  assert.equal(file.hunks[0]!.lines[5]!.text, 'No newline at end of file')
})

test('reads status, rename source and paths containing spaces', () => {
  const files = parseUnifiedDiff([
    'diff --git a/docs/my notes.md b/docs/my notes.md',
    'new file mode 100644',
    '@@ -0,0 +1 @@',
    '+hello',
    'diff --git a/old.txt b/old.txt',
    'deleted file mode 100644',
    '@@ -1 +0,0 @@',
    '-bye',
    'diff --git a/before.ts b/after.ts',
    'similarity index 90%',
    'rename from before.ts',
    'rename to after.ts',
    'diff --git a/logo.png b/logo.png',
    'Binary files a/logo.png and b/logo.png differ',
  ].join('\n'))
  assert.deepEqual(
    files.map(({ path, oldPath, status, added, removed }) => ({ path, oldPath, status, added, removed })),
    [
      { path: 'docs/my notes.md', oldPath: null, status: 'added', added: 1, removed: 0 },
      { path: 'old.txt', oldPath: null, status: 'removed', added: 0, removed: 1 },
      { path: 'after.ts', oldPath: 'before.ts', status: 'renamed', added: 0, removed: 0 },
      { path: 'logo.png', oldPath: null, status: 'binary', added: 0, removed: 0 },
    ],
  )
  // A one-line hunk omits its count (`-0,0 +1`): numbering still starts at the given position.
  assert.deepEqual(files[0]!.hunks[0]!.lines[0], { kind: 'added', text: 'hello', before: null, after: 1 })
})

test('ignores text before the first file and restarts numbering at each hunk', () => {
  const [file, ...rest] = parseUnifiedDiff([
    'warning: something unrelated',
    'diff --git a/a.ts b/a.ts',
    '@@ -1,1 +1,1 @@',
    ' one',
    '@@ -40,1 +41,1 @@',
    ' forty',
  ].join('\n'))
  assert.equal(rest.length, 0)
  assert.deepEqual(file!.hunks.map((hunk) => hunk.lines.map(({ before, after }) => [before, after])), [[[1, 1]], [[40, 41]]])
})

// Git ends every patch with a newline, passed through untrimmed by the server: the empty string
// after it once became a phantom numbered context row at the end of every diff.
test('a trailing newline does not add a phantom context line', () => {
  const [file] = parseUnifiedDiff(`${MODIFIED}\n`)
  assert.equal(file!.hunks[0]!.lines.length, 6)
})

test('an excerpt becomes a line diff without any line number', () => {
  const hunk = excerptHunk('keep\nbefore\nend\n', 'keep\r\nafter\r\nextra\r\nend\r\n')
  assert.equal(hunk.header, '')
  assert.deepEqual(hunk.lines.map((line) => [line.kind, line.text]), [
    ['context', 'keep'], ['removed', 'before'], ['added', 'after'], ['added', 'extra'], ['context', 'end'],
  ])
  assert.ok(hunk.lines.every((line) => line.before === null && line.after === null))
  // Nothing before: there is no empty line to take away.
  assert.deepEqual(excerptHunk('', 'a\n\nb').lines.map((line) => [line.kind, line.text]), [['added', 'a'], ['added', ''], ['added', 'b']])
  assert.deepEqual(excerptHunk('gone', '').lines.map((line) => line.kind), ['removed'])
})

test('a preview starts at the change, without the margin its lines share', () => {
  const lines = ['    a', '    b', '    c', '    d', '', '    e']
  const { hunks, rest } = diffPreview([excerptHunk(lines.join('\n'), lines.join('\n').replace('    d', '      D'))], 4)
  assert.deepEqual(hunks[0]!.lines.map((line) => [line.kind, line.text]), [['context', 'b'], ['context', 'c'], ['removed', 'd'], ['added', '  D']])
  assert.equal(rest, 3)
  assert.deepEqual(diffPreview([], 4), { hunks: [], rest: 0 })
})

test('reads the files of a patch in both forms', () => {
  const files = patchFiles(['*** Begin Patch', '*** Update File: src/a.ts', '@@ function a()', ' keep', '-old', '+new', '@@', '+more',
    '*** Add File: b.md', '+hello', '*** Delete File: c.md', '*** End Patch'].join('\n'), null)
  assert.deepEqual(files.map((file) => [file.path, file.kind, file.hunks.map((hunk) => [hunk.header, hunk.lines.map((line) => line.kind)])]), [
    ['src/a.ts', 'update', [['function a()', ['context', 'removed', 'added']], ['', ['added']]]],
    ['b.md', 'add', [['', ['added']]]],
    ['c.md', 'delete', []],
  ])
  const [file] = patchFiles('@@ -3 +3 @@\n-a\n+b', 'src/x.ts')
  assert.equal(file?.path, 'src/x.ts')
  assert.deepEqual(file?.hunks[0]?.lines.map((line) => line.before ?? line.after), [3, 3])
})

test('a file in conflict shows both sides, numbered as it is on disk', () => {
  const file = parseCombinedDiff(['diff --cc src/units.ts', 'index 1,2..0', '--- a/src/units.ts', '+++ b/src/units.ts', '@@@ -1,3 -1,3 +1,7 @@@',
    '++<<<<<<< HEAD', ' +ours', '++=======', '+ theirs', '++>>>>>>> branch', '  ', '- gone from ours', ' -gone from theirs', '  same', ''].join('\n'))
  assert.equal(file?.path, 'src/units.ts')
  assert.deepEqual(file?.hunks[0]?.lines.map((line) => [line.kind, line.text, line.before, line.after]), [
    ['added', '<<<<<<< HEAD', null, 1], ['added', 'ours', 1, 2], ['added', '=======', null, 3], ['added', 'theirs', null, 4], ['added', '>>>>>>> branch', null, 5],
    ['context', '', 2, 6], ['removed', 'gone from ours', 3, null], ['removed', 'gone from theirs', null, null], ['context', 'same', 4, 7],
  ])
  assert.deepEqual([file?.added, file?.removed], [5, 2])
  assert.equal(parseCombinedDiff(MODIFIED), null)
})
