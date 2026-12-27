import type { ComponentPropsWithRef } from 'react'
import { usePhoneLayout } from '../lib/viewport'
import { LanguageSwitch } from './LanguageSwitch'
import { Screen, ScreenHeader, ScrollArea } from './ui'

/**
 * A page before any session, on its own in the window: signing in, handing a link to the browser.
 * No shell around it, so it brings its own layer, and the language choice nothing else offers yet.
 * The document never scrolls (index.css): this does, for short screens and landscape phones.
 */
export function EntryPage({ children, ...props }: Omit<ComponentPropsWithRef<'div'>, 'className'>) {
  const phone = usePhoneLayout()
  const language = <LanguageSwitch compact plain />
  if (phone) return (
    <div {...props} className="app-layer bg-canvas text-ink">
      <Screen>
        <ScreenHeader title={null} actions={language} />
        <ScrollArea contentClassName="entry-page">{children}</ScrollArea>
      </Screen>
    </div>
  )
  return (
    <div {...props} className="app-layer overflow-y-auto bg-canvas text-ink">
      <div className="flex min-h-full flex-col">
        <div className="flex justify-end px-4 pt-[calc(0.75rem+var(--sg-safe-top))] md:px-6">{language}</div>
        {children}
      </div>
    </div>
  )
}
