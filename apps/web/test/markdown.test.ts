import assert from 'node:assert/strict'
import { test } from 'node:test'
import { lineTarget } from '../src/lib/editor-reveal'
import { lineSpec, parseMarkdown, type MarkdownSegment } from '../src/lib/markdown'

function html(text: string, options: Parameters<typeof parseMarkdown>[1] = {}): string {
  return parseMarkdown(text, options)
    .segments.map((segment) => ('html' in segment ? segment.html : ''))
    .join('')
}

test('raw model HTML is escaped, never interpreted', () => {
  const out = html('<img src=x onerror=alert(1)> <script>bad()</script>')
  assert.doesNotMatch(out, /<img|<script/)
  assert.match(out, /&lt;script&gt;/)
})

test('only URLs with a scheme become links, opened outside the Sillage tab', () => {
  // `CLAUDE.md` is also a valid domain: fuzzy linkify would send readers to http://claude.md.
  assert.doesNotMatch(html('read CLAUDE.md first'), /<a /)
  const out = html('see https://example.com/docs')
  assert.match(out, /<a href="https:\/\/example\.com\/docs" target="_blank" rel="noopener noreferrer">/)
})

test('code fences and tables become their own segments around the prose', () => {
  const { segments } = parseMarkdown(['intro', '', '```ts title=a.ts', 'const a = 1', '```', '', '| A | B |', '|---|---|', '| `x` | **y** |', '', 'outro'].join('\n'))
  assert.deepEqual(segments.map((segment: MarkdownSegment) => segment.kind), ['html', 'code', 'table', 'html'])
  // The info string may carry metadata after the language; the trailing newline is not code.
  assert.deepEqual(segments[1], { kind: 'code', language: 'ts', code: 'const a = 1' })
  // CSV export reads plain cell text: inline code kept, emphasis markup dropped.
  assert.deepEqual(segments[2]!.kind === 'table' && segments[2]!.rows, [['A', 'B'], ['x', 'y']])
})

test('task list markers become disabled checkboxes', () => {
  const out = html('- [ ] todo\n- [x] done\n- plain')
  assert.match(out, /<input type="checkbox" disabled>todo/)
  assert.match(out, /<input type="checkbox" disabled checked>done/)
  assert.equal(out.match(/sg-task-item/g)?.length, 2)
})

test('code spans that may name files are collected, words and commands are not', () => {
  const { candidates } = parseMarkdown('`src/app.ts:12:5` `./README.md` `useState` `--force` `https://x.io/a.ts` `../up.ts` `C:\\Users\\me\\a.txt`')
  // Grep locations and the `./` prefix are stripped so the workspace receives the bare path.
  assert.deepEqual([...candidates].sort(), ['C:/Users/me/a.txt', 'README.md', 'src/app.ts'])
})

test('only confirmed paths become buttons; unconfirmed file links render as text', () => {
  const knownFiles = new Set(['src/app.ts', 'docs/shot.png'])
  const out = html('`src/app.ts` `src/missing.ts` [app](src/app.ts) [gone](src/gone.ts) [local](file:///tmp/x.txt)', { knownFiles })
  assert.match(out, /<button type="button" class="sg-file" data-sg-path="src\/app\.ts">src\/app\.ts<\/button>/)
  assert.match(out, /<code>src\/missing\.ts<\/code>/)
  assert.match(out, /<button type="button" class="sg-file" data-sg-path="src\/app\.ts">app<\/button>/)
  // A site-relative href would leave Sillage for a missing page; a file: URL must never reach an href.
  assert.doesNotMatch(out, /href="src\/gone\.ts"|href="file:/)
  assert.match(out, /gone/)
  assert.match(out, /local/)
})

test('a location after a path opens the editor there, as a line, a range or a caret', () => {
  const knownFiles = new Set(['src/app.ts'])
  const out = html('`src/app.ts:42` `src/app.ts:42-60` `src/app.ts:7:5` [range](src/app.ts#L3-L9) `src/app.ts`', { knownFiles })
  assert.match(out, /data-sg-path="src\/app\.ts" data-sg-line="42">src\/app\.ts:42</)
  assert.match(out, /data-sg-line="42-60">src\/app\.ts:42-60</)
  assert.match(out, /data-sg-line="7:5"/)
  assert.match(out, /data-sg-path="src\/app\.ts" data-sg-line="3-9">range</)
  // A bare path opens the file at the top, as before.
  assert.match(out, /data-sg-path="src\/app\.ts">src\/app\.ts</)
  assert.deepEqual([...parseMarkdown('`src/b.ts:4-8` [x](src/c.ts#L2)').candidates].sort(), ['src/b.ts', 'src/c.ts'])
  // A bare GitHub anchor stays an in-page anchor rather than a file.
  assert.deepEqual([...parseMarkdown('[x](#L2)').candidates], [])
})

test('a range alone on its line becomes an excerpt; a range inside a sentence stays a link', () => {
  const knownFiles = new Set(['src/app.ts'])
  const kinds = (text: string) => parseMarkdown(text, { knownFiles }).segments.map((segment) => segment.kind === 'excerpt' ? `excerpt ${segment.path}:${segment.spec}` : segment.kind)
  assert.deepEqual(kinds('Before\n\n`src/app.ts:4-9`\n\nAfter'), ['html', 'excerpt src/app.ts:4-9', 'html'])
  assert.deepEqual(kinds('[the loop](src/app.ts#L4-L9)'), ['excerpt src/app.ts:4-9'])
  assert.deepEqual(kinds('See `src/app.ts:4-9` here'), ['html'])
  // A single line only points, and an unconfirmed path is no file.
  assert.deepEqual(kinds('`src/app.ts:4`'), ['html'])
  assert.deepEqual(kinds('`src/other.ts:4-9`'), ['html'])
  // Inside a list the block would break the list's HTML: it stays a link.
  assert.deepEqual(kinds('- `src/app.ts:4-9`'), ['html'])
})

test('line locations normalize to what the editor selects', () => {
  assert.equal(lineSpec('a.ts:42'), '42')
  assert.equal(lineSpec('a.ts:60-42'), '60')
  assert.equal(lineSpec('a.ts:0'), null)
  assert.equal(lineSpec('C:\\x\\a.ts'), null)
  assert.deepEqual(lineTarget('42'), { line: 42, column: 1, length: 0, endLine: 42 })
  assert.deepEqual(lineTarget('42-60'), { line: 42, column: 1, length: 0, endLine: 60 })
  assert.deepEqual(lineTarget('7:5'), { line: 7, column: 5, length: 0 })
})

test('relative link targets resolve against the document directory and may not climb out', () => {
  const { candidates } = parseMarkdown('![shot](../img/shot.png) [up](../../../etc/passwd)', { base: 'docs/guide' })
  assert.deepEqual([...candidates], ['docs/img/shot.png'])
  // Without a base the same target would leave the workspace root.
  assert.deepEqual([...parseMarkdown('![shot](../img/shot.png)').candidates], [])
  // Drive paths written URL-style keep their spaces once decoded.
  assert.deepEqual([...parseMarkdown('[doc](/D:/My%20Docs/a.txt)').candidates], ['D:/My Docs/a.txt'])
})

// `pathTarget` decodes `%20` so paths with spaces reach the editor intact; the path check once had
// no space in its character class and dropped every such target.
test('link targets with encoded spaces are offered as files', () => {
  assert.deepEqual([...parseMarkdown('[notes](docs/my%20notes.md)').candidates], ['docs/my notes.md'])
})

test('a confirmed image is served through the workspace read route', () => {
  const out = html('![shot](docs/shot.png)', { knownFiles: new Set(['docs/shot.png']), scope: 'project:p1' })
  assert.match(out, /<button type="button" class="sg-file-image" data-sg-path="docs\/shot\.png"><img src="\/api\/projects\/p1\/file\/raw\?path=docs%2Fshot\.png" alt="shot"><\/button>/)
})

test('each message gets a stable image URL independent of the live file cache', () => {
  const text = '![Logo](file:///out/HA%20Deck.png) ![Site](https://example.com/icon.png)'
  const render = (id: string, writing = false) => html(text, { scope: 'c', imageVersion: { id, writing } })
  assert.match(render('a & b'), /file\/raw\?path=%2Fout%2FHA%20Deck.png&amp;message=a%20%26%20b/)
  assert.match(render('a'), /src="https:\/\/example.com\/icon.png"/)
  assert.notEqual(render('a'), render('b'))
  assert.notEqual(render('a', true), render('a'))
  assert.equal(render('a'), html(text, { scope: 'c', imageVersion: { id: 'a', writing: false }, knownFiles: new Set(['/out/HA Deck.png']) }))
})

test('card references link only to known cards and never inside code or links', () => {
  const out = html('fixes card:12 and card:99, `card:12`, [card:12](https://x.test)', { cards: new Set([12]) })
  assert.equal(out.match(/data-sg-card="12"/g)?.length, 1)
  assert.match(out, /fixes <button type="button" class="sg-card-ref" data-sg-card="12">#12<\/button> and card:99/)
})

test('a bare #12 is never a card: it names a pull request or an issue', () => {
  const out = html('Je l’ajoute à la PR #14 ? See #14, scorecard:14, https://x.test/card:14', { cards: new Set([14]) })
  assert.doesNotMatch(out, /data-sg-card/)
})

test('a code span with spaces is a phrase, not a path', () => {
  assert.deepEqual([...parseMarkdown('see `docs/my notes.md`').candidates], [])
})

test('HTML files written as images are mockups in agent messages, consecutive ones together', () => {
  const text = ['Intro', '', '![A](</out/a b.html>)', '![B](</out/b.html>)', '', '![](</out/c.html>)', '', 'Outro'].join('\n')
  const { segments } = parseMarkdown(text, { mockups: true })
  assert.deepEqual(segments.map((segment) => segment.kind), ['html', 'mockups', 'html'])
  assert.deepEqual(segments[1], { kind: 'mockups', items: [{ path: '/out/a b.html', label: 'A' }, { path: '/out/b.html', label: 'B' }, { path: '/out/c.html', label: 'c.html' }] })
  // Elsewhere, or beside text, the file stays a link.
  assert.deepEqual(parseMarkdown(text).segments.map((segment) => segment.kind), ['html'])
  for (const other of ['See ![A](/out/a.html) here', '![A](https://example.com/a.html)', '- ![A](/out/a.html)', '![A](/out/a.png)', '`![A](/out/a.html)`']) {
    assert.ok(parseMarkdown(other, { mockups: true }).segments.every((segment) => segment.kind === 'html'), other)
  }
})

test('a Stream Deck installer at the workspace root is a file candidate despite the long suffix', () => {
  const name = 'Luma.streamDeckPlugin'
  assert.deepEqual([...parseMarkdown(`[Install](${name})`).candidates], [name])
})

test('Desktop checks explicit folder links without probing words in code spans', () => {
  const links = '[Build](dist) [Other](./tmp) `state` [Local](</Users/Zoé/Fichiers & photos>)'
  assert.deepEqual([...parseMarkdown(links, { folderLinks: true }).candidates], ['dist', 'tmp', '/Users/Zoé/Fichiers & photos'])
  assert.deepEqual([...parseMarkdown('[Build](dist)').candidates], [])
})

test('linked text never dereferences this account’s files, sessions, embeds or same-origin links', () => {
  const origin = 'https://reader.example'
  const file = 'src/index.ts'
  const body = [
    '[Docs](https://other.example/guide)', '[local](/api/files)', '[here](' + origin + '/jobs)',
    '[drive](file:///tmp/hidden)', '![remote](https://other.example/picture.png)',
    '![clip](/api/assets/image)', '![embed](./preview.html)', '`src/index.ts`',
    '[code](src/index.ts)', '[session](session:mine)', 'card:123', 'session:mine',
  ].join(' ')
  const options = { origin, linked: true, knownFiles: new Set([file]), sessionIds: new Set(['mine']) }
  const out = html(body, options)
  assert.match(out, /href="https:\/\/other\.example\/guide" target="_blank" rel="noopener noreferrer"/)
  assert.equal(out.match(/href=/g)?.length, 1)
  assert.doesNotMatch(out, /<img|<iframe|data-sg-|<script|\/api\//)
  assert.equal(parseMarkdown(body, options).candidates.size, 0)
})
