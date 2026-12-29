import { Pencil, Plus, X } from 'lucide-react'
import { Fragment, useId, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent } from 'react'
import { diffMarker } from '../lib/code-citations'
import type { DiffLine } from '../lib/diff'
import { remarkKey, type ReviewRemark } from '../lib/diff-remarks'
import { giveFocus } from '../lib/focus-ring'
import { languageFromPath, useHighlighterReady } from '../lib/highlight'
import { useTranslate } from '../lib/i18n'
import { useRovingFocus } from '../lib/roving-focus'
import { returnPublishes } from '../lib/viewport'
import { Markdown } from './chat/Markdown'
import { DiffCode } from './DiffHunks'
import type { Remarking } from './RemarkableLines'
import { Button, IconButton, Tag, TextArea } from './ui'
import '../styles/remark-lines.css'

const LINES = { rows: '.remark-line[role=button]', others: true }

/** How many figures the longest number has: one width for a whole file. */
export const digitsOf = (lines: DiffLine[]) => String(Math.max(0, ...lines.map((line) => Math.max(line.before ?? 0, line.after ?? 0)))).length

/**
 * `RemarkableLines` on larger screens. Pressing a line opens its remark under it: with the pointer
 * anywhere on the line, or from the keyboard, ↑ ↓ then Enter. `within`: the page around them scrolls
 * them all together and holds the keyboard's one stop; otherwise a quote does both for itself.
 */
export function RemarkLines({ path, lines, remarking, within = false }: {
  path: string
  lines: DiffLine[]
  remarking: Remarking
  within?: boolean
}) {
  const ready = useHighlighterReady()
  const language = ready ? languageFromPath(path) : ''
  const { remarks, save, said } = remarking
  // What is being written outlives these lines: folded, or left for another tab, it is found again.
  const own = useRef(new Map<string, string>())
  const drafts = remarking.drafts ?? own.current
  const [writing, setWriting] = useState<readonly string[]>(() => lines.map((line) => remarkKey(path, line)).filter((key) => drafts.has(key)))
  const roving = useRovingFocus<HTMLDivElement>(LINES)

  const open = (key: string) => {
    if (!drafts.has(key)) drafts.set(key, remarks[key]?.comment ?? '')
    // One at a time, unless something was written in the others.
    setWriting((current) => {
      const kept = current.filter((other) => other !== key && changed(drafts.get(other), remarks[other]))
      for (const other of current) if (other !== key && !kept.includes(other)) drafts.delete(other)
      return [...kept, key]
    })
  }
  const close = (key: string) => {
    drafts.delete(key)
    setWriting((current) => current.filter((other) => other !== key))
  }

  const body = (
    <div className="remark-lines" style={within ? undefined : { '--remark-digits': digitsOf(lines) } as CSSProperties}>
      {lines.map((line, index) => {
        const key = remarkKey(path, line)
        const number = line.after ?? line.before
        const remark = remarks[key]
        const editing = writing.includes(key)
        const already = said?.(path, line)
        const opens = save !== undefined && number !== null && line.kind !== 'meta'
        return (
          <Fragment key={index}>
            <Line line={line} language={language} editing={editing} onOpen={opens ? () => (editing ? close(key) : open(key)) : undefined} />
            {already ? <div className="remark-under">{already}</div> : null}
            {editing ? (
              <div className="remark-under">
                <RemarkEditor saved={remark?.comment ?? ''} initial={drafts.get(key) ?? ''} onText={(text) => drafts.set(key, text)} onCancel={() => close(key)}
                  onSave={(comment) => { save?.(path, line, comment); close(key) }} />
              </div>
            ) : remark ? <div className="remark-under"><OwnRemark remark={remark} onEdit={save && (() => open(key))} onRemove={save && (() => save(path, line, ''))} /></div> : null}
          </Fragment>
        )
      })}
    </div>
  )
  return within ? body : <div ref={roving} className="remark-scroll">{body}</div>
}

const changed = (text: string | undefined, remark: ReviewRemark | undefined) => (text ?? '').trim() !== (remark?.comment ?? '')

/** Heard one after the other, the lines are what they say: which one it is and what pressing it does come after. */
function Line({ line, language, editing, onOpen }: { line: DiffLine; language: string; editing: boolean; onOpen?: () => void }) {
  const t = useTranslate()
  const does = useId()
  const became = line.kind === 'added' ? t('review.line.added') : line.kind === 'removed' ? t('review.line.removed') : null
  // Not a real button: its code is read, selected and copied like any other.
  const press = onOpen ? {
    role: 'button', tabIndex: 0, 'aria-expanded': editing,
    'aria-describedby': does,
    onClick: (event: MouseEvent<HTMLElement>) => {
      const selection = window.getSelection()
      if (event.detail > 0 && selection?.isCollapsed === false && selection.containsNode(event.currentTarget, true)) return
      onOpen()
    },
    onKeyDown: (event: KeyboardEvent) => {
      if (event.key !== 'Enter' && event.key !== ' ') return
      event.preventDefault()
      onOpen()
    },
  } : null
  return (
    <div {...press} className="remark-line" data-kind={line.kind === 'added' || line.kind === 'removed' ? line.kind : undefined} data-line={line.after ?? undefined} data-line-before={line.after === null ? line.before ?? undefined : undefined}>
      <span aria-hidden="true" data-number="">{line.before}</span>
      <span aria-hidden="true" data-number="">{line.after}</span>
      <span data-sign="" {...(became ? { role: 'img', 'aria-label': became } : null)}>{diffMarker(line)}</span>
      <span {...(line.text.trim() ? null : { role: 'img', 'aria-label': t('review.line.blank') })}><DiffCode text={line.text} language={language} /></span>
      {onOpen ? <span id={does} aria-hidden="true" aria-label={t(line.after === null ? 'review.remark.onRemoved' : 'review.remark.on', { line: line.after ?? line.before ?? '' })} className="remark-plus"><Plus size={14} /></span> : null}
    </div>
  )
}

/** A remark written and not sent yet. */
function OwnRemark({ remark, onEdit, onRemove }: { remark: ReviewRemark; onEdit?: () => void; onRemove?: () => void }) {
  const t = useTranslate()
  return (
    <div className="remark-own" data-remark="">
      <p className="flex min-h-7 items-center gap-2">
        <b className="font-medium">{t('review.remark.you')}</b>
        <Tag>{t('review.remark.pending')}</Tag>
        <span className="flex-1" />
        {onEdit ? <IconButton size="sm" label={t('review.remark.edit')} onClick={onEdit}><Pencil size={14} /></IconButton> : null}
        {onRemove ? <IconButton size="sm" label={t('review.remark.remove')} onClick={onRemove}><X size={14} /></IconButton> : null}
      </p>
      <div className="wrap-anywhere [--sg-read-leading:1.4286] [--sg-read-size:0.875]"><Markdown text={remark.comment} /></div>
    </div>
  )
}

function RemarkEditor({ saved, initial, onText, onCancel, onSave }: {
  saved: string
  initial: string
  onText: (text: string) => void
  onCancel: () => void
  onSave: (comment: string) => void
}) {
  const t = useTranslate()
  const [text, setText] = useState(initial)
  const [asking, setAsking] = useState(false)
  const box = useRef<HTMLFormElement>(null)
  const field = () => box.current?.querySelector('textarea') ?? null
  const ready = Boolean(text.trim() || saved)
  /** The line it is about is right above: it takes the focus back, and the keyboard goes on from there. */
  const leave = (act: () => void) => {
    let line = box.current?.closest('.remark-under') ?? null
    while (line && !line.matches('.remark-line')) line = line.previousElementSibling
    act()
    giveFocus(line as HTMLElement | null)
  }
  return (
    <form ref={box} className="flex flex-col gap-2" onSubmit={(event) => { event.preventDefault(); if (ready) leave(() => onSave(text)) }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.preventDefault()
        event.stopPropagation()
        if (asking) { setAsking(false); giveFocus(field()) } else if (text.trim() !== saved) setAsking(true)
        else leave(onCancel)
      }}>
      <TextArea autoFocus={!initial || initial === saved} rows={2} value={text} aria-label={t('review.remark.label')} placeholder={t('review.remark.label')}
        onChange={(event) => { setText(event.target.value); onText(event.target.value); setAsking(false) }}
        onKeyDown={(event) => { if (returnPublishes(event)) { event.preventDefault(); if (ready) leave(() => onSave(text)) } }} />
      {asking ? (
        <div role="group" aria-label={t('sheet.discard.title')} className="flex items-center justify-end gap-2">
          <span className="min-w-0 flex-1 truncate font-medium">{t('sheet.discard.title')}</span>
          <Button size="low" variant="ghost" autoFocus onClick={() => { setAsking(false); giveFocus(field()) }}>{t('sheet.discard.keep')}</Button>
          <Button size="low" variant="danger" onClick={() => leave(onCancel)}>{t('sheet.discard.confirm')}</Button>
        </div>
      ) : (
        <div className="flex items-center justify-end gap-2">
          <span className="min-w-0 flex-1 text-xs text-ink-faint">{t('review.remark.kept')}</span>
          <Button size="low" variant="ghost" type="button" onClick={() => (text.trim() !== saved ? setAsking(true) : leave(onCancel))}>{t('dialog.cancel')}</Button>
          <Button size="low" variant="secondary" type="submit" disabled={!ready}>{t(saved ? 'review.remark.save' : 'review.remark.add')}</Button>
        </div>
      )}
    </form>
  )
}
