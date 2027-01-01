import { EffortSlider } from './EffortSlider'
import { TooltipButton } from '../ui/Tooltip'
import { ChevronDown, CornerDownRight, SlidersHorizontal } from 'lucide-react'
import { cloneElement, createContext, useContext, useEffect, useRef, useState, type MouseEvent, type ReactElement, type ReactNode, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import { useTranslate } from '../../lib/i18n'
import { rootScale } from '../../lib/root-scale'
import { keyboardIsOpen, useMediaQuery, usePhoneLayout } from '../../lib/viewport'
import { cx, KeyTip, Popover } from '../ui'
import * as Sheet from '../ui/Sheet'
import { toolButtonClass } from './composer-buttons'
import type { McpControlProps } from './McpControl'
import { RefreshButton, SettingNotice, SettingOptions, SettingsBody, SettingsHeading, SettingsPanel } from './SettingsPanel'

/**
 * Mark values removing a safeguard. Absent otherwise: an explicit neutral tone would merely name
 * absence of a signal.
 */
type SettingTone = 'caution'

export interface SettingOption {
  value: string
  label: string
  /** What a chip shows of it, where a longer label would be cut before its value. */
  short?: string
  hint?: string
  icon?: ReactNode
  disabled?: boolean
  tone?: SettingTone
  /** Section heading the option sits under in long lists (a model's provider). */
  group?: string
  /**
   * Repeats an option listed again in its own section (a recent model). Left out of search
   * results, where the section copy is enough.
   */
  shortcut?: boolean
  /** Short figure aligned on the right of long lists (a model's context window), with its spoken form. */
  meta?: { text: string; label: string }
}

/** Option retaining its original value union before widening. */
export type SettingChoice<V extends string> = Omit<SettingOption, 'value'> & { value: V }

/** Choices come from the CLI; layout belongs to the composer. */
export interface SettingGroup {
  key: string
  label: string
  icon?: ReactNode
  options: SettingOption[]
  value: string
  onChange: (value: string) => void
  /**
   * Difference between selected and applied values when the CLI requires restart. Absent almost all
   * the time.
   */
  notice?: string
  /** What applies in place of the chosen value, without having been chosen: a model after a refusal. */
  standIn?: SettingStandIn
  /**
   * Enabled value for two-state categories. When pinned, render a switch rather than a two-item
   * menu so state is visible and one click toggles.
   */
  active?: string
  /** Rereads the options from the CLI, for lists that depend on a login the user just changed. */
  refresh?: { run: () => void; busy: boolean }
  /**
   * Beside the model whatever is pinned, phones included: the mode of an added agent, whose words
   * Sillage cannot vouch for, so nobody should have to look for it.
   */
  fixed?: boolean
  /**
   * An account option that only matters under one of the values, switched under the list while that
   * value is chosen. Its detail says how far it reaches: the list itself is about one session.
   */
  companion?: SettingCompanion
}

export interface SettingStandIn {
  label: string
  /** Why, in a sentence. */
  said: string
  /** Ways out; none when it ends by itself. */
  actions: { key: string; label: string; run: () => void }[]
  busy: boolean
  error: string | null
}

export interface SettingCompanion {
  value: string
  label: string
  /** Accessible name, which says the scope the row shows beside the switch. */
  name: string
  detail: string
  hint: string
  checked: boolean
  disabled: boolean
  error: string | null
  onChange: (checked: boolean) => void
}

/**
 * Build a category without losing value types. Heterogeneous categories widen to string,
 * incompatible with narrower SettingGroup because onChange is contravariant. This is the sole
 * narrowing point back to protocol unions, validating membership first.
 */
export function setting<V extends string>(group: {
  key: string
  label: string
  icon?: ReactNode
  options: SettingChoice<V>[]
  value: V
  onChange: (value: V) => void
  notice?: string
  standIn?: SettingStandIn
  active?: V
  refresh?: { run: () => void; busy: boolean }
  fixed?: boolean
  companion?: SettingCompanion & { value: V }
}): SettingGroup {
  return {
    ...group,
    onChange: (value) => {
      if (group.options.some((option) => option.value === value && !option.disabled)) group.onChange(value as V)
    },
  }
}

export interface SummarySegment {
  key: string
  label: string
  tone?: SettingTone
}

/** Two categories combined into one chip always present beneath text. */
export const MODEL_EFFORT_KEYS: readonly string[] = ['model', 'effort']

interface ComposerSettingsProps {
  groups: SettingGroup[]
  summary: SummarySegment[]
  /**
   * Categories beside model/effort in order; ignore unknown keys and model/effort already included
   * in the chip.
   */
  pinned: string[]
  onPinnedChange?: (next: string[]) => void
  /** A phone's composer: one chip opens the full panel, without pins nor a separate settings button. */
  narrow: boolean
  /** No room for the pinned settings: what they said goes on the button of all the settings. */
  crowded?: boolean
  /** Concentration: the button of all the settings stands for the model and the rest, none of which shows. */
  alone?: boolean
  mcp?: ReactElement<McpControlProps> | null
  feedback?: ReactNode
  /** Full panel footer: saves the shown settings as the CLI's defaults. */
  defaults?: ReactNode
  disabled?: boolean
  /** Keep the picker open and focused while the host acknowledges an edit. */
  saving?: boolean
  inputRef: RefObject<HTMLTextAreaElement | null>
}

/** Currently available pinned categories, without those shown whatever is pinned. */
export function pinnedExtras(groups: SettingGroup[], pinned: string[]): SettingGroup[] {
  return pinned.flatMap((key) => MODEL_EFFORT_KEYS.includes(key) ? [] : groups.find((group) => group.key === key && !group.fixed) ?? [])
}

/** Categories with a chip of their own: phones have no pins, and an effort without a model has no chip to share. */
function ownChips(groups: SettingGroup[], pinned: string[], narrow: boolean): SettingGroup[] {
  const shared = groups.some((group) => group.key === 'model')
  return [
    ...groups.filter((group) => group.fixed || (group.key === 'effort' && !shared)),
    ...(narrow ? [] : pinnedExtras(groups, pinned)),
  ]
}

/** Signals for the all-settings button: Plan mode and removed safeguards not already visible in chips. */
function useStatus({ groups, summary, pinned, narrow, crowded = false, alone = false }: Pick<ComposerSettingsProps, 'groups' | 'summary' | 'pinned' | 'narrow' | 'crowded' | 'alone'>) {
  const t = useTranslate()
  const visible = new Set(alone ? [] : [...MODEL_EFFORT_KEYS, ...ownChips(groups, pinned, narrow || crowded).map((group) => group.key)])
  const warnings = summary.filter((segment) => segment.tone === 'caution' && !visible.has(segment.key))
  const plan = groups.find((group) => (group.key === 'mode' || group.key === 'permission') && group.value === 'plan' && !visible.has(group.key))
  const statusLabels = [
    ...(plan ? [plan.options.find((option) => option.value === plan.value)?.label ?? plan.value] : []),
    ...warnings.map((segment) => {
      const group = groups.find((group) => group.key === segment.key)
      return group ? t('composer.settings.quick', { setting: group.label, value: segment.label }) : segment.label
    }),
  ]
  const summaryLabel = [
    ...summary.filter((segment) => segment.tone !== 'caution' && segment.key !== plan?.key && !visible.has(segment.key)).map((segment) => segment.label),
    ...statusLabels,
  ].join(' · ')
  return { statusLabels, summaryLabel, caution: warnings.length > 0 }
}

/** Full panel behind its desktop button or phone chip. */
function FullPanel({ groups, pinned, onPinnedChange, narrow, mcp, feedback, defaults, disabled, saving, close }: ComposerSettingsProps & { close: (resumeTyping?: boolean) => void }) {
  return (
    <SettingsPanel groups={groups} pinned={pinned} onPinnedChange={narrow ? undefined : onPinnedChange} disabled={disabled || saving}
      extra={mcp} feedback={feedback} defaults={defaults} onDone={() => close(true)} onClose={() => close()} />
  )
}

/**
 * The model with its effort, usually chosen together and the second depending on the first. On a phone
 * one chip opens every setting; elsewhere the others have a button of their own, and those pinned
 * beside it a chip each (`PinnedSettings`).
 */
export function ComposerQuickSettings(props: ComposerSettingsProps) {
  const { groups, pinned, narrow, disabled = false, inputRef } = props
  const t = useTranslate()
  const model = groups.find((group) => group.key === 'model')
  const effort = groups.find((group) => group.key === 'effort')
  const { statusLabels, caution } = useStatus(props)
  const phone = usePhoneLayout()
  const chips = ownChips(groups, phone ? pinned : [], narrow).map((group) => <SettingChip key={group.key} group={group} disabled={disabled} inputRef={inputRef} />)
  // An added agent may offer no model: on a phone, the full panel then opens from its own button.
  if (!model) return <>{narrow ? <ComposerSettingsButton {...props} /> : null}{chips}</>

  const modelValue = valueLabel(model, t)
  const effortValue = effort ? valueLabel(effort, t) : null
  const name = effort ? t('composer.settings.modelEffort') : model.label
  const label = t('composer.settings.quick', { setting: name, value: [modelValue, effortValue].filter(Boolean).join(' · ') })

  if (!phone) return (
    <>
      <SettingsSurface label={name} inputRef={inputRef} disabled={disabled} quick trigger={
        <TooltipButton type="button" disabled={disabled} aria-label={label} title={<KeyTip label={name} detail={model.standIn?.said ?? model.notice} />} data-model-key="" data-stand-in={model.standIn ? '' : undefined} className="composer-model">
          <span className={cx('shrink-0 roomy:[&>svg]:size-4', model.standIn ? 'text-caution' : 'text-accent')}>{model.standIn ? <CornerDownRight size={16} /> : model.icon}</span>
          <span className="truncate">{chipValue(model, t)}</span>{' '}
          {effort ? <span className="composer-effort truncate">{chipValue(effort, t)}</span> : null}
          <ChevronDown size={12} className="shrink-0 text-ink-faint" />
        </TooltipButton>
      }>
        {(close) => (
          <>
            <SettingsHeading title={name} onClose={() => close()} action={model.refresh ? <RefreshButton group={model} refresh={model.refresh} /> : null} />
            <SettingNotice group={model} disabled={disabled || props.saving} />
            <SettingOptions group={model} disabled={disabled || props.saving} dense onPick={model.onChange} />
            {effort ? (
              <section aria-label={effort.label} className="set-effort">
                <EffortSlider group={effort} model={model} disabled={disabled || props.saving} />
              </section>
            ) : null}
          </>
        )}
      </SettingsSurface>
      {chips}
    </>
  )

  return (
    <>
      <SettingsSurface label={t('composer.settings.title')} inputRef={inputRef} disabled={disabled} trigger={
        <TooltipButton type="button" disabled={disabled}
          aria-label={statusLabels.length > 0 ? [label, ...statusLabels].join(' · ') : label}
          title={[label, model.standIn?.said, ...statusLabels].filter(Boolean).join(' · ')} data-stand-in={model.standIn ? '' : undefined} className="composer-chip">
          {model.standIn ? <CornerDownRight size={14} className="shrink-0 text-caution" /> : null}
          <span className="min-w-0 truncate text-left">
            {chipValue(model, t)}{effort ? <span className="font-normal text-ink-soft"> · {chipValue(effort, t)}</span> : null}
          </span>
          {/* Phones lack separate settings buttons, so the chip carries their signal. */}
          {statusLabels.length > 0 ? <span aria-hidden className={cx('size-1.5 shrink-0 rounded-full', caution ? 'bg-caution' : 'bg-accent')} /> : null}
          <ChevronDown size={12} className="shrink-0 text-ink-faint" />
        </TooltipButton>
      }>
        {(close) => <FullPanel {...props} close={close} />}
      </SettingsSurface>
      {chips}
    </>
  )
}

/** The settings the account pinned beside the model, each with its values behind it. */
export function PinnedSettings({ groups, pinned, disabled = false, inputRef }: Pick<ComposerSettingsProps, 'groups' | 'pinned' | 'disabled' | 'inputRef'>) {
  return pinnedExtras(groups, pinned).map((group) => <SettingChip key={group.key} group={group} disabled={disabled} inputRef={inputRef} />)
}

/** What a composer that shows no setting still says: the categories nobody should have to look for. */
export function FixedSettings({ groups, disabled = false, inputRef }: Pick<ComposerSettingsProps, 'groups' | 'disabled' | 'inputRef'>) {
  return groups.filter((group) => group.fixed).map((group) => <SettingChip key={group.key} group={group} disabled={disabled} inputRef={inputRef} />)
}

/** Every setting behind one button: on a computer, and on phones when there is no model chip to open it. */
export function ComposerSettingsButton(props: ComposerSettingsProps) {
  const { disabled = false, inputRef } = props
  const t = useTranslate()
  const phone = usePhoneLayout()
  const { statusLabels, summaryLabel, caution } = useStatus(props)
  // Nothing around the button says these in its place, and nobody should have to look for them.
  const stated = props.alone && props.groups.find((group) => group.fixed || ((group.key === 'mode' || group.key === 'permission') && group.value === 'plan'))
  if (props.groups.length === 0 && !props.mcp) return null
  return (
    <SettingsSurface
      label={t('composer.settings.title')}
      inputRef={inputRef}
      disabled={disabled}
      size="settings"
      trigger={
        <TooltipButton type="button" disabled={disabled} data-settings-key=""
          aria-label={t('composer.settings.label', { summary: summaryLabel })}
          title={phone ? [t('composer.settings.all'), ...statusLabels].join(' · ') : <KeyTip label={t('composer.settings.all')} detail={statusLabels.join(', ') || undefined} />}
          data-stated={stated ? '' : undefined}
          className={phone ? cx(toolButtonClass(false), 'relative text-ink-soft data-[state=open]:bg-accent-wash') : 'composer-key'}
        >
          <SlidersHorizontal size={16} />
          {stated ? <span>{chipValue(stated, t)}</span> : null}
          {statusLabels.some((label) => !stated || label !== valueLabel(stated, t)) ? <span aria-hidden className={cx(phone ? 'absolute right-1 top-1 size-1.5 rounded-full' : 'composer-dot', caution ? 'bg-caution' : 'bg-accent')} /> : null}
        </TooltipButton>
      }
    >
      {(close) => <FullPanel {...props} close={close} />}
    </SettingsSurface>
  )
}

export function valueLabel(group: SettingGroup, t: ReturnType<typeof useTranslate>): string {
  return group.standIn?.label || group.options.find((option) => option.value === group.value)?.label || group.value || t('composer.select.default')
}

/** The value as a chip shows it, short enough for its place. */
export function chipValue(group: SettingGroup, t: ReturnType<typeof useTranslate>): string {
  if (group.standIn) return group.standIn.label
  return group.options.find((option) => option.value === group.value)?.short ?? valueLabel(group, t)
}

/** One setting with its value and what else it could be. Two states: a press goes from one to the other. */
function SettingChip({ group, disabled, inputRef }: { group: SettingGroup; disabled: boolean; inputRef: RefObject<HTMLTextAreaElement | null> }) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const current = group.options.find((option) => option.value === group.value)
  const value = valueLabel(group, t)
  const label = t('composer.settings.quick', { setting: group.label, value })
  const caution = current?.tone === 'caution'
  const shared = {
    type: 'button' as const, 'aria-label': label,
    title: phone ? [label, group.notice].filter(Boolean).join(' · ') : <KeyTip label={group.label} detail={[value, group.notice].filter(Boolean).join(', ')} />,
  }
  if (group.active !== undefined) {
    const checked = group.value === group.active
    const other = group.options.find((option) => option.value !== group.value && !option.disabled)
    return (
      <TooltipButton {...shared} role="switch" aria-checked={checked} disabled={disabled || !other} onClick={() => { if (other) group.onChange(other.value) }}
        data-tone={checked && caution ? 'caution' : undefined}
        className={phone ? cx(toolButtonClass(false), checked && (caution ? 'bg-caution/14 text-caution hover:bg-caution/20 hover:text-caution' : 'bg-accent-wash text-accent hover:bg-accent-wash hover:text-accent')) : 'composer-pin'}
      >
        {group.icon}
        {phone ? null : <span className="truncate">{chipValue(group, t)}</span>}
      </TooltipButton>
    )
  }
  return (
    <SettingsSurface label={group.label} inputRef={inputRef} disabled={disabled} quick
      trigger={
        <TooltipButton {...shared} disabled={disabled} data-tone={caution ? 'caution' : undefined} className={phone ? cx('composer-chip', caution ? 'text-caution' : 'text-ink-soft') : 'composer-pin'}>
          {phone ? <span className={cx('shrink-0', caution ? 'text-caution' : 'text-accent')}>{group.icon}</span> : group.icon}
          <span className="min-w-0 truncate text-left">{chipValue(group, t)}</span>
          {phone ? <ChevronDown size={12} className="shrink-0 text-ink-faint" /> : null}
        </TooltipButton>
      }
    >
      {(close) => (
        <>
          <SettingsHeading title={group.label} onClose={() => close()} />
          <SettingsBody last>
            <SettingNotice group={group} disabled={disabled} />
            <SettingOptions group={group} disabled={disabled} onPick={(value) => { group.onChange(value); if (phone) close(true) }} />
          </SettingsBody>
        </>
      )}
    </SettingsSurface>
  )
}

/** How a level inside a panel takes the Escape key before the panel does: back to the list it came from. */
const SurfaceEscape = createContext<{ current: (() => void) | null }>({ current: null })

export function useSurfaceEscape(back: (() => void) | null): void {
  const escape = useContext(SurfaceEscape)
  useEffect(() => {
    escape.current = back
    return () => { escape.current = null }
  }, [escape, back])
}

/** How wide it stands beside its key: a list to choose in, settings with their values, a form. */
const SURFACES = {
  list: { width: 'w-85', rem: 21.25 },
  settings: { width: 'w-93', rem: 23.25 },
  form: { width: 'w-[28rem]', rem: 28 },
}

/**
 * Over the composer a surface starts where its key does, and stands over the field. With no room at the
 * right it ends where its key ends rather than be pushed back from the edge of the window, on no line.
 */
function sideOf(key: HTMLElement, size: keyof typeof SURFACES): 'start' | 'end' {
  return key.getBoundingClientRect().left + SURFACES[size].rem * 16 * rootScale() > window.innerWidth - 12 ? 'end' : 'start'
}

/** Same contents anchored on desktop or shown in a touch sheet. */
export function SettingsSurface({ label, trigger, children, inputRef, disabled, quick = false, size = quick ? 'list' : 'form', side = 'top', initialFocus }: {
  label: string
  trigger: ReactElement
  /** `then` runs once the surface is gone, within the same press: the only time a phone raises its keyboard. */
  children: (close: (resumeTyping?: boolean, then?: () => void) => void) => ReactNode
  inputRef: RefObject<HTMLTextAreaElement | null>
  disabled: boolean
  /** Opens on the current choice, or on the search over it. */
  quick?: boolean
  size?: keyof typeof SURFACES
  /** Desktop popover side: above the composer by default, below a field higher up a page. */
  side?: 'top' | 'bottom'
  /**
   * Element to focus on opening instead of the heading. Called with whether the surface is a touch
   * sheet, where focusing a field would raise the keyboard unasked.
   */
  initialFocus?: (content: HTMLElement, sheet: boolean) => HTMLElement | null
}) {
  const [open, setOpen] = useState(false)
  // A form under a button high in a page keeps to the right edge, where such a button stands.
  const [align, setAlign] = useState<'start' | 'end'>(quick || side === 'top' ? 'start' : 'end')
  // A tablet has room for the anchored panel: only a phone gets the sheet.
  const sheet = usePhoneLayout()
  const touch = useMediaQuery('(pointer: coarse)') || sheet
  const wasTyping = useRef(false)
  const keyboardWasUp = useRef(false)
  const resumeTyping = useRef(false)
  /** Focus already went where it belongs: Radix must not take it to the trigger afterwards. */
  const settled = useRef(false)
  const escape = useRef<(() => void) | null>(null)

  useEffect(() => { if (disabled) setOpen(false) }, [disabled])

  const close = (resume = false, then?: () => void) => {
    resumeTyping.current = resume && wasTyping.current
    // The sheet took the keyboard away from whoever was writing: closing it, any way but
    // Back, gives it back. Now rather than from Radix's own callback, which comes after the press.
    const typeOn = keyboardWasUp.current && wasTyping.current && !then && window.event?.type !== 'popstate'
    settled.current = typeOn || then !== undefined
    if (!settled.current) return setOpen(false)
    // The sheet holds focus for as long as it is there.
    flushSync(() => setOpen(false))
    if (then) then()
    else inputRef.current?.focus({ preventScroll: true })
  }
  const changeOpen = (next: boolean) => {
    if (!next) return close()
    settled.current = false
    resumeTyping.current = false
    setOpen(true)
  }
  const triggerEvents = {
    onPointerDown: () => {
      wasTyping.current = document.activeElement === inputRef.current
      keyboardWasUp.current = keyboardIsOpen()
    },
    onKeyDown: () => { wasTyping.current = false },
    onClickCapture: (event: MouseEvent<HTMLElement>) => { if (quick || side === 'top') setAlign(sideOf(event.currentTarget, size)) },
  }
  const onOpenAutoFocus = (event: Event) => {
    event.preventDefault()
    const box = event.currentTarget as HTMLElement
    const target = quick
      ? box.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]:not(:disabled), [role="radio"][tabindex="0"]')
      : null
    // Do not focus phone search or it would open the keyboard.
    const search = quick && !touch ? box.querySelector<HTMLElement>('input[type="search"]') : null
    const chosen = initialFocus ? initialFocus(box, touch) : null
    const line = touch ? null : box.querySelector<HTMLElement>('.set-opt:not(:disabled)')
    const focus = chosen ?? search ?? target ?? line ?? box.querySelector<HTMLElement>('[data-settings-heading]')
    focus?.focus({ preventScroll: true })
    // Reveal the current choice in long lists, scrolling only that list rather than the page.
    if (target) target.scrollIntoView({ block: 'nearest' })
  }
  const onCloseAutoFocus = (event: Event) => {
    if (settled.current) return event.preventDefault()
    // Radix returns focus to the trigger on phones and keyboard interaction.
    if (!sheet && resumeTyping.current && inputRef.current) {
      event.preventDefault()
      inputRef.current.focus({ preventScroll: true })
    }
  }

  return sheet ? (
    <Sheet.Root open={open} onOpenChange={changeOpen}>
      <Sheet.Trigger asChild {...triggerEvents}>{trigger}</Sheet.Trigger>
      <Sheet.Content aria-describedby={undefined} onOpenAutoFocus={onOpenAutoFocus} onCloseAutoFocus={onCloseAutoFocus}
        // Each choice applies at once: nothing is lost by closing.
        dirty={false} size="auto" width="28rem"
      >
        <Sheet.Title className="sr-only">{label}</Sheet.Title>
        {children(close)}
      </Sheet.Content>
    </Sheet.Root>
  ) : (
    <Popover open={open} onOpenChange={changeOpen} label={label} side={side} align={align} trigger={cloneElement(trigger, triggerEvents)}
      onOpenAutoFocus={onOpenAutoFocus} onCloseAutoFocus={onCloseAutoFocus}
      onEscapeKeyDown={(event) => {
        if (!escape.current) return
        event.preventDefault()
        escape.current()
      }}
      className={cx('set-pop max-w-(--radix-popover-content-available-width)', SURFACES[size].width)}
    >
      <SurfaceEscape value={escape}>{children(close)}</SurfaceEscape>
    </Popover>
  )
}
