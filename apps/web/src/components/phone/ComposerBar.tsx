import { ArrowUp, AudioLines, Loader2 } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode, type RefObject } from 'react'
import { useTranslate } from '../../lib/i18n'
import { lessMotion } from '../../lib/less-motion'
import { keepTyping } from '../../lib/viewport'
import { TooltipButton } from '../ui/Tooltip'

/** A finger's press takes the focus away just before its click; a loaded phone takes its time between the two. */
const CLICK_MS = 60
/** A press aimed at a button that another has just replaced is not meant for the new one. */
const JUST_CHANGED_MS = 450

/** Stop pressed, until its turn ends or the request fails: a tool may take seconds to let go. */
function useStopping(turn: string, onStop: () => void | Promise<unknown>): [boolean, () => void] {
  const [stopped, setStopped] = useState<string | null>(null)
  return [stopped === turn, () => {
    setStopped(turn)
    Promise.resolve(onStop()).catch(() => setStopped(null))
  }]
}

/**
 * The controls of the message field on a phone. At rest they stand around it, in one capsule; while
 * one writes they line up under the text (styles/phone-conversation.css, from the `data-form` of the
 * frame). Stop, Voice and Send share the right end, and none gets the press meant for another. In a
 * turn, the room of the two ways of sending is kept from the start: Stop stays where it is when the
 * first letter brings them.
 */
export function ComposerBar({ insert, mic, settings, strip, block, running, turn, canStop, canSend, dictating, departing, onStop, onSteer, talk, sendLabel }: {
  sendLabel?: string
  insert: ReactNode
  mic: ReactNode
  settings: ReactNode
  /** The microphone's levels, in place of the settings. */
  strip: ReactNode
  block: boolean
  running: boolean
  /** When the turn began: a message in the queue starts the next one as soon as this one is stopped. */
  turn: number | null
  canStop: boolean
  canSend: boolean
  dictating: boolean
  /** Sending waits for the last words of a dictation. */
  departing: boolean
  onStop: () => void | Promise<unknown>
  onSteer?: () => void
  /** Voice mode, where Send has nothing to send. */
  talk: { open: () => void; disabled: boolean } | null
}) {
  const t = useTranslate()
  const changed = useRef(-Infinity)
  const last = useRef(running)
  // Not from the moment the bar appears: nothing was replaced then, and the first press counts.
  useLayoutEffect(() => {
    if (last.current === running) return
    last.current = running
    changed.current = performance.now()
  }, [running])
  const justChanged = () => performance.now() - changed.current < JUST_CHANGED_MS
  const meant = (act: () => void) => () => { if (!justChanged()) act() }
  // Send mostly follows « After the turn », which means the same. Where a narrow screen or a large
  // text left Stop the end of the row, it follows Stop.
  const stop = useRef<HTMLButtonElement>(null)
  const stopLeft = useRef(-Infinity)
  useLayoutEffect(() => { if (stop.current) stopLeft.current = stop.current.offsetLeft })
  const onSend = (event: MouseEvent<HTMLButtonElement>) => {
    if (justChanged() && Math.abs(event.currentTarget.offsetLeft - stopLeft.current) < event.currentTarget.offsetWidth) event.preventDefault()
  }
  const ready = canSend || dictating
  const [stopping, askStop] = useStopping(`${running} ${turn}`, onStop)

  return (
    <div className="composer-bar" onMouseDown={keepTyping}>
      {insert}
      {mic}
      {/* Mounted even out of sight: a sheet opened from here lives in it, and takes the focus that keeps the field open. */}
      <div className="composer-settings" hidden={!block || running || dictating}>{settings}</div>
      <div className="composer-gap">{strip}</div>
      {canStop ? (
        <TooltipButton ref={stop} type="button" onClick={meant(askStop)} aria-busy={stopping} aria-label={t('composer.stop')} data-composer-stop className="composer-end composer-stop">
          <i aria-hidden />
        </TooltipButton>
      ) : null}
      {running ? (block ? <div className="composer-sends">
        {onSteer && !dictating ? (
          <TooltipButton type="button" disabled={!ready} onClick={onSteer} aria-keyshortcuts="Meta+Enter Control+Enter" className="composer-steer">
            {t('composer.steer.aria')}
          </TooltipButton>
        ) : null}
        <TooltipButton type="submit" disabled={!ready} className="composer-queue">
          {departing ? <Loader2 size={17} className="animate-spin" /> : t('composer.send.queue')}
        </TooltipButton>
      </div> : null) : talk && !ready ? (
        <TooltipButton type="button" disabled={talk.disabled} onClick={meant(talk.open)} aria-label={t('voice.open')} className="composer-end composer-tool"><AudioLines /></TooltipButton>
      ) : (
        <TooltipButton type="submit" disabled={!ready} onClick={onSend} aria-label={sendLabel ?? t('composer.send.aria')} className="composer-end composer-send">
          <span>{departing ? <Loader2 className="animate-spin" /> : <ArrowUp strokeWidth={2.4} />}</span>
        </TooltipButton>
      )}
    </div>
  )
}

/** What goes from its place in one form to its place in the other. */
const MOVED = '[data-composer-input], .composer-insert, .composer-end'
/** What would cross the others on the way, and fades in where it goes. */
const FADED = '.composer-mic, .composer-settings'
const GLIDE: KeyframeAnimationOptions = { duration: 240, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' }

/**
 * Opens and closes the field: its ground grows from the bottom of the frame, which stays put while
 * the keyboard moves the whole of it, and the controls go along to their places.
 */
export function useFormGlide(frame: RefObject<HTMLElement | null>, form: string | null): void {
  const shown = useRef(form)
  const running = useRef<Animation[]>([])
  useLayoutEffect(() => {
    const node = frame.current
    const last = shown.current
    shown.current = form
    if (!node || !form || !last || last === form || lessMotion()) return
    for (const animation of running.current) animation.cancel()
    const moved = [...node.querySelectorAll<HTMLElement>(MOVED)]
    const measure = () => {
      const { left, bottom, height } = node.getBoundingClientRect()
      return {
        height,
        places: moved.map((piece) => {
          const box = piece.getBoundingClientRect()
          // Its text rather than its box, which has another padding in each form.
          const { paddingLeft, paddingBottom } = getComputedStyle(piece)
          return { x: box.left + parseFloat(paddingLeft) - left, y: box.bottom - parseFloat(paddingBottom) - bottom }
        }),
      }
    }
    // The form is an attribute that the styles alone read: the last one can be put back for a measure.
    node.dataset.form = last
    const from = measure()
    node.dataset.form = form
    const to = measure()
    running.current = [
      ...[...node.querySelectorAll('.composer-ground')].map((ground) => ground.animate({ scale: [`1 ${from.height / to.height}`, '1 1'] }, GLIDE)),
      ...moved.map((piece, index) => piece.animate(
        { translate: [`${from.places[index]!.x - to.places[index]!.x}px ${from.places[index]!.y - to.places[index]!.y}px`, '0 0'] }, GLIDE,
      )),
      ...[...node.querySelectorAll(FADED)].map((piece) => piece.animate({ opacity: [0, 1] }, GLIDE)),
    ]
  }, [frame, form])
}

/**
 * Whether the message is being written. The press that takes the focus away, on a control of the
 * field as on the thread, gets to its click before the field changes form: nothing moves from under it.
 */
export function useWriting(): { writing: boolean; onFocus: () => void; onBlur: () => void } {
  const [writing, setWriting] = useState(false)
  const leaving = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(leaving.current), [])
  const onFocus = useCallback(() => {
    clearTimeout(leaving.current)
    setWriting(true)
  }, [])
  const onBlur = useCallback(() => {
    clearTimeout(leaving.current)
    leaving.current = setTimeout(() => setWriting(false), CLICK_MS)
  }, [])
  return { writing, onFocus, onBlur }
}
