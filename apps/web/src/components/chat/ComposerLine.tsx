import { ArrowUp, CornerDownLeft, FastForward, Loader2, Square } from 'lucide-react'
import { useCallback, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import type { ContextState } from '../../lib/chat-fold'
import { useConcentration } from '../../lib/concentration'
import { useTranslate } from '../../lib/i18n'
import { ariaKeys, shortcutKeys } from '../../lib/shortcuts'
import { keepTyping } from '../../lib/viewport'
import { KeyTip } from '../ui'
import { TooltipButton } from '../ui/Tooltip'
import { ComposerQuickSettings, ComposerSettingsButton, FixedSettings, PinnedSettings } from './ComposerSettings'
import { ContextMeter } from './ContextMeter'

/**
 * What gives way when the line has no room, one step after the other: the words of the pinned settings;
 * the figure of the ring and the drawings of the two ways to send; voice mode, which « + » then holds;
 * the pinned settings themselves; the microphone, which joins « + » too; the words of the two ways to
 * send, which then show their drawing. The model is cut last.
 */
const STEPS = 6

/**
 * The line of keys under the field, on every screen but a phone's. It is one line at any width. While
 * a turn runs, the two ways to send say in words when the message leaves, and Stop stands apart from
 * them, before a rule: never under the hand that was about to send.
 */
export function ComposerLine({ insert, mic, voice, strip, plain, settings, context, running, canStop, canSend, dictating, departing, onStop, onSteer, sendLabel }: {
  /** « + », given what the line had no room for. */
  insert?: (left: { mic: boolean; voice: boolean }) => ReactNode
  mic: ReactNode
  voice: ReactNode
  /** The level of the microphone, over the settings for as long as one speaks. */
  strip: ReactNode
  plain: boolean
  settings: ComponentProps<typeof ComposerSettingsButton>
  context?: ContextState | null
  running: boolean
  canSend: boolean
  dictating: boolean
  /** Sending was asked for, and waits for the last words of a dictation. */
  departing: boolean
  sendLabel?: string
  /** Tells the running turn rather than waiting for its end. */
  onSteer?: () => void
} & ({ canStop: boolean; onStop: () => void } | { canStop: false; onStop?: never })) {
  const t = useTranslate()
  // At rest, concentration leaves « + », the settings and Send: the voice is behind « + », the rest behind the settings.
  const quiet = useConcentration() && !plain
  const line = useRef<HTMLDivElement>(null)
  const [fit, setFit] = useState(0)
  // The steps are tried on the line itself, by its attribute: no render in between, nothing is seen.
  const measure = useCallback(() => {
    const node = line.current
    if (!node) return
    let step = 0
    node.dataset.measuring = ''
    do node.dataset.fit = String(step)
    while (node.scrollWidth > node.clientWidth && ++step <= STEPS)
    delete node.dataset.measuring
    setFit(Math.min(step, STEPS))
  }, [])
  useLayoutEffect(() => {
    const observer = new ResizeObserver(measure)
    if (line.current) observer.observe(line.current)
    return () => observer.disconnect()
  }, [measure])
  const { groups, summary, pinned } = settings
  useLayoutEffect(measure, [measure, groups, summary, pinned, context, plain, quiet, dictating, running, canStop, canSend, Boolean(mic), Boolean(voice), Boolean(onSteer), t])

  return (
    <div ref={line} className="composer-line" data-fit={fit}>
      {insert?.({ mic: (quiet || fit >= 5) && !dictating, voice: quiet || fit >= 3 || dictating })}
      {mic && (!quiet || dictating) ? <span className="composer-slot" data-mic="">{mic}</span> : null}
      {dictating ? strip : <>
        {voice && !quiet ? <span className="composer-slot" data-voice="">{voice}</span> : null}
        {plain ? <FixedSettings {...settings} /> : quiet ? (
          <ComposerSettingsButton {...settings} alone onPinnedChange={undefined} feedback={<>{settings.feedback}{context ? <ContextMeter context={context} /> : null}</>} />
        ) : <>
          {insert ? <span aria-hidden="true" className="composer-rule" /> : null}
          <ComposerQuickSettings {...settings} />
          <ComposerSettingsButton {...settings} crowded={fit >= 4} />
          <span className="composer-slot" data-pins=""><PinnedSettings {...settings} /></span>
          {context ? <span className="composer-ring"><ContextMeter context={context} /></span> : null}
        </>}
        <span className="flex-1" />
      </>}
      {canStop ? <>
        <TooltipButton type="button" onMouseDown={keepTyping} onClick={onStop} aria-label={t('composer.stop')} title={<KeyTip label={t('composer.interrupt')} shortcut={shortcutKeys('stopTurn')} />} className="composer-round composer-halt">
          <Square size={14} fill="currentColor" aria-hidden="true" />
        </TooltipButton>
        <span aria-hidden="true" className="composer-rule" data-send="" />
      </> : null}
      {/* Greyed rather than away while there is nothing to say: Stop then keeps its place at the first letter. */}
      {running && onSteer ? (
        <TooltipButton type="button" onMouseDown={keepTyping} onClick={onSteer} disabled={!canSend} aria-keyshortcuts={ariaKeys('runAction')} aria-label={t('composer.steer.aria')}
          title={<KeyTip label={t('composer.steer.hint.bare')} shortcut={shortcutKeys('runAction')} />} className="composer-now">
          <FastForward size={16} aria-hidden="true" />
          <span>{t('composer.steer.aria')}</span>
        </TooltipButton>
      ) : null}
      <TooltipButton type="submit" onMouseDown={keepTyping} disabled={!canSend && !dictating} aria-label={sendLabel ?? t(running ? 'composer.send.queue' : 'composer.send.aria')}
        title={<KeyTip label={sendLabel ?? t(running ? 'composer.send.queue.hint' : 'composer.send.aria')} shortcut={shortcutKeys('openLine')} />} className="composer-round composer-go" data-queue={running ? '' : undefined}>
        {running ? <span>{t('composer.send.queue')}</span> : null}
        {departing ? <Loader2 size={18} className="animate-spin" /> : running ? <CornerDownLeft size={16} strokeWidth={2.25} aria-hidden="true" /> : <ArrowUp size={18} strokeWidth={2.5} />}
      </TooltipButton>
    </div>
  )
}
