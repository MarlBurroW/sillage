import assert from 'node:assert/strict'
import { test } from 'node:test'
import xtermHeadless from '@xterm/headless'
import { DEFAULT_TERMINAL_COLORS, TerminalScreen, colorAnswers, cwdFromOsc7, normalScreenOf, snapshotText, type ScreenRow } from '../src/terminals/screen.js'

async function fed(screen: TerminalScreen, data: string): Promise<void> {
  screen.write(data)
  await screen.drain()
}

/** Internals the snapshot restores beyond the serialize addon (`screen.ts`): read the same way here. */
function internals(screen: TerminalScreen) {
  const core = (screen as unknown as { terminal: { _core: Record<string, any> } }).terminal._core
  return {
    encoding: core.coreMouseService.activeEncoding,
    protocol: core.coreMouseService.activeProtocol,
    cursorHidden: core.coreService.isCursorHidden,
    cursorStyle: core.coreService.decPrivateModes.cursorStyle,
    cursorBlink: core.coreService.decPrivateModes.cursorBlink,
    scrollTop: core.buffer.scrollTop,
    scrollBottom: core.buffer.scrollBottom,
    cursorX: core.buffer.x,
    cursorY: core.buffer.y,
    bracketedPaste: core.coreService.decPrivateModes.bracketedPasteMode,
    altScreen: (screen as unknown as { terminal: { buffer: { active: { type: string } } } }).terminal.buffer.active.type,
  }
}

test('the private fields a snapshot reads still exist in this xterm version', () => {
  const terminal = new xtermHeadless.Terminal({ cols: 20, rows: 5, allowProposedApi: true })
  const core = (terminal as unknown as { _core: Record<string, any> })._core
  assert.equal(typeof core.coreMouseService?.activeEncoding, 'string')
  assert.equal(typeof core.coreService?.isCursorHidden, 'boolean')
  assert.equal(typeof core.coreService?.decPrivateModes, 'object')
  assert.equal(typeof core.buffer?.scrollTop, 'number')
  assert.equal(typeof core.buffer?.scrollBottom, 'number')
  terminal.dispose()
})

test('a snapshot restores the state a TUI set, so a reconnected viewer sends what it expects', async () => {
  const source = new TerminalScreen(40, 10)
  await fed(source, 'before\r\n')
  // A TUI: alternate screen, SGR mouse reports, bracketed paste, a bar cursor, a scroll region,
  // hidden cursor, then output placing the cursor inside the region.
  await fed(source, '\x1b[?1049h\x1b[?1000;1006h\x1b[?2004h\x1b[5 q\x1b[3;8r\x1b[?25l\x1b[5;7Hinside')
  const snapshot = source.snapshot()

  const copy = new TerminalScreen(40, 10)
  await fed(copy, snapshot)
  assert.deepEqual(internals(copy), internals(source))
  assert.equal(internals(copy).encoding, 'SGR')
  assert.equal(internals(copy).altScreen, 'alternate')
  assert.equal(copy.text().text, source.text().text)
  source.dispose()
  copy.dispose()
})

test('a snapshot holds no query a terminal would answer into the shell', async () => {
  const screen = new TerminalScreen(40, 10)
  // What Claude Code sends at start: background colour and device attributes.
  await fed(screen, '\x1b]11;?\x07\x1b[c\x1b[6nprompt$ ')
  const snapshot = screen.snapshot()
  assert.ok(!snapshot.includes(']11;?'), snapshot)
  assert.ok(!/\x1b\[c|\x1b\[6n/.test(snapshot), snapshot)
  assert.match(snapshot, /prompt\$ /)
  screen.dispose()
})

test('a snapshot taken in the middle of an escape sequence lets the stream finish it', async () => {
  // A pty read can end anywhere: here inside a colour, then inside a mouse mode a TUI enables.
  const source = new TerminalScreen(40, 5)
  await fed(source, 'prompt$ \x1b[3')
  const first = source.snapshot()
  await fed(source, '1mRED\x1b[0m \x1b[?1000;100')
  const second = source.snapshot()
  await fed(source, '6h')

  for (const snapshot of [first, second]) {
    const copy = new TerminalScreen(40, 5)
    await fed(copy, snapshot)
    // What the server streamed after that snapshot.
    await fed(copy, snapshot === first ? '1mRED\x1b[0m \x1b[?1000;1006h' : '6h')
    // `1mRED` would mean the snapshot lost the sequence the stream finishes.
    assert.equal(copy.text().text.trimEnd(), 'prompt$ RED', JSON.stringify(snapshot))
    assert.deepEqual(internals(copy).encoding, 'SGR')
    copy.dispose()
  }
  assert.equal(source.text().text.trimEnd(), 'prompt$ RED')
  source.dispose()
})

test('text joins wrapped rows into their line and trims the empty end', async () => {
  const screen = new TerminalScreen(10, 4)
  await fed(screen, 'abcdefghijklmno\r\nshort\r\n')
  assert.deepEqual(screen.text(), { text: 'abcdefghijklmno\nshort', truncated: false })
  screen.dispose()
})

test('a bell outside a title rings, a title terminator does not', async () => {
  let bells = 0
  const screen = new TerminalScreen(20, 5, { onBell: () => bells++ })
  await fed(screen, '\x1b]0;a title\x07text')
  assert.equal(bells, 0)
  await fed(screen, '\x07')
  assert.equal(bells, 1)
  screen.dispose()
})

test('an ended screen reads back as text, and its normal screen continues without modes', async () => {
  const screen = new TerminalScreen(30, 5)
  await fed(screen, 'line one\r\nline two\r\n\x1b[?2004h\x1b[?1049hfull screen app')
  const snapshot = screen.snapshot()
  screen.dispose()
  assert.equal((await snapshotText(snapshot, 30, 5)).text, 'full screen app')
  const normal = await normalScreenOf(snapshot, 30, 5)
  assert.ok(!normal.includes('?1049h') && !normal.includes('?2004h'), normal)
  assert.equal((await snapshotText(normal, 30, 5)).text, 'line one\nline two')
})

test('the last rows are those in view, or more of what scrolled away', async () => {
  const screen = new TerminalScreen(10, 3)
  const last = (count?: number) => screen.lastRows(count).map(({ text }) => text)
  await fed(screen, 'one\r\ntwo\r\n0123456789wrapped\r\n')
  assert.deepEqual(last(), ['0123456789', 'wrapped', ''])
  assert.deepEqual(last(4), ['two', '0123456789', 'wrapped', ''])
  assert.deepEqual(last(200), ['one', 'two', '0123456789', 'wrapped', ''])
  // A program that takes the whole screen shows nothing of what came before.
  await fed(screen, '\x1b[?1049h\x1b[HTUI')
  assert.deepEqual(last(200), ['TUI', '', ''])
  screen.dispose()
  assert.deepEqual(screen.lastRows(), [])
})

test('a row says whether it goes on in the next, however wide its characters are', async () => {
  const goesOn = async (written: string) => {
    const screen = new TerminalScreen(10, 3)
    await fed(screen, written)
    const [{ text, continues }] = screen.lastRows() as [ScreenRow]
    screen.dispose()
    return [text, continues]
  }
  assert.deepEqual(await goesOn('short\r\nnext'), ['short', false])
  assert.deepEqual(await goesOn('0123456789next'), ['0123456789', true])
  // By the program itself, as one that draws the whole screen does.
  assert.deepEqual(await goesOn('0123456789\r\nnext'), ['0123456789', true])
  assert.deepEqual(await goesOn('01234567\u5bc6\r\nnext'), ['01234567\u5bc6', true])
  // Wrapped one column early: a wide character does not fit in the last.
  assert.deepEqual(await goesOn('012345678\u5bc6'), ['012345678', true])
})

test('a row gives the targets of its hyperlinks, on the screen of a full-screen program too', async () => {
  const screen = new TerminalScreen(10, 3)
  const link = (target: string, words: string) => `\x1b]8;id=1;${target}\x1b\\${words}\x1b]8;;\x1b\\`
  await fed(screen, `${link('https://example.test/?a=1;b=2', 'over two rows')} ${link('https://example.test/docs', 'docs')}`)
  assert.deepEqual(screen.lastRows().map(({ links }) => links), [['https://example.test/?a=1;b=2'], ['https://example.test/?a=1;b=2', 'https://example.test/docs'], []])
  await fed(screen, `\x1b[?1049h\x1b[H${link('https://example.test/login', 'here')}`)
  assert.deepEqual(screen.lastRows().map(({ links }) => links), [['https://example.test/login'], [], []])
  screen.dispose()
})

test('OSC 7 reports decode to a path', () => {
  assert.equal(cwdFromOsc7('file://marldev/home/me/my%20project'), '/home/me/my project')
  assert.equal(cwdFromOsc7('file:///tmp'), '/tmp')
  assert.equal(cwdFromOsc7('http://x/y'), null)
  assert.equal(cwdFromOsc7('file://host'), null)
})

test('the live screen answers queries once, colours from the viewers’ theme', async () => {
  const answers: string[] = []
  const colors = { ...DEFAULT_TERMINAL_COLORS, background: '#f0eef4', ansi: DEFAULT_TERMINAL_COLORS.ansi.map((color, index) => (index === 1 ? '#c03030' : color)) }
  const screen = new TerminalScreen(40, 5, { onAnswer: (data) => answers.push(data), colors: () => colors })
  await fed(screen, 'ab\x1b[c\x1b[6n\x1b]11;?\x07\x1b]4;1;?;196;?\x1b\\')
  assert.deepEqual(answers, [
    '\x1b[?1;2c',
    '\x1b[1;3R',
    '\x1b]11;rgb:f0f0/eeee/f4f4\x1b\\',
    '\x1b]4;1;rgb:c0c0/3030/3030\x1b\\',
    '\x1b]4;196;rgb:ffff/0000/0000\x1b\\',
  ])
  // A program setting the background asks nothing.
  answers.length = 0
  await fed(screen, '\x1b]11;#000000\x07')
  assert.deepEqual(answers, [])
  screen.dispose()
})

test('colour queries follow xterm: OSC 10;?;? asks for the foreground then the background', () => {
  assert.deepEqual(colorAnswers(10, '?;?', DEFAULT_TERMINAL_COLORS), [
    '\x1b]10;rgb:f2f2/eeee/f4f4\x1b\\',
    '\x1b]11;rgb:0a0a/0707/0b0b\x1b\\',
  ])
  assert.equal(colorAnswers(11, 'rgb:00/00/00', DEFAULT_TERMINAL_COLORS), null)
  assert.deepEqual(colorAnswers(4, '255;?', DEFAULT_TERMINAL_COLORS), ['\x1b]4;255;rgb:eeee/eeee/eeee\x1b\\'])
})

test('a screen rebuilt from a snapshot answers nothing', async () => {
  // Only the live screen of a running terminal has a listener; temporary screens stay silent.
  const text = await snapshotText('\x1b[c\x1b]11;?\x07hello', 20, 3)
  assert.equal(text.text, 'hello')
})
