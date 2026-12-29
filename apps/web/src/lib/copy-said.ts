import { copyText } from './clipboard'
import { pushToast } from './toasts'

/**
 * Copies from a menu, which has closed by the time the text is there: with no button left to turn
 * into a tick (`useCopy`), a short message says it. `about` keeps one message per kind of text.
 */
export function copyAndSay(text: string, said: string, about: string): void {
  void copyText(text).then((ok) => { if (ok) pushToast({ kind: 'said', about: `copied:${about}`, text: said }, { ttlMs: 2500 }) })
}
