import { createContext, useContext, type FormEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import type { CountValue } from '../../lib/awaited-count'
import { useTranslate } from '../../lib/i18n'
import { usePhoneBack, useWaitingElsewhere } from '../../lib/phone-nav'
import { usePhoneLayout } from '../../lib/viewport'
import { BarInfo } from '../phone/PhoneScreen'
import { BarPiece, Bone, Button, FormFoot, GroupHead, IconButton, InfoHint, PageBar, RowBelow, RowCause, SaveSay, ScreenButton, ScreenHeader, buttonClass, cx, useSaveState, type BarKey, type BarPrimary } from '../ui'
import { InListContext } from '../ui/in-list'
import { PageTabsContext } from '../ui/page-tabs'
import * as Sheet from '../ui/Sheet'
import { Tooltip } from '../ui/Tooltip'

/**
 * The shared shape of every settings section, so that pages differ by what they hold, not by how
 * they lay it out:
 *
 * - `SettingsHeader`: the page's bar: title, what it is for behind an info icon, and the section's
 *   main action (`HeaderAction`: add, check…) at its end.
 * - `SettingsGroup`: a card of rows, with an optional small heading above it.
 * - `SettingsRow`: one setting or one entry: what it is, its state, one control on the right.
 * - `SettingsForm`: text settings saved together, Save in the foot of their card.
 * - `FormDialog`: forms open in a window, never inline under the button that opened them.
 *
 * Switches and selects apply at once; text goes through a dialog or an explicit save. On larger
 * screens the pieces are drawn as those of every page (`PageBar`, `ListCard`, `ListRow`, `FormFoot`);
 * on a phone they take the shape of its lists: the header is the screen's bar, a group a rounded block on
 * the page, a row one line with its value at the end (styles/phone-pages.css). Both shapes nest the
 * same elements down to `children`: a sign-in window opened from a row, or a field being filled,
 * survives a window made narrow or a tablet's screen being split. That is why a group and a row are
 * written out here rather than handed to `ListCard` and `ListRow`, which a phone does not draw.
 */

/**
 * Where a section's header goes: the frame of the page (`SettingsLayout`) holds the place of its bar,
 * over the scroller the section is in, and that of the tabs inside it. Null for a section that
 * stands inside another page.
 */
export const SettingsBarContext = createContext<{ bar: HTMLElement | null; tabs: (node: HTMLElement | null) => void } | null>(null)

/** What the frame knows of the section it shows, on larger screens: its icon, and the way back to the list. */
export const SettingsPlaceContext = createContext<{ mark?: ReactNode; context?: ReactNode } | null>(null)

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
  /** On larger screens only, as `PageBar` takes them: a phone has its own way to each, given with `action`. */
  count?: CountValue
  primary?: BarPrimary | null
  keys?: BarKey[]
  more?: ReactNode
  /** On larger screens, under the bar: what filters the page (a `PageStrip`), then what the whole page has to say (`PageNotice`). */
  strip?: ReactNode
  notice?: ReactNode
}

export function SettingsHeader(props: SettingsHeaderProps) {
  const screen = useContext(SettingsBarContext)
  const phone = usePhoneLayout()
  if (!screen) return <SectionTitle {...props} />
  const Bar = phone ? SectionBar : SectionPageBar
  // Absent for the one render it takes the frame to give its place.
  return screen.bar ? createPortal(<Bar {...props} tabs={screen.tabs} />, screen.bar) : null
}

/**
 * On larger screens, the bar of the page: `mark` and `action` as they are given. A section shown out of
 * a frame, inside another page, keeps its title over its first line.
 */
function SectionTitle({ icon, title, description, detail, hint, badge, action }: SettingsHeaderProps) {
  const line = detail ?? description
  return (
    <header className="mb-4 flex min-h-9 items-center gap-3">
      <div className="min-w-0 flex-1">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          {icon ? <span aria-hidden className="flex shrink-0">{icon}</span> : null}
          <span className="truncate">{title}</span>
          {hint ? <InfoHint label={title}>{hint}</InfoHint> : null}
          {badge}
        </h2>
        {line ? <p className="truncate text-xs text-ink-faint">{line}</p> : null}
      </div>
      {action}
    </header>
  )
}

/** The bar every page has: its purpose joins its explanation, a fact about it stands over the title. */
function SectionPageBar({ icon, title, description, detail, hint, badge, action, count, primary, keys, more, strip, notice, tabs }: SettingsHeaderProps & { tabs: (node: HTMLElement | null) => void }) {
  const t = useTranslate()
  const place = useContext(SettingsPlaceContext)
  return (
    <>
      <PageBar mark={icon ?? place?.mark} belongs={t('settings.title')} context={title === t('settings.title') ? undefined : <>{place?.context}{detail ? <BarPiece secondary wide>{detail}</BarPiece> : null}</>}
        title={title} badge={badge} tabsSlot={tabs} count={count} primary={primary} keys={keys} more={more}
        hint={hint || description ? <>{description ? <p>{description}</p> : null}{hint ? <div className={description ? 'mt-2' : undefined}>{hint}</div> : null}</> : undefined}>
        {action ? <span className="desk-bar-action">{action}</span> : null}
      </PageBar>
      {strip}
      {notice}
    </>
  )
}

/** On larger screens, while a section with tabs has yet to draw them: on a narrow page they are a line of their own, which would push all the rest. */
export function TabBones() {
  const node = useContext(PageTabsContext)?.node
  return node ? createPortal(<span aria-hidden="true" className="desk-tabs desk-bones flex items-center gap-6 px-3">{['w-14', 'w-18', 'w-12'].map((width) => <Bone key={width} className={`h-2.5 ${width}`} />)}</span>, node) : null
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
    : <Link {...data} to={to} data-ghost={variant === 'ghost' ? 'low' : undefined} className={buttonClass({ variant: groupVariant(variant), size: 'low' })}>{icon}{label}</Link>
  if (phone) return <IconButton {...data} label={label} aria-busy={busy || undefined} disabled={busy || disabled} onClick={onClick}>{icon}</IconButton>
  return <Button {...data} size="low" variant={groupVariant(variant)} icon={icon} busy={busy} disabled={disabled} onClick={onClick}>{label}</Button>
}

/** A page has one main action, in its bar: over a card, what is not quiet has a border at most. */
const groupVariant = (variant?: 'primary' | 'secondary' | 'ghost') => variant === 'ghost' ? 'ghost' : 'secondary'

/** The groups of a section, one under the other: 32 px apart on larger screens, 16 on a phone. */
export function SettingsStack({ children, ...data }: { children: ReactNode } & Record<`data-${string}`, string | boolean | undefined>) {
  const phone = usePhoneLayout()
  return <div {...data} className={phone ? 'flex flex-col gap-4' : 'desk-groups'}>{children}</div>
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
  const head = phone ? title ? (
    <div className="list-heading">
      <h3 className="min-w-0 truncate">{title}</h3>
      {count ? <span className="font-normal tabular-nums">{count}</span> : null}
      {hint ? <InfoHint label={title}>{hint}</InfoHint> : null}
      {aside ? <div className="flex min-w-0 items-center gap-1">{aside}</div> : null}
      {action ? <div className="ml-auto flex shrink-0 items-center gap-1">{action}</div> : null}
    </div>
  ) : null : <GroupHead title={title} count={count || undefined} hint={hint} aside={aside} action={action} />
  return (
    <section aria-label={title} className={phone ? undefined : 'desk-group'}>
      {head}
      <div className={phone ? 'list-group' : 'desk-card'}>
        {plain ? <div className={phone ? 'flex flex-col gap-4 p-3.5' : 'desk-card-plain'}>{children}</div> : <InListContext value={true}><ul className={phone ? undefined : 'desk-list'}>{children}</ul></InListContext>}
      </div>
    </section>
  )
}

/**
 * One line: icon, title with its explanation behind an info icon, an optional short detail
 * (state, not prose), a status read at a glance, and the controls. On a phone the controls wrap
 * under the title and stay on the right edge. A line that opens something is a `ListRow`.
 */
export function SettingsRow({
  icon,
  title,
  tag,
  hintLabel,
  hint,
  detail,
  status,
  fit = false,
  below,
  off,
  save,
  children,
}: {
  icon?: ReactNode
  title: ReactNode
  /** On larger screens, after the title and its info icon: a `Tag`. */
  tag?: ReactNode
  /** Accessible name of the info icon when `title` is not plain text. */
  hintLabel?: string
  hint?: ReactNode
  /** A few words under the title: an address, a plan, an identity. */
  detail?: ReactNode
  status?: ReactNode
  /** On a phone, for a title of a few known words: the controls stay on its line for as long as both really fit. */
  fit?: boolean
  /** Under the line, on the line of its words: why it is in that state (`RowCause`). */
  below?: ReactNode
  /** Switched off: its words fade, its controls stay as they are. */
  off?: boolean
  /** On larger screens, what its control runs as soon as it is touched: « Saved » is said beside it, a refusal under it. */
  save?: SelfSave
  children?: ReactNode
}) {
  const phone = usePhoneLayout()
  const refused = !phone && save?.isError ? <RowCause live tone="critical">{save.error?.message}</RowCause> : null
  const info = hint ? <InfoHint label={hintLabel ?? (typeof title === 'string' ? title : '')}>{hint}</InfoHint> : null
  const text = phone ? (
    <span className="setting-row-text" data-fit={fit || undefined}>
      <span className="flex min-w-0 items-center">
        <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 wrap-anywhere">{title}</span>
        {info}
      </span>
      {/* With `fit` the title alone sets the width, or a sentence would leave the icon on a line of its own. */}
      {detail ? <span className={cx('type-13 truncate text-ink-faint', fit && 'w-0 min-w-full')}>{detail}</span> : null}
    </span>
  ) : (
    <span className="desk-row-main">
      <span className="desk-row-title">{typeof title === 'string' ? <span className="truncate">{title}</span> : <span className="desk-row-words">{title}</span>}{info}{tag}</span>
      {detail ? <span className="desk-row-detail"><span className="truncate">{detail}</span></span> : null}
    </span>
  )
  // The row stays the same element whatever stands under it: a sign-in it holds outlives its cause.
  return (
    <>
      <li className={phone ? 'list-row setting-row' : 'desk-row'} data-icon={phone && icon ? '' : undefined} data-tall={!phone && detail ? '' : undefined} data-off={off ? '' : undefined}>
        {icon ? <span aria-hidden className={phone ? 'list-row-icon' : 'desk-row-icon'}>{icon}</span> : null}
        {text}
        {status || children ? (
          <span className={phone ? 'setting-row-end' : 'desk-row-ends'}>
            {!phone && save ? <SelfSaved save={save} /> : null}
            {status ? <span className={phone ? 'type-13 min-w-0 text-ink-faint tabular-nums' : 'desk-row-status truncate'}>{status}</span> : null}
            {children ? <span className="contents">{children}</span> : null}
          </span>
        ) : null}
      </li>
      {below || refused ? <RowBelow>{refused}{below}</RowBelow> : null}
    </>
  )
}

/** What `SettingsRow` reads of the mutation its control runs, a hook of that line alone: one shared by several would speak on all of them. */
export type SelfSave = { isPending: boolean; isError: boolean; error?: Error | null }

/** Says that a setting without « Save » was kept, for three seconds, in a place it has from the start. */
export function SelfSaved({ save }: { save: SelfSave }) {
  const { state } = useSaveState({ busy: save.isPending, failed: save.isError })
  return <SaveSay state={state} />
}

/**
 * Text settings, saved together: a group whose footer holds Save, plus Cancel once something
 * changed. Save stays disabled while nothing differs from what is stored. `onReset` puts the stored
 * values back: without it there is no Cancel.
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
  noValidate,
  rows = false,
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
  /** The fields say themselves what is wrong with them: the browser's own bubbles would say it twice. */
  noValidate?: boolean
  /** `FieldRow`s, each with its field at the right on larger screens, rather than fields one under the other. */
  rows?: boolean
  children: ReactNode
}) {
  const t = useTranslate()
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (dirty && !busy && !invalid) onSubmit()
  }
  const phone = usePhoneLayout()
  return (
    <section aria-label={title} className={phone ? undefined : 'desk-group'}>
      {phone ? title ? (
        <div className="list-heading">
          <h3 className="min-w-0 truncate">{title}</h3>
          {hint ? <InfoHint label={title}>{hint}</InfoHint> : null}
        </div>
      ) : null : <GroupHead title={title} hint={hint} />}
      <div className={phone ? 'list-group' : 'desk-card'}>
        <form onSubmit={submit} noValidate={noValidate} className={phone ? 'flex flex-col gap-4 p-3.5' : undefined}>
          {rows ? <InListContext value={true}><ul className={phone ? 'contents' : 'desk-list'}>{children}</ul></InListContext> : <div className={phone ? 'contents' : 'desk-card-plain'}>{children}</div>}
          {phone ? (
            <div className="flex flex-wrap items-center gap-2">
              {extra ? <div className="flex flex-wrap items-center gap-2">{extra}</div> : null}
              <div className="ml-auto flex items-center gap-2">
                {dirty && onReset ? <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={onReset}>{t('common.cancel')}</Button> : null}
                <Button type="submit" size="sm" busy={busy} disabled={!dirty || invalid}>{t('common.save')}</Button>
              </div>
            </div>
          ) : <FormFoot dirty={dirty} busy={busy} invalid={invalid} onReset={onReset} extra={extra} />}
        </form>
      </div>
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
  missing,
  onSubmit,
  footer,
  dirty,
  sticky,
  initialFocus,
  onBack,
  wide = false,
  width = wide ? '42rem' : undefined,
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
  /** What it still needs before it can be sent, said at the left of its foot on larger screens. */
  missing?: Sheet.Missing | null | false
  onSubmit?: () => void
  /** Replaces the default footer. */
  footer?: ReactNode
  /** Whether closing would lose something: the window finds out by itself unless told. */
  dirty?: boolean
  /** Only its own buttons close it: for what is shown once. */
  sticky?: boolean
  /** `field` for a window that is one field to fill: touch screens then open it with the keyboard. */
  initialFocus?: 'rest' | 'field'
  /** One step back inside the window, before its title. */
  onBack?: () => void
  /** Room for the 80 columns of a terminal, on large screens. */
  wide?: boolean
  /** One of the four sizes of a window; `form` unless told. */
  width?: Sheet.SheetContentProps['width']
  children: ReactNode
}) {
  const t = useTranslate()
  const held = submitDisabled || Boolean(missing)
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!busy && !held) onSubmit?.()
  }
  return (
    <Sheet.Root open={open} onOpenChange={onOpenChange}>
      <Sheet.Content width={width} busy={busy} dirty={dirty} sticky={sticky} initialFocus={initialFocus}>
        {/* No form without a submit: a body with its own form (a sign-in) must not nest in one. */}
        <Body onSubmit={onSubmit ? submit : undefined}>
          <Sheet.Header title={title} hint={hint} busy={busy} onBack={onBack} />
          <Sheet.Body className="flex flex-col gap-4">{children}</Sheet.Body>
          {footer !== undefined ? footer : (
            <Sheet.Footer missing={missing}>
              <Sheet.Close asChild><Button type="button" size="sm" variant="ghost" disabled={busy}>{t('common.cancel')}</Button></Sheet.Close>
              {submitLabel ? <Button type="submit" size="sm" busy={busy} disabled={held}>{submitLabel}</Button> : null}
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
