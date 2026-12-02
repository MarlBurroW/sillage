import { AppWindow } from 'lucide-react'
import { useState } from 'react'
import type { UserBrowserOfferItem } from '../../lib/chat-fold'
import { useConversation } from '../../lib/conversations'
import { useTranslate } from '../../lib/i18n'
import { useCurrentUser } from '../../lib/session'
import { useDismissBrowserOffer } from '../../lib/user-browser'
import { Badge, Button, cx } from '../ui'
import { InstallBrowserDialog } from '../user-browser/InstallBrowserDialog'

/**
 * The agent offers to act in the user's own browser (`offer_user_browser`). Only the conversation's
 * owner answers: the browser to link is theirs. Linking any browser settles the card for every
 * conversation that waits on one.
 */
export function UserBrowserOfferCard({ conversationId, item }: { conversationId: string; item: UserBrowserOfferItem }) {
  const t = useTranslate()
  const { data: me } = useCurrentUser()
  const { data: conversation } = useConversation(conversationId)
  const dismiss = useDismissBrowserOffer(conversationId)
  const [installing, setInstalling] = useState(false)
  const pending = item.status === 'pending'
  const owner = me !== undefined && me !== null && conversation?.userId === me.id

  return (
    <div className={cx('rounded-lg border p-3', pending ? 'border-accent bg-accent-wash/40 shadow-card' : 'border-line bg-surface/60')} data-user-browser-offer>
      <div className="flex items-start gap-2.5">
        <AppWindow size={16} className="mt-0.5 shrink-0 text-accent" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">{t(pending ? 'userBrowser.offer.title' : 'userBrowser.offer.titlePast')}</p>
          {item.purpose ? <p className="mt-0.5 text-xs text-ink-soft">{item.purpose}</p> : null}
          {item.status === 'linked' && item.label ? <p className="mt-0.5 text-xs text-ink-faint">{t('userBrowser.offer.linked', { label: item.label })}</p> : null}
        </div>
        {pending ? null : (
          <Badge tone={item.status === 'linked' ? 'positive' : 'neutral'}>
            {t(item.status === 'linked' ? 'userBrowser.offer.status.linked' : 'userBrowser.offer.status.dismissed')}
          </Badge>
        )}
      </div>
      {pending && owner ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={() => setInstalling(true)} data-user-browser-offer-install>{t('userBrowser.offer.install')}</Button>
          <Button size="sm" variant="ghost" busy={dismiss.isPending} onClick={() => dismiss.mutate(item.id)}>{t('userBrowser.offer.dismiss')}</Button>
        </div>
      ) : pending ? (
        <p className="mt-2 text-xs text-ink-faint">{t('userBrowser.offer.ownerOnly')}</p>
      ) : null}
      <InstallBrowserDialog open={installing} onOpenChange={setInstalling} />
    </div>
  )
}
