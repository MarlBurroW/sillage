import { liveModel, resolveCleanup, resolveVoiceJob } from '@sillage/protocol'
import { useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react'
import { useAppSettings } from '../../lib/app-settings'
import { carrySlot, fillSlot, openSlot, slotWords, type DictationSlot } from '../../lib/dictation-slot'
import { useSpokenLanguage } from '../../lib/user-settings'
import { useMediaQuery } from '../../lib/viewport'
import { Dictation, type DictationState } from '../../lib/voice/dictation'
import { browserDictates, useBrowserDictates } from '../../lib/voice/dictation-choice'

interface Field {
  text: string
  setText: Dispatch<SetStateAction<string>>
  textarea: RefObject<HTMLTextAreaElement | null>
  /** Where the caret was when the field lost the focus, null if it never had it. Dictated words start there, and move it along. */
  caret: RefObject<number | null>
}

/**
 * Dictation into the composer's field: words appear where the caret is, as they are said when the
 * provider can, and may change until the dictation is over. Changing the field by hand ends it,
 * since two hands cannot write at once; the last words said still land in their place.
 */
export function useComposerDictation({ text, setText, textarea, caret }: Field, { projectId, onError }: {
  projectId: string | undefined
  onError: (message: string) => void
}) {
  const { data: settings } = useAppSettings()
  const language = useSpokenLanguage()
  const touch = useMediaQuery('(pointer: coarse)')
  const [state, setState] = useState<DictationState>('idle')
  const [, render] = useReducer((count: number) => count + 1, 0)
  const dictation = useRef<Dictation | null>(null)
  const slot = useRef<DictationSlot | null>(null)
  /** Selection to put back once the field shows this text: writing to it from code loses it. */
  const selection = useRef<{ text: string; range: [number, number] } | null>(null)
  /** The person went on by themselves: their caret is theirs. */
  const taken = useRef(false)
  const report = useRef(onError)
  report.current = onError

  const listening = settings ? resolveVoiceJob(settings.voice, 'listening') : null
  const browser = useBrowserDictates()
  const live = browser || (listening !== null && liveModel(listening.provider) !== null)

  // Leaving the conversation closes the microphone. What was written by then is in the draft.
  useEffect(() => () => dictation.current?.cancel(), [])

  const write = (words: string) => {
    const before = slot.current
    if (!before) return
    const after = fillSlot(before, words)
    slot.current = after
    const follow = (at: number) => (at >= before.end ? at + after.end - before.end : Math.min(at, after.end))
    const node = textarea.current
    if (node && document.activeElement === node) selection.current = { text: after.text, range: [follow(node.selectionStart), follow(node.selectionEnd)] }
    caret.current = follow(caret.current ?? before.end)
    setText((current) => {
      if (current === before.text) return after.text
      // Something else changed it since the last render.
      const carried = carrySlot(before, current)
      return carried ? fillSlot(carried, words).text : current
    })
  }

  const start = ({ focus = true }: { /** Off for a keyboard that pressed the button: the same key stops. */ focus?: boolean } = {}) => {
    // Asked now rather than at the last render: it may just have been chosen, in the setup window.
    const browser = browserDictates()
    if (dictation.current || !settings || !(browser || listening)) return
    const node = textarea.current
    const here = openSlot(text, node && document.activeElement === node ? node.selectionStart : caret.current ?? text.length)
    slot.current = here
    caret.current = here.end
    taken.current = false
    const made = new Dictation({ browser, live, corrected: resolveCleanup(settings.voice) !== null, language, projectId }, {
      onWords: write,
      onError: (message) => report.current(message),
      onState: (next) => {
        if (next === 'idle') dictation.current = null
        setState(next)
      },
    })
    dictation.current = made
    void made.start()
    if (focus && !touch) {
      node?.focus({ preventScroll: true })
      node?.setSelectionRange(here.end, here.end)
    }
  }

  /** Leaves the field as it is. */
  const abandon = () => {
    dictation.current?.cancel()
    dictation.current = null
    slot.current = null
    setState('idle')
  }

  useLayoutEffect(() => {
    const kept = selection.current
    selection.current = null
    if (kept?.text === text) textarea.current?.setSelectionRange(...kept.range)

    const here = slot.current
    if (!here || here.text === text) return
    slot.current = carrySlot(here, text)
    taken.current = true
    if (slot.current) void dictation.current?.finish()
    else abandon()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- follows the field, whoever wrote in it
  }, [text])

  useLayoutEffect(() => {
    const here = slot.current
    if (state !== 'idle' || !here) return
    // The last words may have come with the end itself: they were shown once, for the field to follow.
    slot.current = null
    render()
    // Ready to go on typing; on a touch screen, a keyboard would hide what they want to read.
    if (touch || taken.current) return
    // A transcription can outlive the click that stopped it. Leave a picker
    // or another field opened in the meantime where the user put the focus.
    const active = document.activeElement
    if (active && active !== document.body && active !== textarea.current && !active.matches('[data-dictation-key]')) return
    textarea.current?.focus({ preventScroll: true })
    textarea.current?.setSelectionRange(here.end, here.end)
  }, [state, touch, textarea])

  return {
    state,
    /** Someone listens, this browser or the instance's provider; undefined until its settings are known. */
    ready: settings && (browser || listening !== null),
    /** Sound levels are known: a browser that listens by itself does not give them. */
    metered: !browser,
    live,
    /** Those just written in the field, as long as they may change. */
    words: slot.current?.text === text ? slotWords(slot.current) : null,
    start,
    finish: () => void dictation.current?.finish(),
    hurry: () => dictation.current?.hurry(),
    /** Stops, keeping the words; again, gives up those still missing. */
    stop: () => { if (state === 'recording') void dictation.current?.finish(); else abandon() },
    takeLevel: useCallback(() => dictation.current?.takeLevel() ?? 0, []),
  }
}
