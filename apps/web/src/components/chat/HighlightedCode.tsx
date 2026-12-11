import { useMemo } from 'react'
import { highlight, useHighlighterReady } from '../../lib/highlight'
import { cx } from '../ui'

/**
 * Highlighted code in pre tags. Lazy-load the library, showing first blocks plainly before
 * highlighting rather than delaying text during download.
 */
export function HighlightedCode({
  code,
  language,
  wrap = false,
  className,
}: {
  code: string
  /** Empty, unknown, or oversized code stays unhighlighted. */
  language: string
  wrap?: boolean
  className?: string
}) {
  const ready = useHighlighterReady()
  // React writes the HTML again for any new object, equal or not. As in Markdown, the same code must
  // retain its DOM: hundreds of spans to lay out, and the reader's text selection.
  const markup = useMemo(() => {
    const rendered = ready ? highlight(code, language) : null
    return rendered?.applied ? { __html: rendered.html } : null
  }, [ready, code, language])

  return (
    <pre className={cx('overflow-x-auto', wrap && 'break-words whitespace-pre-wrap', className)}>
      {markup ? (
        // hljs spans use theme tokens from index.css.
        <code className="hljs" dangerouslySetInnerHTML={markup} />
      ) : (
        // Render as text and let React escape, requiring no manual sanitization.
        <code>{code}</code>
      )}
    </pre>
  )
}
