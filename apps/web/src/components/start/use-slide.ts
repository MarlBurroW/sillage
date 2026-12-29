import { useCallback, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import { moveDraft, saveDraft } from '../../lib/composer-drafts'
import { lessMotion } from '../../lib/less-motion'
import { picture } from '../../lib/overlay-exit'

const FRAME = '.sg-composer-frame'
const FIELD = '[data-composer-input]'
/** Past this, the conversation's page has something else to show than its field. */
const ARRIVED_MS = 1000

export interface Slide {
  stage: RefObject<HTMLDivElement | null>
  /** Just before the first message leaves: where the field is, and a picture of what goes. */
  leave: () => void
  /** Once it stands at the foot of the page, in the same commit. */
  play: () => void
  /** Gives what is typed since to the conversation, once the field is in its place. */
  handOver: (from: string, to: string) => Promise<void>
  /** What the field writes to, once handed over. */
  draftKey: string | null
}

/** A built sheet writes 360ms as .36s. */
const milliseconds = (time: string) => parseFloat(time) * (time.trim().endsWith('ms') ? 1 : 1000) || 0

/**
 * The first message: the field goes from the middle of the page to the place the conversation has
 * for it, in one movement, and is still the same field. One may go on typing: the text and the caret
 * go to the field of the conversation, which opens once this one is where it stands.
 */
export function useSlide(): Slide {
  const stage = useRef<HTMLDivElement>(null)
  const start = useRef<{ bottom: number; height: number; gone: HTMLElement } | null>(null)
  const sliding = useRef<Promise<unknown>>(Promise.resolve())
  const [draftKey, setDraftKey] = useState<string | null>(null)

  const leave = useCallback(() => {
    const page = stage.current
    const frame = page?.querySelector<HTMLElement>(FRAME)
    const field = page?.querySelector<HTMLElement>(FIELD)
    if (!page || !frame || !field || lessMotion()) return
    const gone = picture(page)
    // The field itself stays: a hole in the picture, of its size.
    const form = gone.querySelector('form')
    const hole = document.createElement('div')
    hole.style.height = `${page.querySelector('form')!.offsetHeight}px`
    form?.replaceWith(hole)
    start.current = { bottom: frame.getBoundingClientRect().bottom, height: field.offsetHeight, gone }
  }, [])

  const play = useCallback(() => {
    const from = start.current
    const page = stage.current
    const frame = page?.querySelector<HTMLElement>(FRAME)
    const field = page?.querySelector<HTMLElement>(FIELD)
    start.current = null
    if (!from || !page || !frame || !field) return
    const style = getComputedStyle(page)
    const timing = { duration: milliseconds(style.getPropertyValue('--sg-t-cross')), easing: style.getPropertyValue('--sg-ease').trim() || 'ease-out' }
    page.dataset.sliding = ''
    page.append(from.gone)
    from.gone.classList.add('start-gone')
    from.gone.addEventListener('animationend', () => from.gone.remove())
    const away = from.bottom - frame.getBoundingClientRect().bottom
    field.animate({ minHeight: [`${from.height}px`, `${field.offsetHeight}px`] }, timing)
    const slide = frame.animate({ transform: [`translateY(${away}px)`, 'none'] }, timing)
    sliding.current = slide.finished.catch(() => {}).then(() => {
      delete page.dataset.sliding
      from.gone.remove()
    })
  }, [])

  const handOver = useCallback(async (from: string, to: string) => {
    await sliding.current
    // The reader has left meanwhile, and the field with them: what was typed since waits in the conversation.
    if (!stage.current) return void moveDraft(from, to)
    flushSync(() => setDraftKey(to))
    saveDraft(from, { text: '', attachments: [], mentions: [], skills: [] })
  }, [])

  // The page goes with the caret in its field: the conversation's takes it, at the same place in the
  // text. The cleanup of a layout effect still finds the old one in the page.
  useLayoutEffect(() => {
    if (!draftKey) return
    const page = stage.current
    return () => {
      const old = page?.querySelector<HTMLTextAreaElement>(FIELD)
      if (!old || document.activeElement !== old) return
      const { selectionStart, selectionEnd } = old
      const take = () => {
        const field = document.querySelector<HTMLTextAreaElement>(`main ${FIELD}`)
        if (!field || field === old) return false
        field.focus({ preventScroll: true })
        field.setSelectionRange(selectionStart, selectionEnd)
        return true
      }
      queueMicrotask(() => {
        if (take()) return
        const later = new MutationObserver(() => { if (take()) later.disconnect() })
        later.observe(document.body, { childList: true, subtree: true })
        setTimeout(() => later.disconnect(), ARRIVED_MS)
      })
    }
  }, [draftKey])

  return useMemo(() => ({ stage, leave, play, handOver, draftKey }), [leave, play, handOver, draftKey])
}
