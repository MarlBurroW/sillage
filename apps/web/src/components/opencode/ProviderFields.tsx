import { useId } from 'react'
import type { OpencodeFormFieldDto } from '@sillage/protocol'
import { fieldVisible, type OpencodeAnswer } from '../../lib/opencode-providers'
import { usePhoneLayout } from '../../lib/viewport'
import { CheckBox, Field, FieldLabel, Select } from '../ui'

/**
 * The details a connection method asks for besides its secret (an Azure resource name, a GitHub
 * deployment), drawn from OpenCode's own form. Titles and descriptions are OpenCode's words, not
 * translated: they name things of the provider's console.
 */
export function ProviderFields({ fields, answer, onChange }: {
  fields: OpencodeFormFieldDto[]
  answer: OpencodeAnswer
  onChange: (answer: OpencodeAnswer) => void
}) {
  const set = (key: string, value: OpencodeAnswer[string]) => onChange({ ...answer, [key]: value })
  return <>
    {fields.filter((field) => fieldVisible(field, answer)).map((field) =>
      <ProviderField key={field.key} field={field} value={answer[field.key]} onChange={(value) => set(field.key, value)} />)}
  </>
}

function ProviderField({ field, value, onChange }: {
  field: OpencodeFormFieldDto
  value: OpencodeAnswer[string] | undefined
  onChange: (value: OpencodeAnswer[string]) => void
}) {
  const id = useId()
  const label = field.title ?? field.key
  const hint = field.description ?? undefined
  const phone = usePhoneLayout()

  if (!phone && field.type === 'boolean') return (
    <div><CheckBox checked={value === true} onChange={onChange}>{label}</CheckBox>{hint ? <p className="desk-under">{hint}</p> : null}</div>
  )
  if (!phone && field.type === 'multiselect') {
    const chosen = Array.isArray(value) ? value : []
    return (
      <div role="group" aria-labelledby={id}>
        <span id={id}><FieldLabel hint={hint}>{label}</FieldLabel></span>
        {field.options.map((option) => (
          <CheckBox key={option.value} checked={chosen.includes(option.value)} onChange={(on) => onChange(on ? [...chosen, option.value] : chosen.filter((entry) => entry !== option.value))}>
            {option.label}{option.description ? <span className="block text-xs text-ink-faint">{option.description}</span> : null}
          </CheckBox>
        ))}
      </div>
    )
  }

  if (field.type === 'boolean') {
    return <label className="flex items-start gap-2.5 text-sm text-ink-soft">
      <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-accent" checked={value === true} onChange={(event) => onChange(event.target.checked)} />
      <span className="min-w-0">
        <span className="font-medium">{label}</span>
        {hint ? <span className="block text-xs text-ink-faint">{hint}</span> : null}
      </span>
    </label>
  }

  if (field.type === 'multiselect') {
    const chosen = Array.isArray(value) ? value : []
    return <fieldset className="flex flex-col gap-1.5">
      <legend className="mb-1.5 text-sm font-medium text-ink-soft">{label}</legend>
      {field.options.map((option) => <label key={option.value} className="flex items-start gap-2.5 text-sm text-ink-soft">
        <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-accent" checked={chosen.includes(option.value)}
          onChange={(event) => onChange(event.target.checked ? [...chosen, option.value] : chosen.filter((entry) => entry !== option.value))} />
        <span className="min-w-0">
          {option.label}
          {option.description ? <span className="block text-xs text-ink-faint">{option.description}</span> : null}
        </span>
      </label>)}
      {hint ? <p className="text-xs text-ink-faint">{hint}</p> : null}
    </fieldset>
  }

  // A closed choice; with `custom`, the options only suggest and free text stays possible.
  if (field.type === 'string' && field.options.length > 0 && !field.custom) {
    return <div className="flex flex-col gap-1.5">
      <Select label={label} value={typeof value === 'string' ? value : ''} onChange={onChange}
        options={field.options.map((option) => ({ value: option.value, label: option.label, hint: option.description ?? undefined }))} />
      {hint ? <p className="text-xs text-ink-faint">{hint}</p> : null}
    </div>
  }

  const numeric = field.type === 'number' || field.type === 'integer'
  return <>
    <Field label={label} kind="code" hint={hint} required={field.required} placeholder={field.placeholder ?? undefined}
      value={typeof value === 'string' || typeof value === 'number' ? String(value) : ''}
      onChange={(event) => onChange(event.target.value)}
      inputMode={numeric ? 'decimal' : undefined} list={field.options.length > 0 ? id : undefined} />
    {field.options.length > 0 ? <datalist id={id}>{field.options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</datalist> : null}
  </>
}
