import { LogIn } from 'lucide-react'
import type { BrowserSigninItem } from '../../lib/chat-fold'
import { useResolveBrowserSignin } from '../../lib/browsers'
import { useTranslate } from '../../lib/i18n'
import { showBrowser } from '../../lib/panel'
import { Button } from '../ui'
import { RequestActions, RequestCard, useRequestAnswer } from './RequestCard'

/**
 * The agent asks the user to sign in to a site in its browser (`request_browser_signin`, card
 * #234): the page is open there; the card takes the user to it, then tells the agent they are done.
 * Only the conversation's owner answers, as for its other questions.
 */
export function BrowserSigninCard({ conversationId, item, canDecide }: { conversationId: string; item: BrowserSigninItem; canDecide: boolean }) {
  const t = useTranslate()
  const resolve = useResolveBrowserSignin(conversationId)
  const { answer, button, error } = useRequestAnswer<'done' | 'dismissed'>()
  const pending = item.status === 'pending'

  return (
    <RequestCard
      data-browser-signin
      icon={LogIn}
      title={t(pending ? 'browser.signin.title' : 'browser.signin.titlePast', { site: item.site })}
      detail={item.reason}
      pending={pending}
      canAnswer={canDecide}
      outcome={{ label: t(item.status === 'done' ? 'browser.signin.status.done' : 'request.status.declined'), positive: item.status === 'done' }}
      error={error}
    >
      {pending && canDecide ? (
        <RequestActions>
          {/* The two steps in the order they are taken: open the page, then say it is done. */}
          <Button size="sm" onClick={() => showBrowser()} data-browser-signin-open>{t('browser.signin.open')}</Button>
          <Button size="sm" variant="secondary" {...button('done')} onClick={() => void answer('done', () => resolve.mutateAsync({ requestId: item.id, outcome: 'done' }))} data-browser-signin-done>{t('browser.signin.done')}</Button>
          <Button size="sm" variant="danger" {...button('dismissed')} onClick={() => void answer('dismissed', () => resolve.mutateAsync({ requestId: item.id, outcome: 'dismissed' }))}>{t('request.decline')}</Button>
        </RequestActions>
      ) : null}
    </RequestCard>
  )
}
