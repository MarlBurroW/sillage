import { EffortSlider } from './EffortSlider'
import { TooltipButton } from '../ui/Tooltip'
import * as Popover from '@radix-ui/react-popover'
import { ChevronDown, SlidersHorizontal } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import { useTranslate } from '../../lib/i18n'
import { useOverlayHistory } from '../../lib/overlay-history'
import { keyboardIsOpen, useMediaQuery, usePhoneLayout } from '../../lib/viewport'
import { cx } from '../ui'
import * as Sheet from '../ui/Sheet'
import { toolButtonClass } from './composer-buttons'
import { RefreshButton, SettingOptions, SettingsHeading, SettingsPanel } from './SettingsPanel'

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
  concentration?: boolean
  groups: SettingGroup[]
  summary: SummarySegment[]
  /**
   * Categories beside model/effort in order; ignore unknown keys and model/effort already included
   * in the chip.
   */
  pinned: string[]
  onPinnedChange?: (next: string[]) => void
  /** Narrow phone composer: one chip opens the full panel without pins or a separate settings button. */
  narrow: boolean
  mcp?: ReactNode
  feedback?: ReactNode
  /** Full panel footer: saves the shown settings as the CLI's defaults. */
  defaults?: ReactNode
  disabled?: boolean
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
function useStatus({ groups, summary, pinned, narrow, concentration }: Pick<ComposerSettingsProps, 'groups' | 'summary' | 'pinned' | 'narrow' | 'concentration'>) {
  const t = useTranslate()
  const visible = new Set(concentration ? [] : [...MODEL_EFFORT_KEYS, ...ownChips(groups, pinned, narrow).map((group) => group.key)])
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
function FullPanel({ groups, pinned, onPinnedChange, narrow, mcp, feedback, defaults, disabled, close }: ComposerSettingsProps & { close: (resumeTyping?: boolean) => void }) {
  return (
    <SettingsPanel groups={groups} pinned={pinned} onPinnedChange={narrow ? undefined : onPinnedChange} disabled={disabled}
      extra={mcp} feedback={feedback} defaults={defaults} onDone={() => close(true)} onClose={() => close()} />
  )
}

/**
 * Model/effort chip and desktop pins beside it. These settings are usually chosen together and
 * effort depends on model; combining saves room for additional settings.
 */
export function ComposerQuickSettings(props: ComposerSettingsProps) {
  const { groups, pinned, narrow, disabled = false, inputRef } = props
  const t = useTranslate()
  const model = groups.find((group) => group.key === 'model')
  const effort = groups.find((group) => group.key === 'effort')
  const { statusLabels, caution } = useStatus(props)
  const phone = usePhoneLayout()
  const chips = ownChips(groups, pinned, narrow).map((group) => group.active !== undefined
    ? <ToggleIcon key={group.key} group={group} disabled={disabled} />
    : <ExtraChip key={group.key} group={group} narrow={narrow} disabled={disabled} inputRef={inputRef} />)
  // An added agent may offer no model: on a phone, the full panel then opens from its own button.
  if (!model) return <>{narrow ? <ComposerSettingsButton {...props} /> : null}{chips}</>

  const modelValue = valueLabel(model, t)
  const effortValue = effort ? valueLabel(effort, t) : null
  const label = t('composer.settings.quick', {
    setting: effort ? t('composer.settings.modelEffort') : model.label,
    value: [modelValue, effortValue].filter(Boolean).join(' · '),
  })

  const chip = (
    <TooltipButton type="button" disabled={disabled}
      aria-label={narrow && statusLabels.length > 0 ? [label, ...statusLabels].join(' · ') : label}
      title={narrow ? [label, ...statusLabels].join(' · ') : label}
      className={phone ? 'composer-chip' : cx(chipClass(narrow), 'min-w-0 font-medium text-ink', narrow ? 'flex-initial' : 'shrink-0 max-w-80')}
    >
      {narrow ? null : <span className="shrink-0 text-accent">{model.icon}</span>}
      <span className="min-w-0 truncate text-left">
        {chipValue(model, t)}{effort ? <span className="font-normal text-ink-soft"> · {chipValue(effort, t)}</span> : null}
      </span>
      {/* Phones lack separate settings buttons, so the chip carries their signal. */}
      {narrow && statusLabels.length > 0 ? <span aria-hidden className={cx('size-1.5 shrink-0 rounded-full', caution ? 'bg-caution' : 'bg-accent')} /> : null}
      <ChevronDown size={12} className="shrink-0 text-ink-faint" />
    </TooltipButton>
  )

  return (
    <>
      {narrow ? (
        <SettingsSurface label={t('composer.settings.title')} inputRef={inputRef} disabled={disabled} trigger={chip}>
          {(close) => <FullPanel {...props} close={close} />}
        </SettingsSurface>
      ) : (
        <SettingsSurface label={t('composer.settings.modelEffort')} inputRef={inputRef} disabled={disabled} quick trigger={chip}>
          {(close) => (
            <>
              <SettingsHeading title={effort ? t('composer.settings.modelEffort') : model.label} onClose={() => close()}
                action={model.refresh ? <RefreshButton group={model} refresh={model.refresh} /> : null} />
              {/* Scroll models alone with effort fixed below; long catalogs otherwise push effort out of view. */}
              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3">
                {model.notice ? <p className="mb-2 text-xs sg-notice sg-notice-caution sg-notice-message">{model.notice}</p> : null}
                {/* Model selection keeps menus open because effort levels just changed and are usually next. */}
                <SettingOptions group={model} disabled={disabled} dense onPick={model.onChange} />
              </div>
              {effort ? (
                <section aria-label={effort.label} className="shrink-0 border-t border-line p-3 pb-[max(0.75rem,var(--sg-safe-bottom))]">
                  <EffortSlider group={effort} model={model} disabled={disabled} />
                </section>
              ) : <div aria-hidden className="shrink-0 pb-[var(--sg-safe-bottom)]" />}
            </>
          )}
        </SettingsSurface>
      )}
      {chips}
    </>
  )
}

/** What a composer that shows no setting still says: the categories nobody should have to look for. */
export function FixedSettings({ groups, narrow, disabled = false, inputRef }: Pick<ComposerSettingsProps, 'groups' | 'narrow' | 'disabled' | 'inputRef'>) {
  return groups.filter((group) => group.fixed).map((group) => <ExtraChip key={group.key} group={group} narrow={narrow} disabled={disabled} inputRef={inputRef} />)
}

/** Full-panel button: on desktop, in focus mode, and on phones when there is no model chip to open it. */
export function ComposerSettingsButton(props: ComposerSettingsProps) {
  const { disabled = false, inputRef } = props
  const t = useTranslate()
  const { statusLabels, summaryLabel, caution } = useStatus(props)
  const stated = props.concentration && props.groups.find((group) => group.fixed || ((group.key === 'mode' || group.key === 'permission') && group.value === 'plan'))
  if (props.groups.length === 0 && !props.mcp) return null
  return (
    <SettingsSurface
      label={t('composer.settings.title')}
      inputRef={inputRef}
      disabled={disabled}
      trigger={
        <TooltipButton type="button" disabled={disabled}
          aria-label={t('composer.settings.label', { summary: summaryLabel })}
          title={[t('composer.settings.all'), ...statusLabels].join(' · ')}
          className={cx(toolButtonClass(false), 'relative text-ink-soft data-[state=open]:bg-accent-wash', stated && 'min-w-max gap-1 px-2')}
        >
          <SlidersHorizontal size={16} />
          {stated ? <span className="ml-1 text-xs">{chipValue(stated, t)}</span> : null}
          {statusLabels.length > 0 ? <span aria-hidden className={cx('absolute right-1 top-1 size-1.5 rounded-full', caution ? 'bg-caution' : 'bg-accent')} /> : null}
        </TooltipButton>
      }
    >
      {(close) => <FullPanel {...props} close={close} />}
    </SettingsSurface>
  )
}

export function valueLabel(group: SettingGroup, t: ReturnType<typeof useTranslate>): string {
  return group.options.find((option) => option.value === group.value)?.label || group.value || t('composer.select.default')
}

/** The value as a chip shows it, short enough for its place. */
export function chipValue(group: SettingGroup, t: ReturnType<typeof useTranslate>): string {
  return group.options.find((option) => option.value === group.value)?.short ?? valueLabel(group, t)
}

function chipClass(narrow: boolean): string {
  return cx(
    'flex items-center gap-1.5 rounded-md px-2 text-xs',
    'hover:bg-surface-high focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent',
    'data-[state=open]:bg-surface-high disabled:pointer-events-none disabled:opacity-45',
    narrow ? 'relative h-9 text-[0.8125rem] before:absolute before:inset-x-0 before:-inset-y-1 before:content-[""]' : 'min-h-11 md:min-h-8 pointer-coarse:min-h-11',
  )
}

/** Pinned multi-value category showing its value and menu. */
function ExtraChip({ group, narrow, disabled, inputRef }: { group: SettingGroup; narrow: boolean; disabled: boolean; inputRef: RefObject<HTMLTextAreaElement | null> }) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const current = group.options.find((option) => option.value === group.value)
  const value = valueLabel(group, t)
  const label = t('composer.settings.quick', { setting: group.label, value })
  const caution = current?.tone === 'caution'
  return (
    <SettingsSurface label={group.label} inputRef={inputRef} disabled={disabled} quick
      trigger={
        <TooltipButton type="button" disabled={disabled} aria-label={label} title={[label, group.notice].filter(Boolean).join(' · ')}
          className={cx(phone ? 'composer-chip' : cx(chipClass(narrow), 'shrink-0', narrow ? 'max-w-40' : 'max-w-60'), caution ? 'text-caution' : 'text-ink-soft')}
        >
          <span className={cx('shrink-0', caution ? 'text-caution' : 'text-accent')}>{group.icon}</span>
          <span className="min-w-0 truncate text-left">{chipValue(group, t)}</span>
          <ChevronDown size={12} className="shrink-0 text-ink-faint" />
        </TooltipButton>
      }
    >
      {(close) => (
        <>
          <SettingsHeading title={group.label} onClose={() => close()} />
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3 pb-[max(0.75rem,var(--sg-safe-bottom))]">
            {group.notice ? <p className="mb-2 text-xs sg-notice sg-notice-caution sg-notice-message">{group.notice}</p> : null}
            <SettingOptions group={group} disabled={disabled} onPick={(value) => { group.onChange(value); close(true) }} />
          </div>
        </>
      )}
    </SettingsSurface>
  )
}

/**
 * Pinned two-state category as an icon colored when enabled. Click toggles; tooltip supplies name
 * and state.
 */
function ToggleIcon({ group, disabled }: { group: SettingGroup; disabled: boolean }) {
  const t = useTranslate()
  const checked = group.value === group.active
  const other = group.options.find((option) => option.value !== group.value && !option.disabled)
  const current = group.options.find((option) => option.value === group.value)
  const label = t('composer.settings.quick', { setting: group.label, value: valueLabel(group, t) })
  const caution = checked && current?.tone === 'caution'
  return (
    <TooltipButton type="button" role="switch" aria-checked={checked} disabled={disabled || !other}
      aria-label={label} title={[label, group.notice].filter(Boolean).join(' · ')}
      onClick={() => { if (other) group.onChange(other.value) }}
      className={cx(toolButtonClass(false), checked && (caution ? 'bg-caution/14 text-caution hover:bg-caution/20 hover:text-caution' : 'bg-accent-wash text-accent hover:bg-accent-wash hover:text-accent'))}
    >
      {group.icon}
    </TooltipButton>
  )
}

/** Same contents anchored on desktop or shown in a touch sheet. */
export function SettingsSurface({ label, trigger, children, inputRef, disabled, quick = false, spacious = false, side = 'top', initialFocus }: {
  label: string
  trigger: ReactNode
  /** `then` runs once the surface is gone, within the same press: the only time a phone raises its keyboard. */
  children: (close: (resumeTyping?: boolean, then?: () => void) => void) => ReactNode
  inputRef: RefObject<HTMLTextAreaElement | null>
  disabled: boolean
  quick?: boolean
  spacious?: boolean
  /** Desktop popover side: above the composer by default, below a field higher up a page. */
  side?: 'top' | 'bottom'
  /**
   * Element to focus on opening instead of the heading. Called with whether the surface is a touch
   * sheet, where focusing a field would raise the keyboard unasked.
   */
  initialFocus?: (content: HTMLElement, sheet: boolean) => HTMLElement | null
}) {
  const [open, setOpen] = useState(false)
  // A tablet has room for the anchored panel: only a phone gets the sheet.
  const sheet = usePhoneLayout()
  const touch = useMediaQuery('(pointer: coarse)') || sheet
  const content = useRef<HTMLDivElement>(null)
  const wasTyping = useRef(false)
  const keyboardWasUp = useRef(false)
  const resumeTyping = useRef(false)
  /** Focus already went where it belongs: Radix must not take it to the trigger afterwards. */
  const settled = useRef(false)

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
  useOverlayHistory(open && !sheet && !spacious, () => setOpen(false), { mark: false })
  const triggerEvents = {
    onPointerDown: () => {
      wasTyping.current = document.activeElement === inputRef.current
      keyboardWasUp.current = keyboardIsOpen()
    },
    onKeyDown: () => { wasTyping.current = false },
  }
  const onOpenAutoFocus = (event: Event) => {
    event.preventDefault()
    // Do not focus phone search or it would open the keyboard.
    const target = quick
      ? content.current?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]:not(:disabled), [role="radio"][tabindex="0"]')
      : null
    const chosen = content.current && initialFocus ? initialFocus(content.current, touch) : null
    const focus = chosen ?? target ?? content.current?.querySelector<HTMLElement>('[data-settings-heading]')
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

  return sheet || spacious ? (
    <Sheet.Root open={open} onOpenChange={changeOpen}>
      <Sheet.Trigger asChild {...triggerEvents}>{trigger}</Sheet.Trigger>
      <Sheet.Content ref={content} aria-describedby={undefined} onOpenAutoFocus={onOpenAutoFocus} onCloseAutoFocus={onCloseAutoFocus}
        // Each choice applies at once: nothing is lost by closing.
        dirty={false} size={spacious ? 'tall' : 'auto'} width={spacious ? '53.75rem' : '28rem'} className={spacious ? 'h-[min(78dvh,680px)]' : undefined}
      >
        <Sheet.Title className="sr-only">{label}</Sheet.Title>
        {children(close)}
      </Sheet.Content>
    </Sheet.Root>
  ) : (
    <Popover.Root open={open} onOpenChange={changeOpen}>
      <Popover.Trigger asChild {...triggerEvents}>{trigger}</Popover.Trigger>
      <Popover.Portal>
        <Popover.Content ref={content} side={side} align={quick ? 'start' : 'end'} sideOffset={8} collisionPadding={12}
          aria-label={label} onOpenAutoFocus={onOpenAutoFocus} onCloseAutoFocus={onCloseAutoFocus}
          className={cx('sg-pop surface z-50 flex flex-col overflow-hidden rounded-xl border border-line shadow-pop outline-none', quick ? 'w-[min(23rem,var(--radix-popover-content-available-width))]' : 'w-[min(28rem,var(--radix-popover-content-available-width))]')}
          style={{ maxHeight: 'var(--radix-popover-content-available-height)' }}
        >
          {children(close)}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
