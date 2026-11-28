import type { CSSProperties } from 'react'
import type { AnsiLine, AnsiStyle } from '../lib/ansi'

/**
 * Styled terminal runs as plain inline text, so selection and copy behave like any page text.
 * Palette colors resolve to `--sg-ansi-*` theme tokens, which keeps output legible in light and
 * dark themes; explicit 256/true colors are the program's choice and pass through.
 */
export function AnsiText({ lines }: { lines: AnsiLine[] }) {
  return lines.map((runs, index) => (
    // Lines never reorder within one render: the index is a stable key here.
    <span key={index}>
      {index > 0 ? '\n' : null}
      {runs.map((run, at) => {
        const style = cssOf(run.style)
        return style ? <span key={at} style={style}>{run.text}</span> : run.text
      })}
    </span>
  ))
}

function color(value: number | string): string {
  return typeof value === 'number' ? `var(--sg-ansi-${value})` : value
}

function cssOf(style: AnsiStyle): CSSProperties | null {
  const css: CSSProperties = {}
  if (style.fg !== undefined) css.color = color(style.fg)
  if (style.bg !== undefined) css.backgroundColor = color(style.bg)
  if (style.bold) css.fontWeight = 600
  if (style.dim) css.opacity = 0.65
  if (style.italic) css.fontStyle = 'italic'
  if (style.underline) css.textDecoration = 'underline'
  return Object.keys(css).length > 0 ? css : null
}
