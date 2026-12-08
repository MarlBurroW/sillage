import assert from 'node:assert/strict'
import { test } from 'node:test'
import { citationOf, citationRef, formatCitations, newCitation } from '../src/lib/code-citations'
import type { DiffLine } from '../src/lib/diff'

const label = { on: (ref: string) => `On ${ref}:`, before: '(before)' }
const line = (kind: DiffLine['kind'], text: string, before: number | null, after: number | null): DiffLine => ({ kind, text, before, after })

test('diff picks are numbered on the new file, removed-only picks on the old one', () => {
  const mixed = citationOf('src/a.ts', [line('context', 'a', 4, 4), line('removed', 'b', 5, null), line('added', 'c', null, 5), line('added', 'd', null, 6)])
  assert.deepEqual([mixed.start, mixed.end, mixed.removedOnly, mixed.code], [4, 6, false, ' a\n-b\n+c\n+d'])
  const removed = citationOf('src/a.ts', [line('removed', 'x', 9, null), line('removed', 'y', 10, null)])
  assert.deepEqual([removed.start, removed.end, removed.removedOnly], [9, 10, true])
})

test('citations append as references inside a sentence, with their quote and comment', () => {
  const editor = { ...newCitation({ path: 'src/a.ts', start: 3, end: 5, code: 'x\ny\nz', fromDiff: false }), comment: ' Rename this. ' }
  const diff = citationOf('src/b.py', [line('removed', 'old', 7, null)])
  assert.equal(citationRef(editor), 'src/a.ts:3-5')
  assert.equal(citationRef(diff), 'src/b.py:7')
  assert.equal(formatCitations([editor, diff], label), [
    'On `src/a.ts:3-5`: Rename this.', '```ts', 'x\ny\nz', '```', '',
    'On `src/b.py:7`: (before)', '```diff', '-old', '```',
  ].join('\n'))
  // A quote holding a fence gets the other fence, and a long quote is cut.
  const fenced = newCitation({ path: 'README.md', start: 1, end: 100, code: ['```', ...Array.from({ length: 99 }, (_, i) => `l${i}`)].join('\n'), fromDiff: false })
  const out = formatCitations([fenced], label)
  assert.match(out, /^On `README\.md:1-100`:\n~~~md\n```\n/)
  assert.equal(out.split('\n').length, 1 + 1 + 80 + 1 + 1)
})
