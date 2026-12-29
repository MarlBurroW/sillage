import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, CornerDownLeft, Delete } from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react'
import { isSensitiveValue, type AcpAgentKey, type AcpSignInDto } from '@sillage/protocol'
import { useAcpSignInInput } from '../../lib/acp-sign-in'
import { useTranslate, type MessageKey } from '../../lib/i18n'
import { usePhoneLayout } from '../../lib/viewport'
import { Banner, Button, IconButton, RowCause, ValueInput, cx } from '../ui'

type Screen = NonNullable<AcpSignInDto['screen']>

/** On larger screens, margins that leave the 80 columns of a common terminal in a window of 640. */
const SCREEN = 'overflow-x-auto rounded-md bg-sunken px-3 roomy:px-2 py-2 font-mono text-xs leading-tight text-ink'

/** Those of a common terminal: what draws a whole screen needs about as many. */
const ROWS = 24
/** One request at the end of a resize gesture, not one per column. */
const RESIZE_DEBOUNCE_MS = 120

/** How many characters a row of the screen would hold in `parent`, within what the server takes. */
export function columnsIn(parent: HTMLElement): number {
  const screen = document.createElement('pre')
  screen.className = SCREEN
  const ruler = document.createElement('span')
  ruler.textContent = '0'.repeat(100)
  screen.append(ruler)
  parent.append(screen)
  const { paddingLeft, paddingRight } = getComputedStyle(screen)
  const room = screen.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight)
  const columns = Math.floor((room * 100) / ruler.getBoundingClientRect().width)
  screen.remove()
  return Math.min(500, Math.max(20, columns))
}

/** The same for the window that is about to open, of 640 px and wider than the one that asks: `parent` only lends its place. */
export function columnsToCome(parent: HTMLElement): number {
  const room = document.createElement('div')
  room.style.width = `${Math.min(640, window.innerWidth - 32) - 40}px`
  parent.append(room)
  const columns = columnsIn(room)
  room.remove()
  return columns
}

/**
 * The words of a terminal. A row can be wider than it was drawn, where a secret was masked in it, and
 * there can be more of them than the terminal has: the view takes what comes. Those left blank at the
 * end only take room.
 */
export function ScreenView({ screen, className }: { screen: Screen; className?: string }) {
  const t = useTranslate()
  return <pre tabIndex={0} role="region" aria-label={t('acp.signIn.screen')} className={cx(SCREEN, className)}>{screen.rows.join('\n').trimEnd()}</pre>
}

const ARROWS: Record<string, string> = { ArrowLeft: '\x1b[D', ArrowUp: '\x1b[A', ArrowDown: '\x1b[B', ArrowRight: '\x1b[C' }

const KEYS: { label: MessageKey; data: string; face?: ReactNode }[] = [
  { label: 'terminal.view.key.escape', data: '\x1b' },
  { label: 'acp.signIn.key.space', data: ' ' },
  { label: 'acp.signIn.key.backspace', data: '\x7f', face: <Delete size={16} /> },
  { label: 'terminal.keys.left', data: ARROWS.ArrowLeft!, face: <ArrowLeft size={16} /> },
  { label: 'terminal.keys.up', data: ARROWS.ArrowUp!, face: <ArrowUp size={16} /> },
  { label: 'terminal.keys.down', data: ARROWS.ArrowDown!, face: <ArrowDown size={16} /> },
  { label: 'terminal.keys.right', data: ARROWS.ArrowRight!, face: <ArrowRight size={16} /> },
]

/**
 * The terminal of a sign-in, for whoever has no terminal: its words, a field to answer in, and the keys
 * its menus take, which a phone does not have.
 */
export function SignInScreen({ agent, screen }: { agent: AcpAgentKey; screen: Screen }) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const { mutate, mutateAsync, error } = useAcpSignInInput(agent)
  const [answer, setAnswer] = useState('')
  const box = useRef<HTMLDivElement>(null)
  // The size of this view, sent when it changes and never because another one took its own.
  const columns = useRef(screen.columns)
  useEffect(() => {
    let timer: number | undefined
    const fit = () => {
      const next = columnsIn(box.current!)
      if (next === columns.current) return
      columns.current = next
      mutate({ columns: next, rows: ROWS })
    }
    const observer = new ResizeObserver(() => {
      window.clearTimeout(timer)
      timer = window.setTimeout(fit, RESIZE_DEBOUNCE_MS)
    })
    observer.observe(box.current!)
    return () => {
      window.clearTimeout(timer)
      observer.disconnect()
    }
  }, [mutate])

  const press = (data: string) => mutate({ data })
  const enter = async (event: FormEvent) => {
    event.preventDefault()
    setAnswer('')
    try {
      // Apart from the Enter that follows it: together, some programs take both for a text that is pasted.
      if (answer) await mutateAsync({ data: answer })
      press('\r')
    } catch {
      // Lost on the way: an Enter alone would answer nothing. It comes back, unless another one was begun.
      setAnswer((typed) => typed || answer)
    }
  }
  /** An arrow moves in the answer, or in the menu of the program when there is none. */
  const steer = (event: KeyboardEvent) => {
    const arrow = ARROWS[event.key]
    if (!arrow || answer) return
    event.preventDefault()
    press(arrow)
  }

  if (!phone) return (
    <div ref={box} className="flex flex-col gap-3">
      <ScreenView screen={screen} className="max-h-[min(24rem,50dvh)] min-h-40 overflow-y-auto" />
      <form onSubmit={enter} onKeyDown={steer} className="flex items-center gap-2">
        <ValueInput value={answer} onValue={setAnswer} hidden={isSensitiveValue(answer)} placeholder={t('acp.signIn.answer')} aria-label={t('acp.signIn.answer')} className="flex-1" autoFocus />
        <Button type="submit" size="sm" variant="secondary" icon={<CornerDownLeft size={16} />}>{t('acp.signIn.enter')}</Button>
      </form>
      {/* What its menus take, for whoever has the pointer in hand: the arrows also answer from the field. */}
      <div role="group" aria-label={t('acp.signIn.keys')} className="-mt-1 flex items-center gap-1">
        {KEYS.map(({ label, data, face }) => face
          ? <IconButton key={label} type="button" size="sm" label={t(label)} onPointerDown={(event) => event.preventDefault()} onClick={() => press(data)}>{face}</IconButton>
          : <Button key={label} type="button" size="low" variant="ghost" onPointerDown={(event) => event.preventDefault()} onClick={() => press(data)}>{t(label)}</Button>)}
      </div>
      {error ? <RowCause live tone="critical">{error.message}</RowCause> : null}
    </div>
  )

  return (
    <div ref={box} className="flex flex-col gap-2">
      {/* A program that clears its screen would make the rest jump. */}
      <ScreenView screen={screen} className="min-h-32" />
      <form onSubmit={enter} onKeyDown={steer} className="flex items-center gap-2">
        <ValueInput value={answer} onValue={setAnswer} hidden={isSensitiveValue(answer)} placeholder={t('acp.signIn.answer')} aria-label={t('acp.signIn.answer')} className="flex-1" />
        <Button type="submit" variant="secondary" icon={<CornerDownLeft size={16} />}>{t('acp.signIn.enter')}</Button>
      </form>
      <div role="group" aria-label={t('acp.signIn.keys')} className="flex gap-1">
        {KEYS.map(({ label, data, face }) => (
          <button key={label} type="button" aria-label={t(label)}
            // The field keeps the focus: the keyboard of a phone would close at each key.
            onPointerDown={(event) => event.preventDefault()} onClick={() => press(data)}
            className="flex h-11 min-w-9 flex-1 items-center justify-center rounded-md border border-line text-xs text-ink-soft hover:border-line-strong active:bg-surface-high md:h-9 pointer-coarse:h-11">
            {face ?? t(label)}
          </button>
        ))}
      </div>
      {error ? <Banner>{error.message}</Banner> : null}
    </div>
  )
}
