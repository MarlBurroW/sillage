import { KeyRound } from 'lucide-react'
import type { BrowserSigninItem } from '../../lib/chat-fold'
import { useResolveBrowserSignin } from '../../lib/browsers'
import { useConversation } from '../../lib/conversations'
import { useTranslate } from '../../lib/i18n'
import { showBrowser } from '../../lib/panel'
import { useCurrentUser } from '../../lib/session'
import { Badge, Button, cx } from '../ui'

/**
 * The agent asks the user to sign in to a site in its browser (`request_browser_signin`, card
 * #234): the page is open there; the card takes the user to it, then tells the agent they are done.
 * Only the conversation's owner answers, as for its other questions.
 */
export function BrowserSigninCard({ conversationId, item }: { conversationId: string; item: BrowserSigninItem }) {
  const t = useTranslate()
  const { data: me } = useCurrentUser()
  const { data: conversation } = useConversation(conversationId)
  const resolve = useResolveBrowserSignin(conversationId)
  const pending = item.status === 'pending'
  const owner = me !== undefined && me !== null && conversation?.userId === me.id

  return (
    <div className={cx('rounded-lg border p-3', pending ? 'border-accent bg-accent-wash/40 shadow-card' : 'border-line bg-surface/60')} data-browser-signin>
      <div className="flex items-start gap-2.5">
        <KeyRound size={16} className="mt-0.5 shrink-0 text-accent" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">{t(pending ? 'browser.signin.title' : 'browser.signin.titlePast', { site: item.site })}</p>
          {item.reason ? <p className="mt-0.5 text-xs text-ink-soft">{item.reason}</p> : null}
        </div>
        {pending ? null : <Badge tone={item.status === 'done' ? 'positive' : 'neutral'}>{t(item.status === 'done' ? 'browser.signin.status.done' : 'browser.signin.status.dismissed')}</Badge>}
      </div>
      {pending && owner ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button size="sm" variant="secondary" onClick={() => showBrowser()} data-browser-signin-open>{t('browser.signin.open')}</Button>
          <Button size="sm" busy={resolve.isPending && resolve.variables?.outcome === 'done'} onClick={() => resolve.mutate({ requestId: item.id, outcome: 'done' })} data-browser-signin-done>{t('browser.signin.done')}</Button>
          <Button size="sm" variant="ghost" busy={resolve.isPending && resolve.variables?.outcome === 'dismissed'} onClick={() => resolve.mutate({ requestId: item.id, outcome: 'dismissed' })}>{t('browser.signin.dismiss')}</Button>
        </div>
      ) : pending ? (
        <p className="mt-2 text-xs text-ink-faint">{t('browser.signin.ownerOnly')}</p>
      ) : null}
    </div>
  )
}
