import { useLayoutEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { giveFocus } from '../lib/focus-ring'
import { useTranslate } from '../lib/i18n'

/** The shell's own page: the first `main` of the document. */
const page = () => document.querySelector<HTMLElement>('.app-main > main')

/**
 * The first Tab stop of every page, past the rail and the list. Before everything in the document,
 * the title bar of Sillage Desktop included, which stands outside the shell: hence its own place in
 * the body rather than in the shell's tree.
 */
export function SkipLink() {
  const t = useTranslate()
  const [place] = useState(() => document.createElement('div'))
  useLayoutEffect(() => {
    document.body.prepend(place)
    return () => place.remove()
  }, [place])
  return createPortal(
    <a href="#main" className="skip-link" onClick={(event) => { event.preventDefault(); giveFocus(page(), { still: true }) }}>{t('shell.skip')}</a>,
    place,
  )
}
