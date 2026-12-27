import { useMemo, useRef } from 'react'
import { highlight, useHighlighterReady } from '../../lib/highlight'
import { useLiveHtml } from '../../lib/live-html'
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
  const markup = useMemo(() => {
    const rendered = ready ? highlight(code, language) : null
    return rendered?.applied ? rendered.html : null
  }, [ready, code, language])

  return (
    <pre className={cx('overflow-x-auto', wrap && 'break-words whitespace-pre-wrap', className)}>
      {markup !== null ? <Highlighted html={markup} /> : (
        // Render as text and let React escape, requiring no manual sanitization.
        <code>{code}</code>
      )}
    </pre>
  )
}

/** hljs spans, on the theme's tokens (index.css). Hundreds of them: code being written keeps those it has. */
function Highlighted({ html }: { html: string }) {
  const element = useRef<HTMLElement>(null)
  return <code ref={element} className="hljs" dangerouslySetInnerHTML={useLiveHtml(element, html)} />
}
