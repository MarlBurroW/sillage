import * as Dialog from '@radix-ui/react-dialog'
import { ChevronRight, X } from 'lucide-react'
import type { FormEvent, ReactNode } from 'react'
import { NavLink } from 'react-router-dom'
import { useTranslate } from '../../lib/i18n'
import { Button, Card, IconButton, InfoHint, cx } from '../ui'

/**
 * The shared shape of every settings section, so that pages differ by what they hold, not by how
 * they lay it out:
 *
 * - `SettingsHeader`: title, one-line description, explanation behind an info icon, and the
 *   section's main action (add, check…) always at the top right.
 * - `SettingsGroup`: a card of rows, with an optional small heading above it.
 * - `SettingsRow`: one setting or one entry: what it is, its state, one control on the right.
 * - `SettingsForm`: text settings saved together, Save at the bottom right of their card.
 * - `FormDialog`: forms open in a window, never inline under the button that opened them.
 *
 * Switches and selects apply at once; text goes through a dialog or an explicit save.
 */

export function SettingsHeader({
  icon,
  title,
  description,
  hint,
  badge,
  action,
}: {
  /** Before the title, for a section about one thing with a mark of its own (a CLI). */
  icon?: ReactNode
  title: string
  /** One line: what the section is for. Anything longer belongs in `hint`. */
  description?: string
  /** The explanation, behind an info icon beside the title. */
  hint?: ReactNode
  /** Beside the title: status applies to the whole section, not a card. */
  badge?: ReactNode
  /** The section's main action, at the top right. */
  action?: ReactNode
}) {
  const t = useTranslate()
  return (
    <header className="mb-4 flex flex-col gap-1">
      {/* Back to the list on touch layouts only; elsewhere the column is already visible. */}
      <NavLink to="/settings" className="flex items-center gap-1 text-sm text-ink-faint hover:text-ink lg:hidden">
        <ChevronRight size={14} className="rotate-180" />
        {t('settings.title')}
      </NavLink>
      {/* The action shares the title's line and wraps under it on a phone; the description keeps the full width. */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="flex min-w-0 items-center gap-x-2">
          {icon ? <span aria-hidden className="flex shrink-0 items-center">{icon}</span> : null}
          <h2 className="min-w-0 text-lg font-semibold tracking-tight break-words">{title}</h2>
          {hint ? <InfoHint label={title}>{hint}</InfoHint> : null}
          {badge}
        </div>
        {action ? <div className="flex shrink-0 items-center gap-2 sm:ml-auto">{action}</div> : null}
      </div>
      {description ? <p className="text-sm text-ink-faint">{description}</p> : null}
    </header>
  )
}

/** A card of rows. The heading, when there is one, sits above the card like a list title. */
export function SettingsGroup({
  title,
  count,
  hint,
  aside,
  action,
  plain = false,
  children,
}: {
  title?: string
  /** Number of entries, for registries. */
  count?: number
  hint?: ReactNode
  /** Short context right after the heading (where the group's items live), kept apart from `action`. */
  aside?: ReactNode
  /** Control that acts on the whole group, beside its heading. */
  action?: ReactNode
  /** Free content (a figure, a preview, an editor) instead of a list of rows. */
  plain?: boolean
  children: ReactNode
}) {
  return (
    <section className="flex flex-col gap-2" aria-label={title}>
      {title ? (
        // The action shares the heading's line and wraps under it on a phone, like the page header's:
        // squeezed beside it, a two-word heading broke over two lines.
        <div className="flex min-h-7 flex-wrap items-center gap-x-1 gap-y-2 px-1">
          <div className="flex min-w-0 items-center gap-1">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-faint">{title}</h3>
            {count ? (
              <span className="ml-1 rounded-full bg-surface-high px-1.5 text-xs font-medium text-ink-faint tabular-nums">{count}</span>
            ) : null}
            {hint ? <InfoHint label={title} size={13}>{hint}</InfoHint> : null}
            {aside ? <div className="ml-1 flex min-w-0 items-center gap-1">{aside}</div> : null}
          </div>
          {action ? <div className="ml-auto flex items-center gap-1">{action}</div> : null}
        </div>
      ) : null}
      <Card>
        {plain ? <div className="flex flex-col gap-4 px-5 py-4">{children}</div> : <ul className="divide-y divide-line">{children}</ul>}
      </Card>
    </section>
  )
}

/**
 * One line: icon, title with its explanation behind an info icon, an optional short detail
 * (state, not prose), a status read at a glance, and the controls. On a phone the controls wrap
 * under the title and stay on the right edge.
 */
export function SettingsRow({
  icon,
  title,
  hintLabel,
  hint,
  detail,
  status,
  fit = false,
  children,
}: {
  icon?: ReactNode
  title: ReactNode
  /** Accessible name of the info icon when `title` is not plain text. */
  hintLabel?: string
  hint?: ReactNode
  /** A few words under the title: an address, a plan, an identity. */
  detail?: ReactNode
  status?: ReactNode
  /** For a title of a few known words: the controls stay on its line for as long as both really fit. */
  fit?: boolean
  children?: ReactNode
}) {
  return (
    <li className="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-2 px-5 py-2.5">
      {icon ? <span className="flex size-5 shrink-0 items-center justify-center text-ink-faint">{icon}</span> : null}
      <span className={cx('flex flex-1 flex-col', fit ? 'min-w-max' : 'min-w-[11rem]')}>
        <span className="flex min-w-0 items-center gap-0.5 text-sm font-medium">
          <span className="flex min-w-0 items-center gap-2 truncate">{title}</span>
          {hint ? <InfoHint label={hintLabel ?? (typeof title === 'string' ? title : '')} size={13}>{hint}</InfoHint> : null}
        </span>
        {/* Only the title keeps its width: a longer detail must not push the controls to another line. */}
        {detail ? <span className={cx('truncate text-xs text-ink-faint', fit && 'w-0 min-w-full')}>{detail}</span> : null}
      </span>
      {status || children ? (
        <span className="ml-auto flex shrink-0 items-center gap-3">
          {status ? <span className="text-xs tabular-nums text-ink-faint">{status}</span> : null}
          {children ? <span className="flex items-center gap-1">{children}</span> : null}
        </span>
      ) : null}
    </li>
  )
}

/**
 * Text settings, saved together: a group whose footer holds Save, plus Cancel once something
 * changed. Save stays disabled while nothing differs from what is stored.
 */
export function SettingsForm({
  title,
  hint,
  dirty,
  busy = false,
  invalid = false,
  onSubmit,
  onReset,
  extra,
  children,
}: {
  title?: string
  hint?: ReactNode
  dirty: boolean
  busy?: boolean
  invalid?: boolean
  onSubmit: () => void
  onReset?: () => void
  /** Secondary controls on the footer's left (Test, Run now). */
  extra?: ReactNode
  children: ReactNode
}) {
  const t = useTranslate()
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (dirty && !busy && !invalid) onSubmit()
  }
  return (
    <section className="flex flex-col gap-2" aria-label={title}>
      {title ? (
        <div className="flex min-h-7 items-center gap-1 px-1">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-faint">{title}</h3>
          {hint ? <InfoHint label={title} size={13}>{hint}</InfoHint> : null}
        </div>
      ) : null}
      <Card>
        <form onSubmit={submit}>
          <div className="flex flex-col gap-4 px-5 py-4">{children}</div>
          <div className="flex flex-wrap items-center gap-2 border-t border-line px-5 py-3">
            {extra ? <div className="flex flex-wrap items-center gap-2">{extra}</div> : null}
            <div className="ml-auto flex items-center gap-2">
              {dirty && onReset ? <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={onReset}>{t('common.cancel')}</Button> : null}
              <Button type="submit" size="sm" busy={busy} disabled={!dirty || invalid}>{t('common.save')}</Button>
            </div>
          </div>
        </form>
      </Card>
    </section>
  )
}

/**
 * A form in its own window: a sheet from the bottom on phones, centred on large screens. Submit
 * with Enter; the footer holds Cancel and the action.
 */
export function FormDialog({
  open,
  onOpenChange,
  title,
  hint,
  submitLabel,
  busy = false,
  submitDisabled = false,
  onSubmit,
  footer,
  wide = false,
  children,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  hint?: ReactNode
  /** Omit for a dialog that only shows progress (a device code being confirmed). */
  submitLabel?: string
  busy?: boolean
  submitDisabled?: boolean
  onSubmit?: () => void
  /** Replaces the default footer. */
  footer?: ReactNode
  /** Room for the 80 columns of a terminal, on large screens. */
  wide?: boolean
  children: ReactNode
}) {
  const t = useTranslate()
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!busy && !submitDisabled) onSubmit?.()
  }
  return (
    <Dialog.Root open={open} onOpenChange={(next) => { if (!busy) onOpenChange(next) }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/60 backdrop-blur-[2px]" />
        <Dialog.Content aria-describedby={undefined}
          className={cx('surface fixed inset-x-0 bottom-0 z-50 flex max-h-[90dvh] flex-col rounded-t-xl border border-line shadow-pop sm:inset-auto sm:top-1/2 sm:left-1/2 sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-xl', wide ? 'sm:w-[min(42rem,calc(100vw-2rem))]' : 'sm:w-[min(30rem,calc(100vw-2rem))]')}>
          {/* No form without a submit: a body with its own form (a sign-in) must not nest in one. */}
          <Body onSubmit={onSubmit ? submit : undefined}>
            <div className="flex items-center gap-1 border-b border-line px-5 py-3">
              <Dialog.Title className="min-w-0 text-sm font-semibold break-words">{title}</Dialog.Title>
              {hint ? <InfoHint label={title} size={13}>{hint}</InfoHint> : null}
              <Dialog.Close asChild><IconButton label={t('common.close')} className="ml-auto" disabled={busy}><X size={18} /></IconButton></Dialog.Close>
            </div>
            <div className="flex min-h-0 flex-col gap-4 overflow-y-auto px-5 py-4">{children}</div>
            {footer !== undefined ? footer : (
              <div className={cx('flex justify-end gap-2 border-t border-line px-5 py-3')}>
                <Dialog.Close asChild><Button type="button" size="sm" variant="ghost" disabled={busy}>{t('common.cancel')}</Button></Dialog.Close>
                {submitLabel ? <Button type="submit" size="sm" busy={busy} disabled={submitDisabled}>{submitLabel}</Button> : null}
              </div>
            )}
          </Body>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function Body({ onSubmit, children }: { onSubmit?: (event: FormEvent) => void; children: ReactNode }) {
  return onSubmit
    ? <form onSubmit={onSubmit} className="flex min-h-0 flex-col">{children}</form>
    : <div className="flex min-h-0 flex-col">{children}</div>
}
