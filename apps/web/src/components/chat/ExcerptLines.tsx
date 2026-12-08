import { languageFromPath } from '../../lib/highlight'
import { HighlightedCode } from './HighlightedCode'

/** Fixed so a band can be placed by line count rather than measured. */
const LINE_PX = 18
/** Matches `py-2` on the gutter and the code. */
const PAD_PX = 8

/** Height of `count` lines with their padding, for placeholders while the text loads. */
export function excerptHeight(count: number): number {
  return count * LINE_PX + PAD_PX * 2
}

/**
 * Numbered, highlighted lines of a file. `band` marks a span of them (line numbers) under the text:
 * highlighted HTML may not split cleanly by line, so the mark is drawn rather than wrapped.
 */
export function ExcerptLines({ path, lines, first, band }: {
  path: string
  lines: string[]
  first: number
  band?: { start: number; end: number }
}) {
  return (
    <div className="relative flex overflow-x-auto bg-sunken font-mono text-[0.75rem]" style={{ lineHeight: `${LINE_PX}px` }}>
      {band ? (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 bg-accent-wash"
          style={{ top: PAD_PX + (band.start - first) * LINE_PX, height: (band.end - band.start + 1) * LINE_PX }}
        />
      ) : null}
      <div aria-hidden className="relative shrink-0 select-none px-2 py-2 text-right text-ink-faint">
        {lines.map((_, index) => <div key={index}>{first + index}</div>)}
      </div>
      <HighlightedCode code={lines.join('\n')} language={languageFromPath(path)} className="relative min-w-0 flex-1 py-2 pr-3" />
    </div>
  )
}
