const FIELD = '[data-composer-input]:not(:disabled)'

/**
 * Puts the caret back in the message, after what was already written: the one of the page `near`
 * stands in, since a conversation can lie over another page. Not on a touch screen unless asked,
 * where it would raise the keyboard over what is being read.
 */
export function focusComposer(near: Element | null = document.body, { touch = false } = {}): boolean {
  if (!touch && matchMedia('(pointer: coarse)').matches) return false
  let field: HTMLTextAreaElement | undefined
  for (let box = near; box && !field; box = box.parentElement) {
    field = [...box.querySelectorAll<HTMLTextAreaElement>(FIELD)].find((one) => one.offsetParent !== null)
  }
  if (!field) return false
  field.focus({ preventScroll: true })
  field.setSelectionRange(field.value.length, field.value.length)
  return true
}
