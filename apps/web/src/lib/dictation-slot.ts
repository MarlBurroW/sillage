import { remapSpans } from './composer-references'

/** Where dictated words go in a field, which may change around them while they come. */
export interface DictationSlot {
  /** The field when the rest was last true. */
  text: string
  /** The words with the spaces around them; empty until they come. */
  start: number
  end: number
  /** What typing would have put between the words and what surrounds them. */
  lead: string
  trail: string
}

export function openSlot(text: string, caret: number): DictationSlot {
  const start = Math.min(caret, text.length)
  return {
    text,
    start,
    end: start,
    lead: start === 0 || /\s/.test(text[start - 1]!) ? '' : ' ',
    trail: start === text.length || /\s/.test(text[start]!) ? '' : ' ',
  }
}

/** The field with these words in place of the previous ones. */
export function fillSlot(slot: DictationSlot, words: string): DictationSlot {
  const inserted = words && `${slot.lead}${words}${slot.trail}`
  return { ...slot, text: `${slot.text.slice(0, slot.start)}${inserted}${slot.text.slice(slot.end)}`, end: slot.start + inserted.length }
}

/** The same place once something else changed the field; null if it changed the words themselves. */
export function carrySlot(slot: DictationSlot, text: string): DictationSlot | null {
  const [carried] = remapSpans(slot.text, text, [slot])
  return carried ? { ...carried, text } : null
}

/** The words alone, without their spaces. */
export function slotWords({ start, end, lead, trail }: DictationSlot): { start: number; end: number } | null {
  return start === end ? null : { start: start + lead.length, end: end - trail.length }
}
