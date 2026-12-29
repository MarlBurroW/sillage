import type { TerminalColorsDto } from '@sillage/protocol'
import type { ITheme } from '@xterm/xterm'

/**
 * The terminal's colours, read from the theme tokens (`styles/tokens.css`, `--sg-term-*` for the
 * sixteen ANSI colours). xterm takes colour values, not CSS variables, and its WebGL renderer wants
 * them as plain sRGB: each token is resolved through the page, then converted by a canvas.
 */

const ANSI_KEYS = [
  'black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white',
  'brightBlack', 'brightRed', 'brightGreen', 'brightYellow', 'brightBlue', 'brightMagenta', 'brightCyan', 'brightWhite',
] as const

let probe: HTMLSpanElement | null = null
let canvas: CanvasRenderingContext2D | null = null

/** A token as `#rrggbb` (or `rgba()` when translucent); `fallback` when it does not resolve. */
function resolve(token: string, fallback: string): string {
  if (!probe) {
    probe = document.createElement('span')
    probe.style.display = 'none'
    // High contrast answers every colour with the system's text colour, the terminal's ground included.
    probe.style.setProperty('forced-color-adjust', 'none')
    document.body.append(probe)
  }
  probe.style.color = ''
  probe.style.color = `var(${token}, ${fallback})`
  const computed = getComputedStyle(probe).color
  canvas ??= document.createElement('canvas').getContext('2d', { willReadFrequently: true })
  if (!canvas || !computed) return fallback
  canvas.clearRect(0, 0, 1, 1)
  canvas.fillStyle = fallback
  canvas.fillStyle = computed
  canvas.fillRect(0, 0, 1, 1)
  const [r = 0, g = 0, b = 0, a = 255] = canvas.getImageData(0, 0, 1, 1).data
  if (a === 255) return `#${[r, g, b].map((value) => value.toString(16).padStart(2, '0')).join('')}`
  return `rgba(${r}, ${g}, ${b}, ${(a / 255).toFixed(3)})`
}

export function terminalTheme(): ITheme {
  const theme: ITheme = {
    background: resolve('--sg-sunken', '#101014'),
    foreground: resolve('--sg-ink', '#e6e6e6'),
    cursor: resolve('--sg-accent', '#a070ff'),
    cursorAccent: resolve('--sg-sunken', '#101014'),
    selectionBackground: resolve('--sg-accent-wash', '#3a3050'),
    selectionInactiveBackground: resolve('--sg-surface-high', '#2a2a30'),
    scrollbarSliderBackground: resolve('--sg-line', '#33333a'),
    scrollbarSliderHoverBackground: resolve('--sg-line-strong', '#44444c'),
    scrollbarSliderActiveBackground: resolve('--sg-line-strong', '#44444c'),
  }
  ANSI_KEYS.forEach((key, index) => {
    theme[key] = resolve(`--sg-term-${index}`, '#808080')
  })
  return theme
}

/**
 * Theme switches and appearance sliders (hue, tint, lift, applied as inline variables) both change
 * the tokens, and both land on `<html>`: watch its attributes rather than the theme setting alone.
 * Sliders send bursts, hence one update per frame.
 */
export function subscribeTerminalTheme(listener: () => void): () => void {
  let frame: number | null = null
  const observer = new MutationObserver(() => {
    if (frame !== null) return
    frame = requestAnimationFrame(() => {
      frame = null
      listener()
    })
  })
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'style', 'class'] })
  return () => {
    observer.disconnect()
    if (frame !== null) cancelAnimationFrame(frame)
  }
}

/** The code font as a name list xterm can measure: CSS `var()` would freeze its first measurement. */
export function terminalFontFamily(): string {
  return getComputedStyle(document.documentElement).getPropertyValue('--font-mono').trim() || 'ui-monospace, monospace'
}

/** Search match colours; xterm's decorations take `#rrggbb` only. */
export function searchDecorations() {
  const wash = resolve('--sg-accent-wash', '#3a3050')
  const caution = resolve('--sg-caution', '#d0a030')
  return {
    matchBackground: wash,
    matchOverviewRuler: wash,
    activeMatchBackground: wash,
    activeMatchBorder: caution,
    activeMatchColorOverviewRuler: caution,
  }
}


/** `#rrggbb` from a resolved colour, dropping any transparency: what the server reports to programs. */
function opaque(color: string | undefined, fallback: string): string {
  if (color && /^#[0-9a-f]{6}$/i.test(color)) return color
  const channels = color?.match(/\d+(\.\d+)?/g)?.slice(0, 3).map((value) => Math.round(Number(value)))
  if (!channels || channels.length < 3) return fallback
  return `#${channels.map((value) => value.toString(16).padStart(2, '0')).join('')}`
}

/** The theme as the server reports it to programs that ask (Claude Code checks the background). */
export function terminalColors(theme: ITheme = terminalTheme()): TerminalColorsDto {
  return {
    foreground: opaque(theme.foreground, '#e6e6e6'),
    background: opaque(theme.background, '#101014'),
    cursor: opaque(theme.cursor, '#a070ff'),
    ansi: ANSI_KEYS.map((key) => opaque(theme[key], '#808080')),
  }
}
