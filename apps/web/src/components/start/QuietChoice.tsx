import { Check, ChevronDown, ChevronLeft, Plus } from 'lucide-react'
import { useRef, useState, type ComponentPropsWithRef, type KeyboardEvent, type ReactNode } from 'react'
import { focusComposer } from '../../lib/composer-focus'
import { giveFocus, lastGestureWasKey } from '../../lib/focus-ring'
import { useTranslate } from '../../lib/i18n'
import { useRovingFocus } from '../../lib/roving-focus'
import { hasWords, typedWords } from '../../lib/typed-words'
import { IconButton, Popover, StripSearch, Tooltip, cx } from '../ui'

export interface QuietOption {
  value: string
  label: string
  /** 16 px. */
  icon?: ReactNode
  hint?: string
  /** What it means, whole, under its name. */
  about?: string
}

interface Create {
  /** The last line of the list, which leads there: « Nouveau worktree… ». */
  label: string
  /** What the list becomes: the head of the form, and the form. `done` closes it. */
  title: string
  form: (done: () => void) => ReactNode
}

/** Past this many, a list is searched rather than read. */
const SEARCHED_FROM = 9

/** The name of a choice, and under it what the words of its key do not say. */
export function ChoiceTip({ label, detail }: { label: string; detail?: ReactNode }) {
  return detail ? <span className="flex flex-col gap-0.5"><span className="font-medium">{label}</span><span className="text-ink-soft">{detail}</span></span> : <>{label}</>
}

/** A key of the quiet row: what is in force, in words, and that there is a choice under it. */
export function QuietKey({ label, detail, icon, text, open = false, ...props }: Omit<ComponentPropsWithRef<'button'>, 'children'> & {
  /** What it chooses, said before its value. */
  label: string
  detail?: ReactNode
  /** 14 px. */
  icon: ReactNode
  text: string
  open?: boolean
}) {
  return (
    <Tooltip label={<ChoiceTip label={label} detail={detail} />} disabled={open}>
      <button type="button" aria-label={`${label}, ${text}`} {...props} className={cx('start-choice', props.className)}>
        {icon}
        <span className="truncate">{text}</span>
        <ChevronDown size={12} aria-hidden="true" className="start-choice-more" />
      </button>
    </Tooltip>
  )
}

interface ChoiceProps {
  label: string
  value: string
  options: QuietOption[]
  onPick: (value: string) => void
  create?: Create
}

/**
 * A choice of the quiet row under the field: what is in force, in words, and the others under it.
 */
export function QuietChoice({ icon, text, detail, label, value, options, onPick, create, ...data }: ChoiceProps & {
  /** 14 px. */
  icon: ReactNode
  text: string
  /** After its name in the tooltip, when the words of the key do not say it all. */
  detail?: ReactNode
} & Record<`data-${string}`, string | undefined>) {
  return (
    <ChoicePopover label={label} value={value} options={options} onPick={onPick} create={create}
      trigger={(open) => <QuietKey label={label} detail={detail} icon={icon} text={text} open={open} aria-haspopup="listbox" {...data} />} />
  )
}

/**
 * The list a choice opens, searched once it is long. Its last line may turn it into a form at the
 * same place, so that what does not exist yet is made without leaving the message.
 */
export function ChoicePopover({ label, value, options, onPick, create, trigger }: ChoiceProps & { trigger: (open: boolean) => ReactNode }) {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  const [query, setQuery] = useState('')
  const panel = useRef<HTMLDivElement>(null)
  /** Chosen with the pointer: one goes on writing. The keyboard goes back to the key it came from. */
  const toMessage = useRef(false)
  const list = useRovingFocus({ items: '[role=option]', typeahead: true })

  const change = (next: boolean) => {
    setOpen(next)
    if (next) return
    setCreating(false)
    setQuery('')
  }
  const chosen = () => {
    toMessage.current = !lastGestureWasKey()
    change(false)
  }
  /** Back to the list, on the line that led to the form. */
  const back = () => {
    setCreating(false)
    requestAnimationFrame(() => giveFocus(panel.current?.querySelector<HTMLElement>('[data-start-create]')))
  }
  const searched = options.length >= SEARCHED_FROM
  const wanted = typedWords(query)
  const shown = options.filter((option) => hasWords(wanted, option.label, option.hint))
  const pick = (next: string) => {
    onPick(next)
    chosen()
  }
  const onSearchKey = (event: KeyboardEvent) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      giveFocus(panel.current?.querySelector<HTMLElement>('[role=option]'))
    } else if (event.key === 'Enter' && shown[0]) {
      event.preventDefault()
      pick(shown[0].value)
    }
  }

  return (
    <Popover
      open={open}
      onOpenChange={change}
      label={creating && create ? create.title : label}
      side="bottom"
      className="start-pop"
      // Back from the form first: one key undoes one step.
      onEscapeKeyDown={(event) => { if (creating) { event.preventDefault(); back() } }}
      onOpenAutoFocus={searched ? undefined : (event) => {
        event.preventDefault()
        const at = panel.current
        giveFocus(at?.querySelector<HTMLElement>('[role=option][aria-selected=true]') ?? at?.querySelector<HTMLElement>('[role=option]'), { still: true })
      }}
      onCloseAutoFocus={(event) => {
        // A page without a message to write keeps its key.
        if (toMessage.current && focusComposer()) event.preventDefault()
        toMessage.current = false
      }}
      trigger={trigger(open)}
    >
      <div ref={panel} className="contents">
        {creating && create ? <>
          <header className="start-pop-back">
            <IconButton size="sm" label={t('common.back')} onClick={back}><ChevronLeft size={16} /></IconButton>
            <h2>{create.title}</h2>
          </header>
          <div className="start-pop-form">{create.form(chosen)}</div>
        </> : <>
          {searched ? <div className="start-pop-search" onKeyDown={onSearchKey}><StripSearch label={t('shell.search')} value={query} onChange={setQuery} /></div> : null}
          <div ref={list} role="listbox" aria-label={label} className="start-options">
            {shown.map((option) => (
              <button key={option.value} type="button" role="option" aria-selected={option.value === value} onClick={() => pick(option.value)} className="start-option">
                {option.icon ? <span className="start-option-icon">{option.icon}</span> : null}
                <span className="start-option-words">
                  <span className="start-option-name">{option.label}</span>
                  {option.hint ? <span className="start-option-hint">{option.hint}</span> : null}
                  {option.about ? <span className="start-option-about">{option.about}</span> : null}
                </span>
                {option.value === value ? <Check size={16} aria-hidden="true" className="start-option-on" /> : null}
              </button>
            ))}
            {shown.length === 0 ? <p className="start-pop-none">{t('desk.state.noMatch', { text: query.trim() })}</p> : null}
            {create ? (
              <button type="button" role="option" aria-selected={false} data-start-create="" onClick={() => setCreating(true)} className="start-option">
                <span className="start-option-icon"><Plus size={16} /></span>
                <span className="start-option-words"><span className="start-option-name">{create.label}</span></span>
              </button>
            ) : null}
          </div>
        </>}
      </div>
    </Popover>
  )
}
