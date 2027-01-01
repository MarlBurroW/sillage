import { MessageSquareQuote, X } from 'lucide-react'
import { Fragment, useState } from 'react'
import { citationOf, citeInComposer, diffMarker as marker, type CodeCitation } from '../lib/code-citations'
import { useComposerAvailable } from '../lib/composer-ref'
import type { DiffHunk } from '../lib/diff'
import { highlight, languageFromPath, useHighlighterReady } from '../lib/highlight'
import { useTranslate } from '../lib/i18n'
import { cx } from './ui'
import '../styles/diff-lines.css'

/** Rows picked in one hunk, by index; `to` may come before `from`. */
interface Picked {
  hunk: number
  from: number
  to: number
}

/**
 * Unified diff hunks shared by changes panels and tool renderers. Current state comes from Git,
 * history from logs, calls from payloads, but all show the same structure and need consistent
 * reading.
 *
 * `citable` views let the reader pick lines and cite them in the open conversation's message, to
 * review what an agent changed: a click on a line number picks it, a click on another extends to
 * a range, a third starts over. No modifier key, so it works by touch too.
 *
 * An excerpt has neither header nor line numbers: their places close rather than stay empty.
 * `wrap`, set on a phone, says whether long lines fold: one column of numbers is all that fits there.
 */
export function DiffHunks({ hunks, path, citable = false, wrap }: { hunks: DiffHunk[]; path: string; citable?: boolean | ((citation: CodeCitation) => void); wrap?: boolean }) {
  const t = useTranslate()
  const ready = useHighlighterReady()
  const language = languageFromPath(path)
  const composerOpen = useComposerAvailable()
  const cite = typeof citable === 'function' ? citable : citeInComposer
  const picking = typeof citable === 'function' || (citable && composerOpen)
  const [picked, setPicked] = useState<Picked | null>(null)

  const pick = (hunk: number, row: number) => {
    setPicked((current) =>
      current && current.hunk === hunk && current.from === current.to && current.from !== row
        ? { ...current, to: row }
        : current && current.hunk === hunk && current.from === row && current.to === row ? null : { hunk, from: row, to: row },
    )
  }

  return (
    <>
      {hunks.map((hunk, hunkIndex) => {
        const range = picking && picked?.hunk === hunkIndex
          ? { low: Math.min(picked.from, picked.to), high: Math.max(picked.from, picked.to) }
          : null
        const narrow = wrap !== undefined
        const numbered = hunk.lines.some((line) => line.before !== null || line.after !== null)
        // At the top of the file, its place says nothing the numbers do not.
        const top = hunkIndex === 0 && /^@@ -[01](,\d+)? \+[01](,\d+)? @@\s*$/.test(hunk.header ?? '')
        return (
          <div key={`${hunkIndex}-${hunk.header}`} data-top={top ? '' : undefined} className="diff-hunk overflow-x-auto">
            {hunk.header ? <p className={cx('diff-hunk-head bg-surface-high px-2.5 py-1 font-mono text-[0.625rem] text-ink-faint', narrow && 'truncate')}>
              {hunk.header}
            </p> : hunkIndex > 0 ? <hr className="border-line" /> : null}
            <table className={cx('w-full border-collapse font-mono sg-tinted-code', narrow ? 'text-[length:inherit]' : 'diff-lines text-[0.6875rem]')}>
              <tbody>
                {hunk.lines.map((line, index) => {
                  const selected = range !== null && index >= range.low && index <= range.high
                  const number = line.after ?? line.before
                  return (
                    <Fragment key={index}>
                      <tr
                        data-kind={line.kind}
                        data-picked={selected ? '' : undefined}
                        className={cx(
                          selected ? 'bg-accent-wash' : line.kind === 'added' ? 'bg-positive/12' : line.kind === 'removed' ? 'bg-critical/12' : null,
                        )}
                      >
                        {/* Exclude line numbers from selection so copied diffs produce code rather than numbered code. */}
                        {numbered && !narrow ? <td className="w-8 border-r border-line/60 px-1 text-right text-ink-soft select-none">
                          {line.before ?? ''}
                        </td> : null}
                        {numbered ? <td className="w-8 border-r border-line/60 p-0 text-right align-top text-ink-soft select-none">
                          {picking && number !== null && line.kind !== 'meta' ? (
                            <button
                              type="button"
                              aria-label={t(line.after === null ? 'citations.diff.pickRemoved' : 'citations.diff.pick', { line: number })}
                              aria-pressed={selected}
                              onClick={() => pick(hunkIndex, index)}
                              className="block w-full cursor-pointer px-1 text-right hover:bg-accent-wash hover:text-ink pointer-coarse:min-h-6"
                            >
                              {/* With a single gutter, a removed line still has its original number. */}
                              {(narrow ? number : line.after) ?? '\u00a0'}
                            </button>
                          ) : (
                            <span className="block px-1">{(narrow ? number : line.after) ?? ''}</span>
                          )}
                        </td> : null}
                        <td className={cx('px-1.5 text-ink-soft', wrap ? 'pl-[calc(0.375rem+2ch)] -indent-[2ch] whitespace-pre-wrap [overflow-wrap:anywhere]' : 'whitespace-pre')}>
                          <span className="diff-sign">{marker(line)}</span>
                          <DiffCode text={line.text} language={ready ? language : ''} />
                        </td>
                      </tr>
                      {range && index === range.high ? (
                        <tr>
                          <td colSpan={3} className="diff-cite border-y border-line bg-surface px-1.5 py-1">
                            <span className="flex items-center gap-1 font-sans">
                              <button
                                type="button"
                                onClick={() => {
                                  cite(citationOf(path, hunk.lines.slice(range.low, range.high + 1)))
                                  setPicked(null)
                                }}
                                className="inline-flex min-h-7 items-center gap-1.5 rounded px-2 text-xs text-accent hover:bg-accent-wash"
                              >
                                <MessageSquareQuote size={13} className="roomy:size-3.5" />
                                {t('citations.cite')}
                              </button>
                              <button
                                type="button"
                                aria-label={t('citations.diff.clear')}
                                title={t('citations.diff.clear')}
                                onClick={() => setPicked(null)}
                                className="inline-flex size-7 items-center justify-center rounded text-ink-faint hover:bg-surface-high hover:text-ink"
                              >
                                <X size={13} className="roomy:size-3.5" />
                              </button>
                            </span>
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          </div>
        )
      })}
    </>
  )
}

/**
 * Highlight diff lines individually rather than as continuous code because removed and added lines
 * never coexist. Multiline comments/templates may highlight imperfectly; ignoreIllegals makes this
 * harmless and acceptable for diffs.
 */
export function DiffCode({ text, language }: { text: string; language: string }) {
  const rendered = highlight(text, language)

  return rendered.applied ? (
    // Tokens are hljs spans styled through theme tokens.
    <span className="hljs" dangerouslySetInnerHTML={{ __html: rendered.html }} />
  ) : (
    // Render as text and let React escape without manual sanitization.
    <>{text}</>
  )
}
