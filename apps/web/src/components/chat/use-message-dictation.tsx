import { Loader2, Mic, Square } from 'lucide-react'
import { useEffect, useState, type KeyboardEvent } from 'react'
import { useFeature } from '../../lib/features'
import { useTranslate } from '../../lib/i18n'
import { keepTyping, usePhoneLayout } from '../../lib/viewport'
import { TooltipButton } from '../ui/Tooltip'
import { useConnect } from '../voice/use-talk'
import { DictationStrip } from './DictationStrip'
import { useComposerDictation } from './use-composer-dictation'

type Mode = 'send' | 'steer'

/** One microphone and one send gesture for local and linked fields. The optional
 * vocabulary hint always belongs to the Sillage that is listening. */
export function useMessageDictation(field: Parameters<typeof useComposerDictation>[0], {
  projectId, writing, submit, onError,
}: {
  projectId?: string
  writing: boolean
  submit: (mode: Mode) => void
  onError: (message: string) => void
}) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const voiceOn = useFeature('voice')
  const [departing, setDeparting] = useState<Mode | null>(null)
  const dictation = useComposerDictation(field, {
    projectId, onError: message => { setDeparting(null); onError(message) },
  })
  const { state, ready } = dictation
  const dictating = state !== 'idle' && state !== 'starting'
  const { connect, dialog } = useConnect(['listening'], { label: t('voice.connect.dictate'), run: () => dictation.start() })
  const start = (options?: { focus: boolean }) => {
    if (ready === false) connect()
    else dictation.start(options)
  }
  // Send once, with the final corrected text, even when the last words
  // arrive at the same time as the end of the recording.
  const leave = (mode: Mode = 'send') => {
    if (state === 'idle') submit(mode)
    else if (departing) dictation.hurry()
    else setDeparting(mode)
  }
  // Use the submitter from this render. A draft can adjust its other state
  // during render, and dispatching with an older field would lose the tail.
  useEffect(() => {
    if (!departing) return
    if (state === 'recording') dictation.finish()
    if (state === 'idle') {
      setDeparting(null)
      submit(departing)
    }
  }, [departing, state, dictation, submit])
  const escape = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.defaultPrevented || state === 'idle') return
    event.preventDefault()
    setDeparting(null)
    dictation.stop()
  }

  // A phone keeps the microphone where it was pressed until the person types.
  const [micAtEnd, setMicAtEnd] = useState(false)
  if (micAtEnd && writing && !dictating) setMicAtEnd(false)
  const recording = state === 'recording'
  const label = t(recording ? 'composer.dictate.stop' : 'composer.dictate.start')
  const button = (disabled: boolean, block: boolean) => !voiceOn ? null : (
    <TooltipButton type="button" aria-label={label} title={label} aria-busy={state !== 'idle' && !recording}
      disabled={state === 'idle' && (disabled || ready === undefined)} onMouseDown={keepTyping}
      onClick={event => {
        if (recording) dictation.finish()
        else if (state === 'idle') {
          setMicAtEnd(!block)
          start({ focus: event.detail > 0 })
        }
      }}
      data-dictation-key="" data-recording={recording || state === 'starting' || undefined}
      className={phone ? 'composer-tool composer-mic' : 'composer-key'}>
      {recording ? <Square size={13} className="roomy:size-3.5" fill="currentColor" />
        : dictating ? <Loader2 size={16} className="motion-safe:animate-spin" /> : <Mic size={16} />}
    </TooltipButton>
  )
  const strip = dictating ? <DictationStrip state={state} metered={dictation.metered} takeLevel={dictation.takeLevel} className="min-w-16 flex-1" /> : null
  return { dictation, dictating, voiceOn, loadingVoice: ready === undefined, departing, leave, escape, micAtEnd, button, strip, start, dialog }
}
