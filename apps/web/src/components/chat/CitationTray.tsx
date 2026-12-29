import { MessageSquareQuote, X } from 'lucide-react'
import { citationRef, type CodeCitation } from '../../lib/code-citations'
import { useTranslate } from '../../lib/i18n'
import { IconButton } from '../ui'

/**
 * Cited lines waiting above the composer, one row each: the reference opens them in the editor, the
 * field takes an optional comment. Rows rather than chips: a review is read and edited comment by
 * comment, and a chip has no room for one.
 */
export function CitationTray({
  citations,
  onChange,
  onRemove,
  onOpen,
}: {
  citations: CodeCitation[]
  onChange: (id: string, comment: string) => void
  onRemove: (id: string) => void
  onOpen?: (citation: CodeCitation) => void
}) {
  const t = useTranslate()
  if (citations.length === 0) return null

  return (
    <ul className="flex flex-col gap-1 px-1 pb-1.5" aria-label={t('citations.label')}>
      {citations.map((citation) => {
        const ref = citationRef(citation)
        return (
          <li key={citation.id} className="flex items-center gap-2 rounded-md border border-line bg-surface-high py-1 pr-1 pl-2 text-xs">
            <MessageSquareQuote size={13} className="shrink-0 text-ink-faint roomy:size-3.5" aria-hidden />
            <button
              type="button"
              onClick={onOpen ? () => onOpen(citation) : undefined}
              disabled={!onOpen}
              title={t('code.ref.open')}
              className="min-w-0 max-w-[45%] shrink-0 truncate font-mono text-[0.6875rem] text-ink-soft enabled:hover:text-ink enabled:hover:underline"
              dir="rtl"
            >
              <bdi>{ref}</bdi>
            </button>
            <input
              data-citation-comment={citation.id}
              value={citation.comment}
              onChange={(event) => onChange(citation.id, event.target.value)}
              placeholder={t('citations.comment')}
              aria-label={t('citations.commentOn', { ref })}
              className="min-h-7 min-w-0 flex-1 rounded bg-transparent px-1 text-ink outline-none placeholder:text-ink-faint focus-visible:ring-1 focus-visible:ring-accent"
            />
            <IconButton type="button" size="sm" label={t('citations.remove', { ref })} onClick={() => onRemove(citation.id)}>
              <X size={13} className="roomy:size-3.5" />
            </IconButton>
          </li>
        )
      })}
    </ul>
  )
}
