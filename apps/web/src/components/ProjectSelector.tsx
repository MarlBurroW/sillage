import { Check, ChevronDown, Layers, Search } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import type { ProjectDto } from '@sillage/protocol'
import { useTranslate } from '../lib/i18n'
import { scoreMatch } from '../lib/search'
import { fieldAttributes } from '../lib/field-kind'
import { usePhoneLayout } from '../lib/viewport'
import { ProjectAvatar } from './ProjectAvatar'
import { Button, FieldLabel, cx, useFinePointer } from './ui'
import * as Sheet from './ui/Sheet'

export interface ProjectOption {
  value: string
  label: string
  project?: Pick<ProjectDto, 'image' | 'color'>
}

type Props = {
  // Callers supply only eligible projects; global/unknown scopes retain their own values.
  options: ProjectOption[]
  label: string
  /** Behind an info icon beside the label, on larger screens. */
  hint?: string
  /** Its label is only heard: at the foot of a window, in a strip. Larger screens. */
  bare?: boolean
  disabled?: boolean
  className?: string
} & (
  | { multiple?: false; value: string; onChange: (value: string) => void }
  | { multiple: true; value: string[]; onChange: (value: string[]) => void }
)

/** Searchable project choices shared by scope forms, permissions and filters. */
export function ProjectSelector(props: Props) {
  const { options, label, hint, bare = false, disabled, className } = props
  const t = useTranslate()
  const fine = useFinePointer()
  const phone = usePhoneLayout()
  const id = useId()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const list = useRef<HTMLDivElement>(null)
  const selected = props.multiple ? props.value : [props.value]
  const active = selected.length === 1 ? options.find(option => option.value === selected[0]) : undefined
  const names = selected.map(value => options.find(option => option.value === value)?.label ?? value)
  const summary = names.length > 1 ? t('projectSelector.count', { count: names.length }) : names[0] || t('shell.switcher.choose')
  const matches = options.filter(option => !query.trim() || scoreMatch(option.label, query.trim()) !== null)
  const choose = (value: string) => {
    if (props.multiple) props.onChange(selected.includes(value) ? selected.filter(id => id !== value) : [...selected, value])
    else { props.onChange(value); setOpen(false) }
  }
  return <div className={cx('flex min-w-0 flex-col phone:gap-1.5', className)}>
    {phone ? <span id={id} className="text-sm font-medium text-ink-soft">{label}</span> : bare ? null : <FieldLabel hint={hint}>{label}</FieldLabel>}
    <Sheet.Root open={open} onOpenChange={value => { setOpen(value); setQuery('') }}>
      <Sheet.Trigger asChild>
        <button type="button" disabled={disabled} aria-label={phone ? undefined : label} aria-labelledby={phone ? id : undefined} aria-describedby={`${id}-value`} data-select=""
          className="tap-target flex w-full min-w-0 items-center gap-2 rounded-md border border-line bg-sunken px-3 text-left text-sm hover:border-line-strong disabled:opacity-45 roomy:border-(--sg-field-line) roomy:bg-(--sg-field) roomy:transition-colors roomy:hover:border-(--sg-field-line-over) roomy:focus-visible:outline-2 roomy:focus-visible:outline-accent">
          {active?.project
            ? <ProjectAvatar project={active.project} /> : <Layers size={16} className="shrink-0 text-ink-faint" />}
          <span id={`${id}-value`} className="min-w-0 flex-1 truncate">{summary}</span><ChevronDown size={16} className="shrink-0 text-ink-faint" />
        </button>
      </Sheet.Trigger>
      <Sheet.Content size="tall" width="question" dirty={false} aria-describedby={undefined} className="max-h-[80dvh] roomy:h-[34rem]">
        <Sheet.Header title={label} />
        <div className="m-3 flex shrink-0 items-center gap-2 rounded-md border border-line bg-sunken px-3 roomy:mx-5 roomy:mt-5 roomy:border-(--sg-field-line) roomy:bg-(--sg-field) roomy:focus-within:border-accent roomy:focus-within:shadow-(--sg-field-ring)">
          <Search size={16} className="text-ink-faint" />
          <input {...fieldAttributes('search')} enterKeyHint="go" autoFocus={fine} value={query} onChange={event => setQuery(event.target.value)} aria-label={t('shell.switcher.search')} placeholder={t('shell.switcher.search')} className="h-11 min-w-0 flex-1 bg-transparent text-sm outline-none roomy:h-[calc(var(--sg-control)-2px)] roomy:placeholder:text-ink-faint" onKeyDown={event => {
            if (event.nativeEvent.isComposing) return
            const first = list.current?.querySelector<HTMLButtonElement>('button')
            if (event.key === 'ArrowDown') { event.preventDefault(); first?.focus() }
            if (event.key === 'Enter') { event.preventDefault(); first?.click() }
          }} />
        </div>
        <div ref={list} role={props.multiple ? 'group' : 'radiogroup'} aria-label={label} className="sg-sheet-body px-2 pt-0 pb-2 roomy:px-3 roomy:pt-0 roomy:pb-3" onKeyDown={event => {
          if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
          const choices = Array.from(list.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])
          const index = choices.indexOf(event.target as HTMLButtonElement)
          if (index < 0) return
          event.preventDefault()
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? choices.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : choices.length - 1)) % choices.length
          choices[next]?.focus()
        }}>
          {matches.map(option => <button key={option.value} type="button" role={props.multiple ? 'checkbox' : 'radio'} aria-checked={selected.includes(option.value)} onClick={() => choose(option.value)} className={cx('flex min-h-11 w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-accent roomy:min-h-10 roomy:px-2 roomy:ring-inset', selected.includes(option.value) ? 'bg-accent-wash roomy:bg-accent-wash/55 roomy:hover:bg-accent-wash/75' : 'hover:bg-surface-high')}>
            {option.project ? <ProjectAvatar project={option.project} /> : <Layers size={16} className="shrink-0 text-ink-faint" />}
            <span className="min-w-0 flex-1 break-words">{option.label}</span><span className="w-4 shrink-0 text-accent">{selected.includes(option.value) ? <Check size={16} /> : null}</span>
          </button>)}
          {matches.length === 0 && <p role="status" className="px-3 py-6 text-center text-sm text-ink-faint">{t('shell.switcher.empty')}</p>}
        </div>
        {props.multiple && <Sheet.Footer className="justify-between">
          <span role="status" className="text-xs text-ink-soft">{selected.length === 1 ? t('projectSelector.one') : t('projectSelector.count', { count: selected.length })}</span>
          <Sheet.Close asChild><Button size={phone ? undefined : 'sm'} variant={phone ? undefined : 'secondary'}>{t('common.close')}</Button></Sheet.Close>
        </Sheet.Footer>}
      </Sheet.Content>
    </Sheet.Root>
    {props.multiple && !bare && names.length > 1 && <p className="break-words text-xs text-ink-soft pointer-fine:max-h-20 pointer-fine:overflow-y-auto">{names.join(', ')}</p>}
  </div>
}
