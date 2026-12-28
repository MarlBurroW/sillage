import { Check, LoaderCircle } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslate } from '../../lib/i18n'
import { Button } from './Button'
import { cx } from './cx'

export type SaveState = 'modified' | 'saving' | 'saved' | null

/** Long enough to be read by someone who looked elsewhere while it saved. */
const SAVED_MS = 3_000
/** What a save changed comes back with the answer, or in the refresh right after it. */
const SETTLE_MS = 1_500

/**
 * Where a save stands, from what the page already knows: `busy` while it runs, `dirty` as long as
 * something differs from what is stored. A row that saves by itself has no `dirty`, and says `failed`
 * instead. `forget` is for « Cancel »: what is put back was not saved.
 */
export function useSaveState({ dirty = false, busy, failed = false }: { dirty?: boolean; busy: boolean; failed?: boolean }): { state: SaveState; forget: () => void } {
  const [saved, setSaved] = useState(false)
  const asked = useRef(false)
  useEffect(() => {
    if (busy) {
      asked.current = true
      setSaved(false)
      return
    }
    if (!asked.current) return
    if (!dirty && !failed) {
      asked.current = false
      setSaved(true)
      return
    }
    // Still different, or refused: the page says why, and typing the old value back is no save.
    const timer = setTimeout(() => { asked.current = false }, SETTLE_MS)
    return () => clearTimeout(timer)
  }, [busy, dirty, failed])
  useEffect(() => {
    if (!saved) return
    const timer = setTimeout(() => setSaved(false), SAVED_MS)
    return () => clearTimeout(timer)
  }, [saved])
  return { state: busy ? 'saving' : dirty ? 'modified' : saved ? 'saved' : null, forget: () => { asked.current = false } }
}

/** That state in words. It is there from the start, empty: a screen reader only speaks what changes in it. */
export function SaveSay({ state, className }: { state: SaveState; className?: string }) {
  const t = useTranslate()
  return (
    <span role="status" className={cx('desk-say', className)}>
      {state === 'saving' ? <LoaderCircle size={14} aria-hidden="true" className="motion-safe:animate-spin" /> : state === 'saved' ? <Check size={14} aria-hidden="true" className="text-positive" /> : null}
      {state === null ? null : t(`desk.save.${state}`)}
    </span>
  )
}

/**
 * The foot of a card whose settings are saved together: 52 px from the start, so that nothing moves
 * when something is typed. In words what is not saved yet, then « Save »; « Cancel » only as long as
 * there is something to put back. Goes last in the card, inside its form.
 */
export function FormFoot({ dirty, busy = false, invalid = false, onReset, onSave, saveLabel, extra }: {
  dirty: boolean
  busy?: boolean
  invalid?: boolean
  /** Puts the stored values back. */
  onReset?: () => void
  /** Without a form around it. */
  onSave?: () => void
  saveLabel?: string
  /** At the left: what else one can do with it (test it, run it now). */
  extra?: ReactNode
}) {
  const t = useTranslate()
  const { state, forget } = useSaveState({ dirty, busy })
  const save = useRef<HTMLSpanElement>(null)
  // A page has several cards: only the one with something to save shows its main action.
  const due = dirty || busy
  return (
    <div className="desk-foot">
      {extra}
      <span className="min-w-0 flex-1" />
      <SaveSay state={state} />
      {dirty && onReset ? (
        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => {
          forget()
          onReset()
          // Its button leaves with what it put back: the keyboard goes on from the card.
          const card = save.current?.closest<HTMLElement>('.desk-card')
          requestAnimationFrame(() => { if (document.activeElement === document.body) card?.querySelector<HTMLElement>('input, textarea, [role=combobox], button')?.focus({ preventScroll: true }) })
        }}>{t('common.cancel')}</Button>
      ) : null}
      <span ref={save} className="contents">
        <Button type={onSave ? 'button' : 'submit'} size="sm" variant={due ? 'primary' : 'secondary'}
          busy={busy} disabled={!dirty || invalid} onClick={onSave}>{saveLabel ?? t('common.save')}</Button>
      </span>
    </div>
  )
}
