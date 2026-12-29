import { useId, type FormEvent, type ReactNode } from 'react'
import { skillNameSchema } from '@sillage/protocol'
import { useTranslate } from '../../lib/i18n'
import { usePhoneLayout } from '../../lib/viewport'
import { FormDialog } from '../settings/SettingsKit'
import { Button, Field, FieldError, FieldLabel, Input, TextArea } from '../ui'
import * as Sheet from '../ui/Sheet'

/**
 * Shell for small library forms: create, duplicate, move, and import rename. Match card creation
 * with touch sheets and centered desktop dialogs, where `missing` says what the action waits for.
 */
export function SkillDialog({
  open,
  onClose,
  title,
  submitLabel,
  busy,
  canSubmit = true,
  missing,
  width,
  hideCancel = false,
  onSubmit,
  children,
}: {
  open: boolean
  onClose: () => void
  title: string
  submitLabel: string
  busy: boolean
  canSubmit?: boolean
  missing?: Sheet.Missing | null | false
  /** Larger screens: `form` unless told. */
  width?: Sheet.SheetWidth
  hideCancel?: boolean
  onSubmit: () => void
  children: ReactNode
}) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  if (!phone) return (
    <FormDialog open={open} onOpenChange={(next) => { if (!next && !busy) onClose() }} title={title} width={width} submitLabel={submitLabel}
      busy={busy} submitDisabled={!canSubmit} missing={missing} onSubmit={onSubmit} dirty={hideCancel ? false : undefined}
      footer={hideCancel ? <Button size="sm" type="submit">{submitLabel}</Button> : undefined}>
      {children}
    </FormDialog>
  )
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (canSubmit && !busy) onSubmit()
  }

  return (
    <Sheet.Root open={open} onOpenChange={(next) => { if (!next && !busy) onClose() }}>
      <Sheet.Content width="35rem" busy={busy}>
        <Sheet.Header title={title} busy={busy} />
        <form className="flex min-h-0 flex-auto flex-col" onSubmit={submit}>
          <Sheet.Body className="flex flex-col gap-4">{children}</Sheet.Body>
          <Sheet.Footer>
            {!hideCancel ? <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>
              {t('skills.dialog.cancel')}
            </Button> : null}
            <Button type="submit" busy={busy} disabled={!canSubmit}>
              {submitLabel}
            </Button>
          </Sheet.Footer>
        </form>
      </Sheet.Content>
    </Sheet.Root>
  )
}

/** What the name still needs, for the foot of a window. */
export function useNameMissing(name: string): Sheet.Missing | null {
  const t = useTranslate()
  return name ? null : { text: t('skills.desk.needsName'), field: 'name' }
}

/** Field-sized textarea for skill descriptions. */
export function DescriptionField({
  label,
  hint,
  value,
  onChange,
  disabled,
}: {
  label: string
  hint: string
  value: string
  onChange: (value: string) => void
  disabled?: boolean
}) {
  const id = useId()
  if (!usePhoneLayout()) return (
    <div>
      <FieldLabel htmlFor={id} hint={hint}>{label}</FieldLabel>
      <TextArea id={id} name="description" rows={3} maxLength={1024} value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)} />
    </div>
  )
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-sm font-medium text-ink-soft">{label}</span>
      <textarea
        value={value}
        disabled={disabled}
        rows={3}
        maxLength={1024}
        onChange={(event) => onChange(event.target.value)}
        className="min-h-20 w-full resize-y rounded-md border border-line bg-sunken px-3 py-2 text-sm leading-relaxed text-ink outline-none placeholder:text-ink-faint hover:border-line-strong focus:border-accent disabled:opacity-60"
      />
      <span className="text-xs text-ink-faint">{hint}</span>
    </label>
  )
}

/** Names are also directory and command names: lowercase letters, digits, hyphens. */
export function NameField({ value, onChange, disabled }: { value: string; onChange: (value: string) => void; disabled?: boolean }) {
  const t = useTranslate()
  const invalid = value.length > 0 && !skillNameSchema.safeParse(value).success
  const id = useId()
  if (!usePhoneLayout()) return (
    <div>
      <FieldLabel htmlFor={id} hint={t('skills.field.name.hint')}>{t('skills.field.name')}</FieldLabel>
      <Input id={id} name="name" kind="code" className="font-mono pointer-fine:text-13!" value={value} disabled={disabled} invalid={invalid} aria-describedby={invalid ? `${id}-error` : undefined} onChange={(event) => onChange(event.target.value)} />
      {invalid ? <FieldError id={`${id}-error`}>{t('skills.field.name.invalid')}</FieldError> : null}
    </div>
  )
  return (
    <Field
      label={t('skills.field.name')}
      kind="code"
      hint={t('skills.field.name.hint')}
      error={invalid ? t('skills.field.name.invalid') : undefined}
      value={value}
      disabled={disabled}
      onChange={(event) => onChange(event.target.value)}
      className="font-mono"
    />
  )
}
