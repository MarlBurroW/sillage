import { createRequire } from 'node:module'
import xtermHeadless, { type IBufferCell, type ITerminalAddon } from '@xterm/headless'

/**
 * The server's own copy of a terminal screen, kept by the same emulator the browser runs
 * (xterm.js, headless). It is the source of truth a client resumes from: a viewer that connects,
 * reconnects or falls behind receives a snapshot that redraws the screen and restores its modes,
 * instead of a replay of raw bytes. A replay carried the queries earlier programs sent (Claude Code
 * asks for the background colour and the device attributes), which the browser answered again,
 * into the shell, as `^[]11;rgb:…^[[?1;2c` at the prompt; it also lost every mode set before the
 * buffer cut (an alternate screen, a mouse mode). A snapshot holds content and state only.
 *
 * The packages are CommonJS bundles whose exports Node cannot detect: default import, then names.
 * The addons' typings import the browser package, whose `lib="dom"` reference would pour DOM types
 * into the whole server (Node's streams and `fetch` then stop typing): they load untyped, with the
 * little used here declared below.
 */
const { Terminal } = xtermHeadless
const require = createRequire(import.meta.url)

interface SerializeAddonApi extends ITerminalAddon {
  serialize(options?: { scrollback?: number; excludeModes?: boolean; excludeAltBuffer?: boolean }): string
}
const { SerializeAddon } = require('@xterm/addon-serialize') as { SerializeAddon: new () => SerializeAddonApi }
const { Unicode11Addon } = require('@xterm/addon-unicode11') as { Unicode11Addon: new () => ITerminalAddon }

type HeadlessTerminal = InstanceType<typeof Terminal>

/** Same history as the browser's terminal (`TerminalView.tsx`), so a snapshot fills it and no more. */
export const SCROLLBACK_LINES = 5000

/**
 * State the serialize addon leaves out, read from the emulator's internals. A snapshot without it
 * is wrong in ways that type characters: a TUI that asked for SGR mouse reports (`?1006`) gets the
 * old X10 encoding after a reconnect, whose bytes reach it as keystrokes. Private fields of a
 * pinned xterm version; `test/terminal-screen.test.ts` fails if a bump renames them.
 */
interface XtermInternals {
  coreMouseService?: { activeEncoding?: string }
  coreService?: { isCursorHidden?: boolean; decPrivateModes?: { cursorStyle?: string; cursorBlink?: boolean } }
  buffer?: { scrollTop?: number; scrollBottom?: number; x?: number; y?: number }
  /** 0 when the parser rests between sequences. */
  _inputHandler?: { _parser?: { currentState?: number } }
  _oscLinkService?: { getLinkData?(id: number): { uri: string } | undefined }
}

/** Which hyperlink (OSC 8) a cell is part of, 0 for none. */
interface CellInternals {
  extended?: { urlId?: number }
}

/** A sequence still open after this many bytes is a broken stream, not one worth carrying over. */
const MAX_OPEN_SEQUENCE = 64 * 1024

const CURSOR_STYLES: Record<string, [blinking: number, steady: number]> = {
  block: [1, 2],
  underline: [3, 4],
  bar: [5, 6],
}

/** Colours the terminal reports to programs that ask (OSC 4, 10, 11, 12), as `#rrggbb`. */
export interface TerminalColors {
  foreground: string
  background: string
  cursor: string
  /** The 16 ANSI colours; 16–255 follow xterm's standard cube and grey ramp. */
  ansi: readonly string[]
}

/** Until a viewer tells its theme: Sillage's dark theme, which is also the default one. */
export const DEFAULT_TERMINAL_COLORS: TerminalColors = {
  foreground: '#f2eef4',
  background: '#0a070b',
  cursor: '#cd7be5',
  ansi: [
    '#2e2a33', '#e8706c', '#7fcf8a', '#e9cf6b', '#7aa6e6', '#d58fd8', '#6fcfd6', '#d8d6dc',
    '#6b6873', '#f2807a', '#8fdc99', '#f4dc7c', '#8ab4f0', '#e09fe3', '#80dce2', '#f6f5f8',
  ],
}

export interface ScreenEvents {
  /** BEL outside an escape sequence: the emulator tells a title's terminator from a bell. */
  onBell?(): void
  /** OSC 7 (`file://host/path`), sent by shells that report their directory. */
  onCwd?(path: string): void
  /**
   * An answer to a query the program sent (device attributes, cursor position, mode state, a
   * colour), to write to the program. Only the live screen of a running terminal answers: it is
   * the one place that sees every query once, viewers or not, and with the pty's true size.
   */
  onAnswer?(data: string): void
  /** The colours to report; read at each query, so a viewer's theme change applies at once. */
  colors?(): TerminalColors
}

/** A row of the screen as it is drawn. */
export interface ScreenRow {
  text: string
  /** It goes on in the next row: the terminal wrapped it, or the program filled it to its end. */
  continues: boolean
  /** Targets of the hyperlinks (OSC 8) in it, whole where the words that show them wrap or say something else. */
  links: string[]
}

export class TerminalScreen {
  private readonly terminal: HeadlessTerminal
  private readonly serializer: SerializeAddonApi
  private disposed = false
  /**
   * The bytes of an escape sequence the parser has started and not finished: a pty read can end
   * in the middle of one (`\x1b[3` then `1m`). A snapshot holds the screen, not the parser's
   * state, so it carries these bytes at its end; otherwise the client would print the remainder
   * (`1mRED`), or miss a mode the server applied (`\x1b[?100` then `6h`).
   */
  private openSequence = ''

  constructor(cols: number, rows: number, events: ScreenEvents = {}) {
    this.terminal = new Terminal({ cols, rows, scrollback: SCROLLBACK_LINES, allowProposedApi: true })
    this.serializer = new SerializeAddon()
    this.terminal.loadAddon(this.serializer)
    // Widths of emoji and CJK must match the browser's, which loads the same addon: a line measured
    // differently wraps differently, and a snapshot would redraw it elsewhere.
    this.terminal.loadAddon(new Unicode11Addon())
    this.terminal.unicode.activeVersion = '11'
    if (events.onBell) this.terminal.onBell(events.onBell)
    if (events.onCwd) {
      const onCwd = events.onCwd
      this.terminal.parser.registerOscHandler(7, (data) => {
        const path = cwdFromOsc7(data)
        if (path) onCwd(path)
        // Not consumed: the emulator ignores OSC 7 anyway.
        return false
      })
    }
    // The emulator answers queries (device attributes, cursor position, DECRQM, DECRQSS) through
    // onData. Screens rebuilt from a snapshot have no listener: what they parse was answered then.
    if (events.onAnswer) {
      const onAnswer = events.onAnswer
      const colors = events.colors ?? (() => DEFAULT_TERMINAL_COLORS)
      this.terminal.onData(onAnswer)
      // Colour queries need a theme, which a headless emulator lacks: answered here, in xterm's
      // own format, from the viewers' theme. A colour set by the program is left to the emulator.
      for (const code of [4, 10, 11, 12]) {
        this.terminal.parser.registerOscHandler(code, (data) => {
          const answers = colorAnswers(code, data, colors())
          if (answers === null) return false
          for (const answer of answers) onAnswer(answer)
          return true
        })
      }
    }
  }

  get cols(): number {
    return this.terminal.cols
  }

  get rows(): number {
    return this.terminal.rows
  }

  /** `parsed` runs once the emulator has applied `data`; snapshots taken after it include it. */
  write(data: string, parsed?: () => void): void {
    if (this.disposed) {
      parsed?.()
      return
    }
    this.terminal.write(data, () => {
      this.trackOpenSequence(data)
      parsed?.()
    })
  }

  private trackOpenSequence(data: string): void {
    const parser = (this.terminal as unknown as { _core?: XtermInternals })._core?._inputHandler?._parser
    if (!parser || parser.currentState === undefined || parser.currentState === 0) {
      this.openSequence = ''
      return
    }
    // Sequences start with ESC; their payloads (titles, sixels) hold none, their ST terminator
    // ends them. So the open one starts at the last ESC seen.
    const stream = this.openSequence + data
    const start = stream.lastIndexOf('\x1b')
    this.openSequence = start === -1 || stream.length - start > MAX_OPEN_SEQUENCE ? '' : stream.slice(start)
  }

  /** Resolves once everything written so far is parsed. */
  drain(): Promise<void> {
    return new Promise((resolve) => this.write('', resolve))
  }

  resize(cols: number, rows: number): void {
    if (this.disposed || (cols === this.terminal.cols && rows === this.terminal.rows)) return
    this.terminal.resize(cols, rows)
  }

  /**
   * Bytes that redraw this screen on a fresh terminal of the same size: history, screen, the
   * alternate screen when active, cursor and modes. `normalOnly` keeps the history and normal
   * screen without modes, for a new shell that continues below an ended one.
   */
  snapshot(options: { normalOnly?: boolean } = {}): string {
    if (this.disposed) return ''
    if (options.normalOnly) {
      return this.serializer.serialize({ scrollback: SCROLLBACK_LINES, excludeAltBuffer: true, excludeModes: true })
    }
    return this.serializer.serialize({ scrollback: SCROLLBACK_LINES }) + this.extraState() + this.openSequence
  }

  private extraState(): string {
    const core = (this.terminal as unknown as { _core?: XtermInternals })._core
    if (!core) return ''
    let out = ''
    const encoding = core.coreMouseService?.activeEncoding
    if (encoding === 'SGR') out += '\x1b[?1006h'
    else if (encoding === 'SGR_PIXELS') out += '\x1b[?1016h'

    const modes = core.coreService?.decPrivateModes
    const style = modes?.cursorStyle ? CURSOR_STYLES[modes.cursorStyle] : undefined
    if (style) out += `\x1b[${modes?.cursorBlink ? style[0] : style[1]} q`

    // A scroll region moves the cursor home when set: put it back where the program left it.
    const buffer = core.buffer
    const top = buffer?.scrollTop
    const bottom = buffer?.scrollBottom
    if (typeof top === 'number' && typeof bottom === 'number' && (top !== 0 || bottom !== this.terminal.rows - 1)) {
      const active = this.terminal.buffer.active
      const origin = this.terminal.modes.originMode
      out += `\x1b[${top + 1};${bottom + 1}r`
      out += `\x1b[${active.cursorY - (origin ? top : 0) + 1};${active.cursorX + 1}H`
    }

    if (core.coreService?.isCursorHidden) out += '\x1b[?25l'
    return out
  }

  /**
   * The history and screen as plain text, for readers that are not terminals (agents). Wrapped
   * rows join into their logical line; the alternate screen, when active, is what a person sees.
   */
  text(): { text: string; truncated: boolean } {
    if (this.disposed) return { text: '', truncated: false }
    const buffer = this.terminal.buffer.active
    const lines: string[] = []
    for (let index = 0; index < buffer.length; index += 1) {
      const line = buffer.getLine(index)
      if (!line) continue
      const content = line.translateToString(true)
      if (line.isWrapped && lines.length > 0) lines[lines.length - 1] += content
      else lines.push(content)
    }
    // Rows a cleared screen or a full-screen app leave empty at either end carry nothing.
    while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
    while (lines.length > 0 && lines[0] === '') lines.shift()
    // A full history has dropped its oldest lines.
    const truncated = this.terminal.buffer.normal.length >= SCROLLBACK_LINES + this.terminal.rows
    return { text: lines.join('\n'), truncated }
  }

  /** The rows in view as they are drawn, or the last `count` with those that scrolled away. */
  lastRows(count = this.rows): ScreenRow[] {
    if (this.disposed) return []
    const { _oscLinkService: targets } = (this.terminal as unknown as { _core?: XtermInternals })._core ?? {}
    const buffer = this.terminal.buffer.active
    const end = buffer.baseY + this.rows
    const start = Math.max(0, end - count)
    return Array.from({ length: end - start }, (_, index) => {
      const line = buffer.getLine(start + index)!
      const cells = Array.from({ length: this.cols }, (_, column) => line.getCell(column) as IBufferCell & CellInternals)
      const last = cells.at(-1)!
      return {
        text: line.translateToString(true),
        // The second half of a wide character holds nothing, and has no width.
        continues: buffer.getLine(start + index + 1)?.isWrapped === true || last.getChars() !== '' || last.getWidth() === 0,
        links: [...new Set(cells.map(({ extended }) => extended?.urlId))].flatMap((id) => (id && targets?.getLinkData?.(id)?.uri) || []),
      }
    })
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.terminal.dispose()
  }
}

/** A snapshot rebuilt into a screen, then read as text: what an ended terminal shows. */
export async function snapshotText(snapshot: string, cols: number, rows: number): Promise<{ text: string; truncated: boolean }> {
  const screen = new TerminalScreen(cols, rows)
  try {
    screen.write(snapshot)
    await screen.drain()
    return screen.text()
  } finally {
    screen.dispose()
  }
}

/** History and normal screen of a snapshot, without modes: the start of a relaunched shell. */
export async function normalScreenOf(snapshot: string, cols: number, rows: number): Promise<string> {
  const screen = new TerminalScreen(cols, rows)
  try {
    screen.write(snapshot)
    await screen.drain()
    return screen.snapshot({ normalOnly: true })
  } finally {
    screen.dispose()
  }
}

/** Path of an OSC 7 report: `file://host/path`, percent-encoded. Null for anything else. */
export function cwdFromOsc7(data: string): string | null {
  if (!data.startsWith('file://')) return null
  const slash = data.indexOf('/', 'file://'.length)
  if (slash === -1) return null
  try {
    const path = decodeURIComponent(data.slice(slash))
    return path.length > 0 ? path : null
  } catch {
    return null
  }
}

/** xterm's 256-colour palette: the 16 given, then the 6×6×6 cube, then 24 greys. */
function paletteColor(index: number, colors: TerminalColors): string | null {
  if (index < 0 || index > 255 || !Number.isInteger(index)) return null
  if (index < 16) return colors.ansi[index] ?? null
  const hex = (value: number) => value.toString(16).padStart(2, '0')
  if (index < 232) {
    const steps = [0x00, 0x5f, 0x87, 0xaf, 0xd7, 0xff]
    const cube = index - 16
    return `#${hex(steps[Math.floor(cube / 36)]!)}${hex(steps[Math.floor(cube / 6) % 6]!)}${hex(steps[cube % 6]!)}`
  }
  const grey = 8 + (index - 232) * 10
  return `#${hex(grey)}${hex(grey)}${hex(grey)}`
}

/** `#rrggbb` as xterm reports it: `rgb:rrrr/gggg/bbbb`, each byte doubled. */
function reportColor(color: string): string {
  const hex = /^#?([0-9a-f]{6})$/i.exec(color)?.[1] ?? '000000'
  const channel = (offset: number) => hex.slice(offset, offset + 2).repeat(2)
  return `rgb:${channel(0)}/${channel(2)}/${channel(4)}`
}

/**
 * The answers to an OSC colour query, or null when it sets colours instead of asking. `OSC 4` takes
 * `index;?` pairs; `OSC 10;?;?` asks for 10 then 11, as in xterm.
 */
export function colorAnswers(code: number, data: string, colors: TerminalColors): string[] | null {
  if (!data.includes('?')) return null
  const parts = data.split(';')
  const answers: string[] = []
  const st = '\x1b\\'
  if (code === 4) {
    for (let index = 0; index + 1 < parts.length; index += 2) {
      if (parts[index + 1] !== '?') continue
      const slot = Number(parts[index])
      const color = paletteColor(slot, colors)
      if (color) answers.push(`\x1b]4;${slot};${reportColor(color)}${st}`)
    }
    return answers
  }
  const dynamic = [colors.foreground, colors.background, colors.cursor]
  parts.forEach((part, offset) => {
    const slot = code + offset
    if (part !== '?' || slot > 12) return
    answers.push(`\x1b]${slot};${reportColor(dynamic[slot - 10]!)}${st}`)
  })
  return answers
}
