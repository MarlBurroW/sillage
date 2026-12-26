import { X } from 'lucide-react'
import { Fragment, useState, type ReactNode } from 'react'
import { diffMarker } from '../lib/code-citations'
import type { DiffLine } from '../lib/diff'
import { remarkKey, type ReviewRemarks } from '../lib/diff-remarks'
import { languageFromPath, useHighlighterReady } from '../lib/highlight'
import { useTranslate } from '../lib/i18n'
import { DiffCode } from './DiffHunks'
import { Button, IconButton, cx } from './ui'

export interface Remarking {
  remarks: ReviewRemarks
  /** Absent for those who can only read. */
  save?: (path: string, line: DiffLine, comment: string) => void
  /** What was already said about a line, shown under it. */
  said?: (path: string, line: DiffLine) => ReactNode
}

/**
 * Lines of a diff the reader can remark on, one press per line, as the guided review and a pull
 * request's files show them.
 */
export function RemarkableLines({ path, lines, remarking, divided }: {
  path: string
  lines: DiffLine[]
  remarking: Remarking
  divided: boolean
}) {
  const t = useTranslate()
  const ready = useHighlighterReady()
  const language = ready ? languageFromPath(path) : ''
  const [editing, setEditing] = useState<string | null>(null)
  const { remarks, save, said } = remarking

  return (
    // A container, so that a remark keeps the visible width while the code scrolls under it.
    <div className={cx('@container overflow-x-auto', divided && 'border-t-4 border-line')}>
      <div className="w-max min-w-full font-mono text-[0.6875rem] leading-5">
        {lines.map((line, index) => {
          const key = remarkKey(path, line)
          const number = line.after ?? line.before
          const remark = remarks[key]
          const tone = editing === key ? 'bg-accent-wash' : line.kind === 'added' ? 'bg-positive/12' : line.kind === 'removed' ? 'bg-critical/12' : null
          const code = (
            <>
              <span className="w-10 shrink-0 pr-2 text-right text-ink-faint/80 select-none">{number}</span>
              <span className="pr-3 whitespace-pre text-ink-soft">{diffMarker(line)}{' '}<DiffCode text={line.text} language={language} /></span>
            </>
          )
          return (
            <Fragment key={index}>
              {save && number !== null && line.kind !== 'meta' ? (
                <button
                  type="button"
                  aria-label={t(line.after === null ? 'review.remark.onRemoved' : 'review.remark.on', { line: number })}
                  aria-expanded={editing === key}
                  onClick={() => setEditing((current) => (current === key ? null : key))}
                  className={cx('flex w-full text-left hover:bg-accent-wash focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent pointer-coarse:min-h-6', tone)}
                >
                  {code}
                </button>
              ) : <div className={cx('flex', tone)}>{code}</div>}
              {said?.(path, line)}
              {editing === key ? (
                <RemarkEditor
                  initial={remark?.comment ?? ''}
                  onCancel={() => setEditing(null)}
                  onSave={(comment) => { save?.(path, line, comment); setEditing(null) }}
                />
              ) : remark ? (
                <div className="sticky left-0 flex w-[100cqw] items-start gap-2 border-y border-line bg-surface py-1.5 pr-1 pl-2.5 font-sans text-[0.8125rem] leading-snug">
                  <span className="min-w-0 flex-1 py-1 break-words whitespace-pre-line">{remark.comment}</span>
                  <IconButton size="sm" label={t('review.remark.remove')} onClick={() => save?.(path, line, '')}><X size={14} /></IconButton>
                </div>
              ) : null}
            </Fragment>
          )
        })}
      </div>
    </div>
  )
}

function RemarkEditor({ initial, onCancel, onSave }: { initial: string; onCancel: () => void; onSave: (comment: string) => void }) {
  const t = useTranslate()
  const [text, setText] = useState(initial)
  return (
    <div className="sticky left-0 w-[100cqw] border-y border-line bg-surface p-2 font-sans">
      <textarea
        autoFocus
        rows={2}
        value={text}
        aria-label={t('review.remark.label')}
        placeholder={t('review.remark.label')}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') { event.stopPropagation(); onCancel() }
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); onSave(text) }
        }}
        className="block w-full resize-y rounded-md border border-line-strong bg-canvas px-2 py-1.5 text-base text-ink placeholder:text-ink-faint focus-visible:outline-2 focus-visible:outline-accent md:text-[0.8125rem]"
      />
      <div className="mt-1.5 flex justify-end gap-1.5">
        <Button size="sm" variant="ghost" onClick={onCancel}>{t('dialog.cancel')}</Button>
        <Button size="sm" disabled={!text.trim() && !initial} onClick={() => onSave(text)}>{t('review.remark.add')}</Button>
      </div>
    </div>
  )
}
