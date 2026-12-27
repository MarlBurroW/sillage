import { ChevronLeft } from 'lucide-react'
import { createContext, useContext, type FormEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import { useTranslate } from '../../lib/i18n'
import { usePhoneBack, useWaitingElsewhere } from '../../lib/phone-nav'
import { usePhoneLayout } from '../../lib/viewport'
import { BackLink } from '../BackLink'
import { BarInfo } from '../phone/PhoneScreen'
import { Button, Card, IconButton, InfoHint, ScreenButton, ScreenHeader, buttonClass, cx } from '../ui'
import * as Sheet from '../ui/Sheet'
import { Tooltip } from '../ui/Tooltip'

/**
 * The shared shape of every settings section, so that pages differ by what they hold, not by how
 * they lay it out:
 *
 * - `SettingsHeader`: title, one-line description, explanation behind an info icon, and the
 *   section's main action (`HeaderAction`: add, check…) at the top right.
 * - `SettingsGroup`: a card of rows, with an optional small heading above it.
 * - `SettingsRow`: one setting or one entry: what it is, its state, one control on the right.
 * - `SettingsForm`: text settings saved together, Save at the bottom right of their card.
 * - `FormDialog`: forms open in a window, never inline under the button that opened them.
 *
 * Switches and selects apply at once; text goes through a dialog or an explicit save. On a phone the
 * same pieces take the shape of its lists: the header is the screen's bar, a group a rounded block on
 * the page, a row one line with its value at the end (styles/phone-pages.css). Both shapes nest the
 * same elements down to `children`: a sign-in window opened from a row, or a field being filled,
 * survives a window made narrow or a tablet's screen being split.
 */

/**
 * Where a section's header goes on a phone: the frame of the screen (`SettingsLayout`) holds the
 * place, since the bar lies over the scroller the section is in. Null beside the navigation.
 */
export const SettingsBarContext = createContext<{ bar: HTMLElement | null; tabs: (node: HTMLElement | null) => void } | null>(null)

interface SettingsHeaderProps {
  /** Before the title, for a section about one thing with a mark of its own (a CLI). */
  icon?: ReactNode
  title: string
  /** One line: what the section is for. Anything longer belongs in `hint`. */
  description?: string
  /** A fact rather than a purpose: whose it is, which version. Stays in sight everywhere. */
  detail?: string
  /** The explanation, behind an info icon beside the title. */
  hint?: ReactNode
  /** Beside the title: status applies to the whole section, not a card. */
  badge?: ReactNode
  /** The section's main action, at the top right: a `HeaderAction`. */
  action?: ReactNode
}

export function SettingsHeader(props: SettingsHeaderProps) {
  const screen = useContext(SettingsBarContext)
  // Absent for the one render it takes the frame to give its place.
  if (screen) return screen.bar ? createPortal(<SectionBar {...props} tabs={screen.tabs} />, screen.bar) : null
  return <SectionHeading {...props} />
}

function SectionHeading({ icon, title, description, detail, hint, badge, action }: SettingsHeaderProps) {
  const t = useTranslate()
  const line = detail ?? description
  return (
    <header className="mb-4 flex flex-col gap-1">
      {/* Back to the list where it is not beside the section: a tablet held upright. */}
      <BackLink to="/settings" label={t('settings.title')} icon={ChevronLeft} className="lg:hidden">{t('settings.title')}</BackLink>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="flex min-w-0 items-center gap-x-2">
          {icon ? <span aria-hidden className="flex shrink-0 items-center">{icon}</span> : null}
          <h2 className="min-w-0 text-lg font-semibold tracking-tight break-words">{title}</h2>
          {hint ? <InfoHint label={title}>{hint}</InfoHint> : null}
          {badge}
        </div>
        {action ? <div className="flex shrink-0 items-center gap-2 sm:ml-auto">{action}</div> : null}
      </div>
      {line ? <p className="text-sm text-ink-faint">{line}</p> : null}
    </header>
  )
}

/** What the section is for joins its explanation behind the info button: a list starts with its rows. */
function SectionBar({ icon, title, description, detail, hint, badge, action, tabs }: SettingsHeaderProps & { tabs: (node: HTMLElement | null) => void }) {
  const back = usePhoneBack()
  const waiting = useWaitingElsewhere()
  return (
    <ScreenHeader
      title={title} mark={icon} back={back} waiting={waiting}
      detail={detail || badge ? <>{badge}{detail ? <span className="truncate">{detail}</span> : null}</> : undefined}
      actions={<>
        {hint || (description && !detail) ? (
          <BarInfo label={title}>
            {description && !detail ? <p>{description}</p> : null}
            {hint ? <div className={description && !detail ? 'mt-2' : undefined}>{hint}</div> : null}
          </BarInfo>
        ) : null}
        {action}
      </>}
    >
      <div ref={tabs} className="phone-bar-row" />
    </ScreenHeader>
  )
}

/** A section's main action: a labelled button beside the title, its icon alone in a phone's bar. */
export function HeaderAction({ icon, label, busy = false, disabled, variant, onClick, ...data }: {
  icon: ReactNode
  label: string
  busy?: boolean
  disabled?: boolean
  variant?: 'primary' | 'secondary' | 'ghost'
  onClick: () => void
} & Record<`data-${string}`, string | boolean | undefined>) {
  const phone = usePhoneLayout()
  if (phone) return <ScreenButton {...data} label={label} aria-busy={busy || undefined} disabled={busy || disabled} onClick={onClick}>{icon}</ScreenButton>
  return <Button {...data} size="sm" variant={variant} icon={icon} busy={busy} disabled={disabled} onClick={onClick}>{label}</Button>
}

/** A group's own action, beside its heading: a phone keeps the line for the heading, and the icon says it. */
export function GroupAction({ icon, label, to, busy = false, disabled, variant, onClick, ...data }: {
  icon: ReactNode
  label: string
  /** Its address: a link. */
  to?: string
  busy?: boolean
  disabled?: boolean
  variant?: 'primary' | 'secondary' | 'ghost'
  onClick?: () => void
} & Record<`data-${string}`, string | boolean | undefined>) {
  const phone = usePhoneLayout()
  if (to !== undefined) return phone
    ? <Tooltip label={label}><Link {...data} to={to} aria-label={label} className="inline-flex size-11 shrink-0 items-center justify-center rounded-md text-ink-faint">{icon}</Link></Tooltip>
    : <Link {...data} to={to} className={buttonClass({ variant, size: 'sm' })}>{icon}{label}</Link>
  if (phone) return <IconButton {...data} label={label} aria-busy={busy || undefined} disabled={busy || disabled} onClick={onClick}>{icon}</IconButton>
  return <Button {...data} size="sm" variant={variant} icon={icon} busy={busy} disabled={disabled} onClick={onClick}>{label}</Button>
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
  const phone = usePhoneLayout()
  if (phone) return (
    <section aria-label={title}>
      {title ? (
        <div className="list-heading">
          <h3 className="min-w-0 truncate">{title}</h3>
          {count ? <span className="font-normal tabular-nums">{count}</span> : null}
          {hint ? <InfoHint label={title}>{hint}</InfoHint> : null}
          {aside ? <div className="flex min-w-0 items-center gap-1">{aside}</div> : null}
          {action ? <div className="ml-auto flex shrink-0 items-center gap-1">{action}</div> : null}
        </div>
      ) : null}
      <Card list>{plain ? <div className="flex flex-col gap-4 p-3.5">{children}</div> : <ul>{children}</ul>}</Card>
    </section>
  )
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
      <Card list>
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
  const phone = usePhoneLayout()
  if (phone) return (
    <li className="list-row setting-row" data-icon={icon ? '' : undefined}>
      {icon ? <span aria-hidden className="list-row-icon">{icon}</span> : null}
      <span className="setting-row-text" data-fit={fit || undefined}>
        <span className="flex min-w-0 items-center">
          <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 wrap-anywhere">{title}</span>
          {hint ? <InfoHint label={hintLabel ?? (typeof title === 'string' ? title : '')}>{hint}</InfoHint> : null}
        </span>
        {/* As on large screens: with `fit` the title alone sets the width, or a sentence would leave the icon on a line of its own. */}
        {detail ? <span className={cx('type-13 truncate text-ink-faint', fit && 'w-0 min-w-full')}>{detail}</span> : null}
      </span>
      {status || children ? (
        <span className="setting-row-end">
          {status ? <span className="type-13 min-w-0 text-ink-faint tabular-nums">{status}</span> : null}
          {children ? <span className="contents">{children}</span> : null}
        </span>
      ) : null}
    </li>
  )
  return (
    <li className="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-2 px-5 py-2.5">
      {icon ? <span className="flex size-5 shrink-0 items-center justify-center text-ink-faint">{icon}</span> : null}
      <span className={cx('flex flex-1 flex-col', fit ? 'min-w-max' : 'min-w-[11rem]')}>
        <span className="flex min-w-0 items-center gap-0.5 text-sm font-medium">
          {/* A long title takes a second line, and what stands beside it moves under it, before anything is cut. */}
          <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 wrap-anywhere">{title}</span>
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
  const phone = usePhoneLayout()
  if (phone) return (
    <section aria-label={title}>
      {title ? (
        <div className="list-heading">
          <h3 className="min-w-0 truncate">{title}</h3>
          {hint ? <InfoHint label={title}>{hint}</InfoHint> : null}
        </div>
      ) : null}
      <Card list>
        <form onSubmit={submit} className="flex flex-col gap-4 p-3.5">
          <div className="contents">{children}</div>
          <div className="flex flex-wrap items-center gap-2">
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
  return (
    <section className="flex flex-col gap-2" aria-label={title}>
      {title ? (
        <div className="flex min-h-7 items-center gap-1 px-1">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-faint">{title}</h3>
          {hint ? <InfoHint label={title} size={13}>{hint}</InfoHint> : null}
        </div>
      ) : null}
      <Card list>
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
  dirty,
  sticky,
  initialFocus,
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
  /** Whether closing would lose something: the window finds out by itself unless told. */
  dirty?: boolean
  /** Only its own buttons close it: for what is shown once. */
  sticky?: boolean
  /** `field` for a window that is one field to fill: touch screens then open it with the keyboard. */
  initialFocus?: 'rest' | 'field'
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
    <Sheet.Root open={open} onOpenChange={onOpenChange}>
      <Sheet.Content width={wide ? '42rem' : undefined} busy={busy} dirty={dirty} sticky={sticky} initialFocus={initialFocus}>
        {/* No form without a submit: a body with its own form (a sign-in) must not nest in one. */}
        <Body onSubmit={onSubmit ? submit : undefined}>
          <Sheet.Header title={title} hint={hint} busy={busy} />
          <Sheet.Body className="flex flex-col gap-4">{children}</Sheet.Body>
          {footer !== undefined ? footer : (
            <Sheet.Footer>
              <Sheet.Close asChild><Button type="button" size="sm" variant="ghost" disabled={busy}>{t('common.cancel')}</Button></Sheet.Close>
              {submitLabel ? <Button type="submit" size="sm" busy={busy} disabled={submitDisabled}>{submitLabel}</Button> : null}
            </Sheet.Footer>
          )}
        </Body>
      </Sheet.Content>
    </Sheet.Root>
  )
}

function Body({ onSubmit, children }: { onSubmit?: (event: FormEvent) => void; children: ReactNode }) {
  return onSubmit
    ? <form onSubmit={onSubmit} className="flex min-h-0 flex-auto flex-col">{children}</form>
    : <div className="flex min-h-0 flex-auto flex-col">{children}</div>
}
