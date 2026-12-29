import * as RadixSelect from '@radix-ui/react-select'
import { Check, ChevronDown } from 'lucide-react'
import { useContext, useState, type ReactNode } from 'react'
import { useTranslate } from '../../lib/i18n'
import { ClosesOnBack } from '../../lib/overlay-history'
import { screenPadding } from '../../lib/screen-padding'
import { usePhoneLayout } from '../../lib/viewport'
import { CutText } from './CutText'
import { cx } from './cx'
import { FieldContext } from './field-place'
import { InfoHint } from './InfoHint'

export interface SelectOption<T extends string> {
  value: T
  label: string
  /** Displayed in choices and the trigger after selection. */
  icon?: ReactNode
  hint?: string
  disabled?: boolean
  /** Short figure on the right of the choice (a model's context window), with its spoken form. */
  meta?: { text: string; label: string }
}

interface SelectProps<T extends string> {
  /** Null shows the placeholder: nothing chosen yet. */
  value: T | null
  onChange: (value: T) => void
  options: SelectOption<T>[]
  label?: string
  /** What it is for, behind an info icon beside its label, on larger screens. */
  explain?: string
  placeholder?: string
  disabled?: boolean
  className?: string
}

/**
 * App select rather than native: icons and help lines need capabilities absent from option tags.
 * Radix supplies keyboard navigation, listbox semantics, and touch behavior.
 */
export function Select<T extends string>({
  value,
  onChange,
  options,
  label,
  explain,
  placeholder,
  disabled,
  className,
}: SelectProps<T>) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const [open, setOpen] = useState(false)
  const row = useContext(FieldContext)
  const selected = options.find((option) => option.value === value)

  return (
    <div className={cx('desk-control flex min-w-0 flex-col gap-1.5', className)}>
      {label && explain && !phone ? <span className="desk-label mb-0">{label}<InfoHint label={label}>{explain}</InfoHint></span>
        : label ? <span className="text-sm font-medium text-ink-soft roomy:text-ink">{label}</span> : null}

      {open ? <ClosesOnBack onClose={() => setOpen(false)} /> : null}
      <RadixSelect.Root
        open={open}
        onOpenChange={setOpen}
        // Radix shows the placeholder for an empty value.
        value={value ?? ''}
        // Radix forbids empty option values, so empty emissions cannot be user choices; they come
        // from its hidden native form-integration select. Ignore them or they overwrite settings
        // with server-rejected values.
        onValueChange={(v) => {
          if (v !== '') onChange(v as T)
        }}
        disabled={disabled}
      >
        <RadixSelect.Trigger
          id={label ? undefined : row?.id}
          aria-label={row && !label ? undefined : label ?? placeholder}
          aria-labelledby={row && !label ? row.labelledBy : undefined}
          aria-describedby={row?.describedBy}
          className={cx(
            'group flex min-w-0 items-center',
            'transition-colors data-[state=open]:border-accent data-[state=open]:shadow-(--sg-field-ring)',
            'disabled:pointer-events-none disabled:opacity-45',
            'tap-target w-full gap-2 rounded-md border border-(--sg-field-line) bg-(--sg-field) px-3 text-sm',
            'text-ink hover:border-(--sg-field-line-over)',
          )}
        >
          {selected?.icon ? <span className="shrink-0 text-ink-faint roomy:flex">{selected.icon}</span> : null}
          <CutText text={selected?.label ?? placeholder ?? ''} className="min-w-0">
            <RadixSelect.Value
              placeholder={
                <span className="text-ink-faint">{placeholder ?? t('common.select.placeholder')}</span>
              }
            />
          </CutText>
          <RadixSelect.Icon
            className={cx(
              'ml-auto shrink-0 text-ink-faint transition-transform',
              'phone:group-data-[state=open]:rotate-180',
            )}
          >
            <ChevronDown size={16} />
          </RadixSelect.Icon>
        </RadixSelect.Trigger>

        <RadixSelect.Portal>
          <RadixSelect.Content
            position="popper"
            sideOffset={6}
            collisionPadding={screenPadding()}
            className={cx(
              // Long hints wrap rather than run off the edge of a phone, or across the page elsewhere.
              'sg-menu z-50 max-h-72 max-w-[calc(100vw-1rem)] roomy:max-w-104 min-w-[var(--radix-select-trigger-width)] overflow-hidden',
              'pointer-coarse:max-h-[min(24rem,var(--radix-select-content-available-height))]',
              'surface rounded-lg border border-line shadow-pop',
            )}
          >
            <RadixSelect.Viewport className="p-1">
              {options.map((option) => (
                <RadixSelect.Item
                  key={option.value}
                  value={option.value}
                  disabled={option.disabled}
                  data-press="none"
                  className={cx(
                    'sg-menu-row sg-menu-choice relative flex cursor-pointer items-center gap-2.5 rounded-md py-2 pr-8 pl-2.5 pointer-coarse:min-h-11 pointer-coarse:active:bg-accent-wash',
                    'text-sm text-ink-soft outline-none select-none',
                    'data-[highlighted]:bg-accent-wash data-[highlighted]:text-ink',
                    'data-[state=checked]:text-ink',
                    'data-[disabled]:pointer-events-none data-[disabled]:opacity-40 roomy:data-[disabled]:opacity-45',
                  )}
                >
                  {option.icon ? <span className="sg-menu-icon shrink-0">{option.icon}</span> : null}
                  <span className="min-w-0 flex-1">
                    <RadixSelect.ItemText>{option.label}</RadixSelect.ItemText>
                    {option.hint ? (
                      <span className="block text-xs text-ink-faint">{option.hint}</span>
                    ) : null}
                  </span>
                  {option.meta ? (
                    <span className="shrink-0 text-xs text-ink-faint tabular-nums" title={option.meta.label}>
                      <span aria-hidden>{option.meta.text}</span><span className="sr-only">{option.meta.label}</span>
                    </span>
                  ) : null}
                  <RadixSelect.ItemIndicator className="absolute right-2.5 text-accent">
                    <Check size={15} className="roomy:size-4" />
                  </RadixSelect.ItemIndicator>
                </RadixSelect.Item>
              ))}
            </RadixSelect.Viewport>
          </RadixSelect.Content>
        </RadixSelect.Portal>
      </RadixSelect.Root>
    </div>
  )
}
