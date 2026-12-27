import { X } from 'lucide-react'
import { Fragment, useState, type ReactNode } from 'react'
import { diffMarker } from '../lib/code-citations'
import type { DiffLine } from '../lib/diff'
import { remarkKey, type ReviewRemarks } from '../lib/diff-remarks'
import { languageFromPath, useHighlighterReady } from '../lib/highlight'
import { useTranslate } from '../lib/i18n'
import { returnPublishes, usePhoneLayout } from '../lib/viewport'
import { DiffCode } from './DiffHunks'
import { Button, IconButton, cx } from './ui'
import * as Sheet from './ui/Sheet'

export interface Remarking {
  remarks: ReviewRemarks
  /** Absent for those who can only read. */
  save?: (path: string, line: DiffLine, comment: string) => void
  /** What was already said about a line, shown under it. */
  said?: (path: string, line: DiffLine) => ReactNode
}

/**
 * Lines of a diff the reader can remark on, one press per line, as the guided review and a pull
 * request's files show them. On a phone the lines wrap, a finger scrolling the page and nothing else,
 * and the remark is written in a sheet, which stays above the keyboard.
 */
export function RemarkableLines({ path, lines, remarking, divided }: {
  path: string
  lines: DiffLine[]
  remarking: Remarking
  divided: boolean
}) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const ready = useHighlighterReady()
  const language = ready ? languageFromPath(path) : ''
  const [editing, setEditing] = useState<string | null>(null)
  const { remarks, save, said } = remarking

  return (
    // A container, so that a remark keeps the visible width while the code scrolls under it.
    <div className={cx('@container', !phone && 'overflow-x-auto', divided && 'border-t-4 border-line')}>
      <div className={cx('font-mono', phone ? 'type-12 leading-[1.6]' : 'w-max min-w-full text-[0.6875rem] leading-5')}>
        {lines.map((line, index) => {
          const key = remarkKey(path, line)
          const number = line.after ?? line.before
          const remark = remarks[key]
          const kind = line.kind === 'added' ? 'bg-positive/12' : line.kind === 'removed' ? 'bg-critical/12' : null
          const tone = editing === key ? 'bg-accent-wash' : kind
          const label = t(line.after === null ? 'review.remark.onRemoved' : 'review.remark.on', { line: number ?? '' })
          const code = (
            <>
              <span className="w-10 shrink-0 pr-2 text-right text-ink-faint/80 select-none">{number}</span>
              <span className={cx('pr-3 text-ink-soft', phone ? 'min-w-0 flex-1 pl-[2ch] -indent-[2ch] whitespace-pre-wrap [overflow-wrap:anywhere]' : 'whitespace-pre')}>{diffMarker(line)}{' '}<DiffCode text={line.text} language={language} /></span>
            </>
          )
          return (
            <Fragment key={index}>
              {save && number !== null && line.kind !== 'meta' ? (
                <button
                  type="button"
                  aria-label={label}
                  aria-expanded={editing === key}
                  onClick={() => setEditing((current) => (current === key ? null : key))}
                  className={cx('flex w-full text-left hover:bg-accent-wash focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent pointer-coarse:min-h-6', tone)}
                >
                  {code}
                </button>
              ) : <div className={cx('flex', tone)}>{code}</div>}
              {said?.(path, line)}
              {editing !== key ? null : phone ? (
                <RemarkSheet
                  title={label}
                  path={path}
                  code={<div className={cx('flex py-1.5', kind ?? 'bg-surface-high')}>{code}</div>}
                  initial={remark?.comment ?? ''}
                  onCancel={() => setEditing(null)}
                  onSave={(comment) => { save?.(path, line, comment); setEditing(null) }}
                />
              ) : (
                <RemarkEditor
                  initial={remark?.comment ?? ''}
                  onCancel={() => setEditing(null)}
                  onSave={(comment) => { save?.(path, line, comment); setEditing(null) }}
                />
              )}
              {remark && (phone || editing !== key) ? (
                <div className="sticky left-0 flex w-[100cqw] items-start gap-2 border-y border-line bg-surface py-1.5 pr-1 pl-2.5 font-sans text-[0.8125rem] leading-snug phone:pl-4 phone:type-15">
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

/** What is written about the line it quotes, with the keyboard up at once. */
function RemarkSheet({ title, path, code, initial, onCancel, onSave }: {
  title: string
  path: string
  code: ReactNode
  initial: string
  onCancel: () => void
  onSave: (comment: string) => void
}) {
  const t = useTranslate()
  const [text, setText] = useState(initial)
  return (
    <Sheet.Root open onOpenChange={(open) => { if (!open) onCancel() }}>
      <Sheet.Content initialFocus="field" aria-describedby={undefined}>
        <form className="contents" onSubmit={(event) => { event.preventDefault(); onSave(text) }}>
          <Sheet.Header title={title} detail={path} />
          <Sheet.Body className="flex flex-col gap-3">
            <div className="max-h-24 shrink-0 overflow-hidden rounded-lg font-mono type-12 leading-[1.6]">{code}</div>
            <textarea autoFocus rows={3} value={text} aria-label={t('review.remark.label')} placeholder={t('review.remark.label')}
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => { if (returnPublishes(event)) { event.preventDefault(); if (text.trim() || initial) onSave(text) } }}
              className="block max-h-[40dvh] min-h-20 w-full shrink-0 resize-none rounded-md border border-line-strong bg-canvas px-3 py-2 text-base text-ink [field-sizing:content] placeholder:text-ink-faint focus-visible:outline-2 focus-visible:outline-accent" />
          </Sheet.Body>
          <Sheet.Footer>
            <Button type="button" variant="ghost" onClick={onCancel}>{t('dialog.cancel')}</Button>
            <Button type="submit" disabled={!text.trim() && !initial}>{t('review.remark.add')}</Button>
          </Sheet.Footer>
        </form>
      </Sheet.Content>
    </Sheet.Root>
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
          if (returnPublishes(event)) { event.preventDefault(); if (text.trim() || initial) onSave(text) }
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
