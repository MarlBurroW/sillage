import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { agentMarkSchema } from '@sillage/protocol'
import { logoMark } from '../src/acp-agents/marks.js'

/** The registry's file and its logos, as published on 25 December 2026. */
const { logos } = JSON.parse(readFileSync(new URL('./fixtures/acp-registry.json', import.meta.url), 'utf8')) as { logos: Record<string, string> }

const svg = (content: string, attributes = 'viewBox="0 0 16 16"') => `<svg xmlns="http://www.w3.org/2000/svg" ${attributes}>${content}</svg>`
const drawn = (content: string, attributes?: string) => logoMark(svg(content, attributes))?.paths

test('every logo of the registry is drawn, or gives way to initials', () => {
  assert.equal(Object.keys(logos).length, 46)
  const initials = Object.keys(logos).filter((id) => {
    const mark = logoMark(logos[id]!)
    if (mark) assert.deepEqual(agentMarkSchema.parse(mark), mark, id)
    return !mark
  })
  // Two hold text, and the third is drawn with 289 dots.
  assert.deepEqual(initials, ['dirac', 'fast-agent', 'vtcode'])
  // Every one is of the colour of the text around it, on both themes.
  assert.deepEqual(new Set(Object.values(logos).map((logo) => logoMark(logo)?.color ?? null)), new Set([null]))
})

test('each plain shape becomes the path that draws it', () => {
  assert.deepEqual(drawn(`
    <title>Shapes</title><!-- a comment -->
    <path d="M0 0h4"/>
    <circle cx="8" cy="8" r="2"/>
    <ellipse cx="8" cy="8" rx="2" ry="1"/>
    <rect x="1" y="2" width="4" height="3"/>
    <rect width="4" height="4" rx="1"/>
    <polygon points="1,1 2,2 3,1"/>
    <polyline points="1 1 2 2"/>
    <line x1="1" y1="1" x2="2" y2="2"/>
  `), [
    { d: 'M0 0h4' },
    { d: 'M6 8a2 2 0 1 0 4 0a2 2 0 1 0 -4 0Z' },
    { d: 'M6 8a2 1 0 1 0 4 0a2 1 0 1 0 -4 0Z' },
    { d: 'M1 2h4v3h-4v-3Z' },
    { d: 'M1 0h2a1 1 0 0 1 1 1v2a1 1 0 0 1 -1 1h-2a1 1 0 0 1 -1 -1v-2a1 1 0 0 1 1 -1Z' },
    { d: 'M1,1 2,2 3,1Z' },
    { d: 'M1 1 2 2' },
  ])
  // Drawn as a line over its own surface, and with what the groups around it say.
  assert.deepEqual(drawn(`
    <g fill="none" stroke="currentColor" opacity="0.5"><line x2="4"/><g stroke-width="2" stroke-opacity="0.5"><path d="M1 1h1"/></g></g>
    <path d="M2 2h1" stroke="currentColor" fill-opacity="0.4"/>
  `, 'viewBox="0,0, 16 16" fill-rule="evenodd"'), [
    { d: 'M0 0L4 0', opacity: 0.5, strokeWidth: 1 },
    { d: 'M1 1h1', opacity: 0.25, strokeWidth: 2 },
    { d: 'M2 2h1', opacity: 0.4, fillRule: 'evenodd' },
    { d: 'M2 2h1', strokeWidth: 1 },
  ])
  assert.deepEqual(drawn('<g stroke="currentColor" stroke-width="2"><path d="M0 0h4" fill="none" stroke="inherit" stroke-width="inherit"/></g>'), [{ d: 'M0 0h4', strokeWidth: 2 }])
  const boxOf = (attributes: string) => logoMark(svg('<path d="M0 0h4"/>', attributes))?.viewBox
  assert.deepEqual(['viewBox="0,0, 16 16"', 'viewBox="0 0 16 16" width="24" height="24"', 'width="24" height="32"'].map(boxOf), ['0 0 16 16', '0 0 16 16', '0 0 24 32'])
})

test('a group moves, scales and mirrors what it holds', () => {
  assert.deepEqual(drawn(`
    <g transform="translate(0,16) scale(0.5,-0.5)">
      <path d="m2 4 2 2h2v2c1 1 2 2 3 3zM2 4H6V8L1e1-2"/>
      <g transform="matrix(4,0,0,4,4,0)"><path d="M1 1h1" stroke="black"/></g>
    </g>
  `), [
    { d: 'm1 14 1 -1h1v-1c0.5 -0.5 1 -1 1.5 -1.5zM1 14H3V12L5 17' },
    { d: 'M4 14h2' },
    { d: 'M4 14h2', strokeWidth: 2 },
  ])
})

test('the one colour of a logo is kept, and black follows the text', () => {
  const color = (content: string) => logoMark(svg(content))?.color
  assert.equal(color('<path d="M0 0h4" fill="#D97757"/><path d="M0 1h4" fill="none" stroke="#D97757"/>'), '#D97757')
  for (const black of ['black', '#000', '#000000', 'currentColor']) assert.equal(color(`<path d="M0 0h4" fill="${black}"/><path d="M0 1h4"/>`), null, black)
})

test('anything but plain shapes, markup first, gives way to initials', () => {
  const shape = '<path d="M0 0h4"/>'
  assert.ok(logoMark(svg(shape)))
  for (const refused of [
    // Markup hidden in an attribute, written out or not, would come alive in a public page.
    svg('<path d="M0 0h4&quot;/&gt;&lt;script&gt;alert(1)&lt;/script&gt;"/>'),
    svg('<path d="M0 0h4&#34;onload=&#34;alert(1)"/>'),
    svg('<path d="M0 0h4<script>alert(1)</script>"/>'),
    svg(shape, 'viewBox="0 0 16 16&quot;onload=&quot;alert(1)"'),
    svg('<path d="M0 0h4" fill="&quot;onload=&quot;alert(1)"/>'),
    `<!DOCTYPE svg [<!ENTITY d "M0 0h4">]>${svg('<path d="&d;"/>')}`,
    // Elements that are no shape.
    ...['<script>alert(1)</script>', '<style>path{fill:red}</style>', '<image href="https://example.com/a.png"/>', '<use href="#a"/>', '<text>A</text>', '<text fill="none">A</text>',
      '<foreignObject><p>A</p></foreignObject>', '<defs><linearGradient id="a"/></defs>', '<svg viewBox="0 0 1 1"/>', '<constructor/>'].map((element) => svg(shape + element)),
    // What a mark cannot say.
    ...['style="fill:red"', 'mask="url(#a)"', 'clip-path="url(#a)"', 'filter="url(#a)"', 'stroke-dasharray="1"', 'display="none"', 'fill="url(#a)"', 'fill="red"',
      'opacity="50%"', 'transform="rotate(45)"', 'transform="matrix(1,1,0,1,0,0)"', 'transform="matrix(1,0)"'].map((attribute) => svg(`<path d="M0 0h4" ${attribute}/>`)),
    svg('<path d="M0 0h4" fill="#f00"/><path d="M0 0h4" fill="#0f0"/>'),
    svg('<g transform="scale(2)"><path d="M0 0a1 1 0 0 1 1 1"/></g>'),
    svg('<circle r="1em"/>'),
    svg('<path/>'),
    // No size, nothing drawn, too much of it, or no image.
    svg(shape, ''), svg(shape, 'width="24"'), svg(shape, 'width="2em" height="2em"'), svg(''), svg('<path d="M0 0h4" fill="none"/>'), svg(shape.repeat(201)), svg(`<path d="M0 0${'h1'.repeat(40_000)}"/>`),
    '<g>'.repeat(50_000), '<html><body>Not found</body></html>', 'Not found', '',
  ]) assert.equal(logoMark(refused), null, refused.slice(0, 200))
})

test('a logo written to be slow to read is read at once', () => {
  const started = performance.now()
  for (const text of ['a', 'a(', 'a ']) logoMark(svg(`<path d="M0 0h4" transform="${text.repeat(200_000 / text.length)}"/>`))
  // The whole server would wait: read again from each letter, the first alone takes 30 s.
  assert.ok(performance.now() - started < 2_000)
})
