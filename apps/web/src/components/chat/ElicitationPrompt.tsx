import { ChevronDown, ExternalLink, Plug } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import type { ElicitationField, ElicitationValue } from '@sillage/protocol'
import type { ElicitationItem } from '../../lib/chat-fold'
import { useThreadActions } from '../../lib/thread-host'
import { useTranslate } from '../../lib/i18n'
import { keptUnder, useKeeping } from '../../lib/kept-text'
import { Button, buttonClass, cx, Field, inputClass } from '../ui'
import { RequestActions, RequestCard, useRequestAnswer } from './RequestCard'

/**
 * HTML input types for MCP string formats, adding validation and appropriate mobile keyboards.
 * Every entry comes from McpElicitationStringFormat rather than guesswork.
 */
const INPUT_TYPES: Record<string, string> = {
  email: 'email',
  uri: 'url',
  date: 'date',
  'date-time': 'datetime-local',
}

/** Initial field value proposed by the MCP server. */
function initialValue(field: ElicitationField): ElicitationValue {
  switch (field.kind) {
    case 'boolean':
      return field.default
    case 'multiselect':
      return field.default
    case 'number':
      return field.default ?? ''
    default:
      return field.default ?? ''
  }
}

function initialContent(fields: ElicitationField[]): Record<string, ElicitationValue> {
  return Object.fromEntries(fields.map((field) => [field.name, initialValue(field)]))
}

/** Required fields need values; empty optional fields are omitted. */
function isFilled(value: ElicitationValue): boolean {
  if (typeof value === 'string') return value.trim().length > 0
  if (Array.isArray(value)) return value.length > 0
  return true
}

/**
 * Input requested by an MCP server (elicitation/create). Servers are third parties attached to the
 * session, not the agent, hence the prominent name. Protocol modes support forms and URLs for
 * authentication.
 */
export function ElicitationPrompt({
  conversationId,
  item,
  canDecide,
}: {
  conversationId: string
  item: ElicitationItem & { position?: number }
  canDecide: boolean
}) {
  const written = `elicitation:${conversationId}:${item.position ?? ''}:${item.id}`
  const [initial] = useState(() => initialContent(item.fields))
  const [values, setValues] = useState(() => keptUnder<typeof initial>(written) ?? initial)
  const { answerElicitation } = useThreadActions(item.position)
  const t = useTranslate()
  const { answer, busy, button, error, setError } = useRequestAnswer<'accept' | 'decline'>()
  const pending = item.status === 'pending'
  useKeeping(written, pending && values !== initial ? values : undefined)

  const STATUS_LABEL: Record<Exclude<ElicitationItem['status'], 'pending'>, string> = {
    accept: t('elicitation.status.accept'),
    decline: t('request.status.declined'),
    cancel: t('elicitation.status.cancel'),
    expired: t('request.status.expired'),
  }

  const set = (name: string, value: ElicitationValue) => {
    setError(null)
    setValues((current) => ({ ...current, [name]: value }))
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    // The browser checks its own inputs; a required set of checkboxes is the one it cannot.
    if (item.fields.some((field) => field.required && !isFilled(values[field.name] ?? ''))) {
      setError(t('elicitation.missing'))
      return
    }
    // Omit empty optional fields: MCP expects absence rather than empty strings that strict servers reject.
    const content = Object.fromEntries(Object.entries(values).filter(([, value]) => isFilled(value)))
    void answer('accept', () => answerElicitation(conversationId, item.id, 'accept', content))
  }

  // The server is a third party: named in the sentence, and beside a title it wrote itself.
  const sent = item.status === 'accept' ? item.fields.filter((field) => isFilled(item.content[field.name] ?? '')) : []

  return (
    <RequestCard
      icon={Plug}
      title={item.title ?? t(pending ? 'elicitation.title' : 'elicitation.titlePast', { server: item.serverName })}
      detail={item.title ? <p>{t('elicitation.mcpServer')} <span className="font-mono">{item.serverName}</span></p> : null}
      pending={pending}
      canAnswer={canDecide}
      outcome={item.status === 'pending' ? null : { label: STATUS_LABEL[item.status], positive: item.status === 'accept' }}
      answered={sent.map((field) => answerText(field, item.content[field.name]!, t('elicitation.yes'), t('elicitation.no'))).join(' · ') || null}
      error={pending ? error : null}
    >
      <form onSubmit={submit}>
        <p className="mt-2.5 text-sm break-words whitespace-pre-wrap text-ink">{item.message}</p>

        {/* The whole address, as it belongs to the third party: it is read before it is opened. */}
        {item.mode === 'url' && item.url ? <p className="sg-request-well mt-2.5 p-2 font-mono text-xs break-all">{item.url}</p> : null}

        {pending && item.fields.length > 0 ? (
          <div className="mt-3 flex flex-col gap-3">
            {item.fields.map((field) => (
              <ElicitationInput key={field.name} field={field} value={values[field.name] ?? initialValue(field)} editable={canDecide && !busy} onChange={(value) => set(field.name, value)} />
            ))}
          </div>
        ) : null}

        {/* Once sent, what was answered rather than a form nobody can use. */}
        {sent.length > 0 ? (
          <dl className="mt-1.5 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm" data-request-answer>
            {sent.map((field) => (
              <div key={field.name} className="contents">
                <dt className="text-ink-faint">{field.label}</dt>
                <dd className="min-w-0 break-words text-ink-soft">{answerText(field, item.content[field.name]!, t('elicitation.yes'), t('elicitation.no'))}</dd>
              </div>
            ))}
          </dl>
        ) : null}

        {pending && canDecide ? (
          <RequestActions>
            {item.mode === 'url' && item.url ? (
              <a href={item.url} target="_blank" rel="noopener noreferrer" className={buttonClass({ size: 'sm' })}>
                {t('elicitation.action.open')}
                <ExternalLink size={14} aria-hidden />
              </a>
            ) : null}
            <Button type="submit" size="sm" variant={item.mode === 'url' ? 'secondary' : 'primary'} {...button('accept')}>
              {t(item.mode === 'url' ? 'elicitation.action.done' : 'elicitation.action.send')}
            </Button>
            {/*
             * MCP also has `cancel`, for a dialog closed without choosing. A card in the thread is not
             * a dialog one closes: leaving it waits, so declining is the only way out it offers.
             */}
            <Button type="button" size="sm" variant="danger" {...button('decline')} onClick={() => void answer('decline', () => answerElicitation(conversationId, item.id, 'decline', {}))}>
              {t('request.decline')}
            </Button>
          </RequestActions>
        ) : null}
      </form>
    </RequestCard>
  )
}

/** An answer as the person read it: the choice's label rather than the value the server receives. */
function answerText(field: ElicitationField, value: ElicitationValue, yes: string, no: string): string {
  if (typeof value === 'boolean') return value ? yes : no
  const label = (entry: string) => ('options' in field ? field.options.find((option) => option.value === entry)?.label : undefined) ?? entry
  return Array.isArray(value) ? value.map(label).join(' · ') : label(String(value))
}

function ElicitationInput({
  field,
  value,
  editable,
  onChange,
}: {
  field: ElicitationField
  value: ElicitationValue
  editable: boolean
  onChange: (value: ElicitationValue) => void
}) {
  const t = useTranslate()
  // Third-party forms mix required and optional fields: the star says which one blocks.
  const label = field.required ? `${field.label} *` : field.label
  const hint = field.description ?? undefined

  if (field.kind === 'boolean') {
    return (
      <label className="flex items-start gap-2">
        <input
          type="checkbox"
          checked={value === true}
          disabled={!editable}
          onChange={(event) => onChange(event.target.checked)}
          className="mt-0.5 size-4 shrink-0 accent-[var(--sg-accent)]"
        />
        <span className="min-w-0">
          <span className="block text-sm font-medium text-ink-soft">{field.label}</span>
          {hint ? <span className="block text-xs text-ink-faint">{hint}</span> : null}
        </span>
      </label>
    )
  }

  if (field.kind === 'multiselect') {
    const selected = Array.isArray(value) ? value : []
    return (
      <fieldset className="min-w-0">
        <legend className="text-sm font-medium text-ink-soft">{label}</legend>
        {hint ? <p className="text-xs text-ink-faint">{hint}</p> : null}
        <div className="mt-1.5 flex flex-col gap-1">
          {field.options.map((option) => (
            <label key={option.value} className="flex items-center gap-2 text-sm pointer-coarse:min-h-11">
              <input
                type="checkbox"
                checked={selected.includes(option.value)}
                disabled={!editable}
                onChange={(event) =>
                  onChange(
                    event.target.checked
                      ? [...selected, option.value]
                      : selected.filter((entry) => entry !== option.value),
                  )
                }
                className="size-4 shrink-0 accent-[var(--sg-accent)]"
              />
              {option.label}
            </label>
          ))}
        </div>
      </fieldset>
    )
  }

  if (field.kind === 'select') {
    return (
      <label className="flex min-w-0 flex-col gap-1.5">
        <span className="text-sm font-medium text-ink-soft">{label}</span>
        {/* Native select handles potentially long third-party choices and gives mobile users system pickers. */}
        <span className="relative flex">
          <select
            value={typeof value === 'string' ? value : ''}
            disabled={!editable}
            required={field.required}
            onChange={(event) => onChange(event.target.value)}
            className={cx(inputClass, 'w-full appearance-none pr-9')}
          >
            <option value="">{t('elicitation.selectPlaceholder')}</option>
            {field.options.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <ChevronDown size={16} className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-ink-faint" aria-hidden />
        </span>
        {hint ? <span className="text-xs text-ink-faint">{hint}</span> : null}
      </label>
    )
  }

  if (field.kind === 'number') {
    return (
      <Field
        label={label}
        hint={hint}
        type="number"
        value={typeof value === 'number' || typeof value === 'string' ? value : ''}
        step={field.integer ? 1 : 'any'}
        min={field.minimum ?? undefined}
        max={field.maximum ?? undefined}
        disabled={!editable}
        required={field.required}
        // Cleared fields remain empty strings: converting to zero would send a value nobody entered.
        onChange={(event) => onChange(event.target.value === '' ? '' : Number(event.target.value))}
      />
    )
  }

  return (
    <Field
      label={label}
      hint={hint}
      type={INPUT_TYPES[field.format ?? ''] ?? 'text'}
      value={typeof value === 'string' ? value : ''}
      minLength={field.minLength ?? undefined}
      maxLength={field.maxLength ?? undefined}
      disabled={!editable}
      required={field.required}
      onChange={(event) => onChange(event.target.value)}
    />
  )
}
