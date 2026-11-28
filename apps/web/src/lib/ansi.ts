/**
 * Raw terminal bytes (as a CLI hands back a shell's output) turned into styled runs, so a static
 * view can look like the terminal that produced them without running a terminal emulator. Keeps
 * SGR styling (colors, bold, dim, italic, underline), drops every other escape, and resolves
 * carriage-return redraws (progress bars) to the last state of each line.
 */

export interface AnsiStyle {
  /** 0–15 for the theme palette, or a `#rrggbb` the program chose explicitly. */
  fg?: number | string
  bg?: number | string
  bold?: boolean
  dim?: boolean
  italic?: boolean
  underline?: boolean
}

export interface AnsiRun {
  text: string
  style: AnsiStyle
}

/** One line of runs; an empty array is a blank line. */
export type AnsiLine = AnsiRun[]

// SGR first (kept), then OSC strings and remaining CSI/escape sequences (dropped).
const TOKEN = /\u001b\[([0-9;:]*)m|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b\[[0-?]*[ -/]*[@-~]|\u001b[@-Z\\-_]|\r/g

export function parseAnsi(raw: string): AnsiLine[] {
  // Style carries across lines: a program may color several lines with one sequence.
  let style: AnsiStyle = {}
  return raw.split('\n').map((source) => {
    const line = source.replace(/\r+$/, '')
    let runs: AnsiRun[] = []
    let last = 0
    const push = (text: string) => {
      if (text) runs.push({ text, style })
    }
    for (const match of line.matchAll(TOKEN)) {
      push(line.slice(last, match.index))
      last = match.index + match[0].length
      if (match[0] === '\r') runs = []
      else if (match[1] !== undefined) style = applySgr(style, match[1])
    }
    push(line.slice(last))
    return runs
  })
}

/** Text without styling, for copying or measuring. */
export function plainAnsi(lines: AnsiLine[]): string {
  return lines.map((runs) => runs.map((run) => run.text).join('')).join('\n')
}

function applySgr(current: AnsiStyle, params: string): AnsiStyle {
  const codes = params === '' ? [0] : params.split(/[;:]/).map((code) => Number(code) || 0)
  let next = { ...current }
  for (let i = 0; i < codes.length; i++) {
    const code = codes[i]!
    if (code === 0) next = {}
    else if (code === 1) next.bold = true
    else if (code === 2) next.dim = true
    else if (code === 3) next.italic = true
    else if (code === 4) next.underline = true
    else if (code === 22) next.bold = next.dim = undefined
    else if (code === 23) next.italic = undefined
    else if (code === 24) next.underline = undefined
    else if (code >= 30 && code <= 37) next.fg = code - 30
    else if (code >= 90 && code <= 97) next.fg = code - 90 + 8
    else if (code === 39) next.fg = undefined
    else if (code >= 40 && code <= 47) next.bg = code - 40
    else if (code >= 100 && code <= 107) next.bg = code - 100 + 8
    else if (code === 49) next.bg = undefined
    else if (code === 38 || code === 48) {
      const [color, used] = extendedColor(codes, i + 1)
      if (color !== undefined) next[code === 38 ? 'fg' : 'bg'] = color
      i += used
    }
  }
  return next
}

/** `5;n` (256 colors) or `2;r;g;b` (true color) after 38/48. Returns the color and codes consumed. */
function extendedColor(codes: number[], at: number): [number | string | undefined, number] {
  if (codes[at] === 5) {
    const n = codes[at + 1] ?? 0
    return [n < 16 ? n : xterm256(n), 2]
  }
  if (codes[at] === 2) return [hex(codes[at + 1] ?? 0, codes[at + 2] ?? 0, codes[at + 3] ?? 0), 4]
  return [undefined, 0]
}

function xterm256(n: number): string {
  if (n >= 232) {
    const level = 8 + (n - 232) * 10
    return hex(level, level, level)
  }
  const index = n - 16
  const step = (value: number) => (value === 0 ? 0 : 55 + value * 40)
  return hex(step(Math.floor(index / 36)), step(Math.floor(index / 6) % 6), step(index % 6))
}

function hex(r: number, g: number, b: number): string {
  return `#${[r, g, b].map((value) => Math.max(0, Math.min(255, value)).toString(16).padStart(2, '0')).join('')}`
}
