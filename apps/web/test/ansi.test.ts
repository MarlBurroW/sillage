import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseAnsi, plainAnsi } from '../src/lib/ansi'

test('colors and weights become styled runs, reset ends them', () => {
  const [line] = parseAnsi('\u001b[1;32m✓\u001b[0m pass \u001b[91mfail\u001b[39m')
  assert.deepEqual(line, [
    { text: '✓', style: { bold: true, fg: 2 } },
    { text: ' pass ', style: {} },
    { text: 'fail', style: { fg: 9 } },
  ])
})

test('256 and true colors pass through as hex, palette indexes below 16 stay indexes', () => {
  const [line] = parseAnsi('\u001b[38;5;4ma\u001b[38;5;196mb\u001b[48;2;10;20;30mc')
  assert.deepEqual(line!.map((run) => run.style), [{ fg: 4 }, { fg: '#ff0000' }, { fg: '#ff0000', bg: '#0a141e' }])
})

test('a style set on one line carries to the next, as in a terminal', () => {
  const lines = parseAnsi('\u001b[33mwarn:\nstill yellow\u001b[0m\nplain')
  assert.deepEqual(lines[1], [{ text: 'still yellow', style: { fg: 3 } }])
  assert.deepEqual(lines[2], [{ text: 'plain', style: {} }])
})

test('carriage-return redraws keep the last state, CRLF endings are not redraws', () => {
  const lines = parseAnsi('[##  ] 20%\r[####] 100%\r\nnext\r\n')
  assert.equal(plainAnsi(lines), '[####] 100%\nnext\n')
})

test('non-color escapes (cursor moves, titles, clears) are dropped', () => {
  const lines = parseAnsi('\u001b]0;title\u0007\u001b[2K\u001b[1Ghello\u001b[?25l')
  assert.equal(plainAnsi(lines), 'hello')
})
