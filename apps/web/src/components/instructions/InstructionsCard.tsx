import { useEffect, useEffectEvent, useState, type ReactNode } from 'react'
import { formatCount } from '../../lib/format'
import { useTranslate } from '../../lib/i18n'
import { Markdown } from '../chat/Markdown'
import { FormFoot, ListCard, NothingHere, RowCause, Segmented, cx } from '../ui'

/**
 * A text of instructions as a card of its page, on larger screens: written or read as agents will,
 * its length and who changed it last beside Save. The text has the card's whole surface and grows
 * with what it holds, so that only the page scrolls. On a phone, `MarkdownEditor`.
 *
 * The draft follows the server's version until something is typed: what an agent adds meanwhile
 * shows, and never overwrites what one is writing.
 */
export function InstructionsCard({ title, hint, action, label, value, canEdit, maxLength, placeholder, saving, error, by, note, kept, onDraft, onSave, className }: {
  title: string
  hint?: ReactNode
  /** Before « Write | Preview »: which file, when there are several. */
  action?: ReactNode
  /** Names the text for a screen reader. */
  label: string
  value: string
  canEdit: boolean
  maxLength: number
  placeholder: string
  saving: boolean
  error: Error | null
  /** Who changed it last, and when. */
  by?: ReactNode
  /** Over the text: what is to be known before writing in it. */
  note?: ReactNode
  /** What was being written when this card was last taken off the page. */
  kept?: string
  /** Every change of the draft, null once there is none: `kept` comes from it. */
  onDraft?: (draft: string | null) => void
  onSave: (content: string) => void
  /** Its least height, which depends on what stands over it: a `min-h-*`. */
  className?: string
}) {
  const t = useTranslate()
  const [draft, setDraft] = useState<string | null>(kept ?? null)
  const [view, setView] = useState<'write' | 'read'>('write')
  const text = draft ?? value
  const dirty = draft !== null && draft !== value
  const change = (next: string | null) => {
    setDraft(next)
    onDraft?.(next === value ? null : next)
  }

  // Once saved, it follows the server's version again; so does what was kept of it, which would hide the next one.
  const written = useEffectEvent(() => change(null))
  useEffect(() => {
    if (draft !== null && draft === value) written()
  }, [draft, value])

  const about = (
    <span className="flex min-w-0 items-center gap-3 text-xs text-ink-faint">
      <span className="shrink-0 tabular-nums">{t('instructions.count', { count: formatCount(text.length) })}</span>
      {by ? <span className="min-w-0 truncate">{by}</span> : null}
    </span>
  )
  const height = className ?? 'min-h-60'
  return (
    <ListCard title={title} hint={hint} content="bare" className="[&:has(textarea:focus)>.desk-card]:border-accent"
      action={<>
        {action}
        {canEdit ? <Segmented<'write' | 'read'> low tabs label={title} value={view} onChange={setView} options={[{ value: 'write', label: t('board.editor.write') }, { value: 'read', label: t('board.editor.preview') }]} /> : null}
      </>}
      foot={canEdit ? <FormFoot dirty={dirty} busy={saving} onReset={() => change(null)} onSave={() => onSave(text)} extra={about} /> : <div className="desk-foot">{about}</div>}>
      <div>
        {note}
        {canEdit && view === 'write' ? (
          <textarea aria-label={label} value={text} maxLength={maxLength} placeholder={placeholder} spellCheck={false} data-dirty={dirty} onChange={(event) => change(event.target.value)}
            className={cx('block w-full resize-none field-sizing-content bg-transparent px-[19px] py-4 font-mono text-13 text-ink outline-none placeholder:font-sans placeholder:text-ink-faint', height)} />
        ) : (
          <div role="group" aria-label={label} tabIndex={0} className={cx('px-[19px] py-4 text-sm focus-visible:-outline-offset-2 [&_.sg-markdown:first-child>:first-child]:mt-0', height)}>
            {text.trim() ? <Markdown text={text} /> : <NothingHere className="p-0!">{t('instructions.empty')}</NothingHere>}
          </div>
        )}
        {error ? <div className="px-[19px] pb-4"><RowCause live tone="critical">{error.message}</RowCause></div> : null}
      </div>
    </ListCard>
  )
}
