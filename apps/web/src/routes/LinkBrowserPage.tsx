import { ExternalLink, Loader2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { USER_BROWSER_STORE_URL } from '@sillage/protocol'
import { EntryPage } from '../components/EntryPage'
import { Logo } from '../components/Logo'
import { buttonClass } from '../components/ui'
import { useTranslate } from '../lib/i18n'
import { extensionLinkPage, useExtensionHere } from '../lib/user-browser'

/**
 * Hands a link ticket to the extension of the browser showing this page, without a session: the
 * Desktop app opens it in the user's own browser, which Sillage does not know. The ticket rides in
 * the fragment, which no server receives, and leaves the address bar at once. Without the
 * extension the page offers the store and goes on by itself once it is installed.
 */
export function LinkBrowserPage() {
  const t = useTranslate()
  const [ticket] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get('ticket'))
  useEffect(() => {
    if (window.location.hash) history.replaceState(null, '', window.location.pathname)
  }, [])
  const here = useExtensionHere(Boolean(ticket), true)
  useEffect(() => {
    if (ticket && here.data) window.location.replace(extensionLinkPage({ instance: window.location.origin, ticket }))
  }, [ticket, here.data])

  return (
    <EntryPage data-link-browser="">
      <main className="flex flex-1 items-center justify-center px-6 pt-6 pb-10">
        <div className="flex w-full max-w-[24rem] flex-col gap-5">
          <header className="flex items-center gap-3.5">
            <Logo size={40} className="shrink-0 text-accent" />
            <h1 className="text-xl leading-tight font-semibold tracking-tight">
              {t(ticket ? 'linkBrowser.title' : 'linkBrowser.missingTitle')}
            </h1>
          </header>
          {!ticket ? (
            <p className="text-sm text-ink-soft">{t('linkBrowser.missingText')}</p>
          ) : here.data ? (
            <p className="flex items-center gap-2 text-sm text-ink-soft">
              <Loader2 size={16} className="shrink-0 motion-safe:animate-spin" />
              {t('linkBrowser.opening')}
            </p>
          ) : here.data === false ? (
            <>
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span>{t('userBrowser.install.store')}</span>
                <a href={USER_BROWSER_STORE_URL} target="_blank" rel="noreferrer" className={buttonClass({ size: 'sm' })} data-link-browser-store>
                  <ExternalLink size={14} />
                  {t('userBrowser.install.storeButton')}
                </a>
              </div>
              <p className="flex items-center gap-2 text-sm text-ink-soft">
                <Loader2 size={16} className="shrink-0 motion-safe:animate-spin" />
                {t('linkBrowser.waiting')}
              </p>
            </>
          ) : null}
        </div>
      </main>
    </EntryPage>
  )
}
