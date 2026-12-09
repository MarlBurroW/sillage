import { AppWindow } from 'lucide-react'
import { useState } from 'react'
import type { UserBrowserOfferItem } from '../../lib/chat-fold'
import { useTranslate } from '../../lib/i18n'
import { useDismissBrowserOffer } from '../../lib/user-browser'
import { Button } from '../ui'
import { InstallBrowserDialog } from '../user-browser/InstallBrowserDialog'
import { RequestActions, RequestCard, useRequestAnswer } from './RequestCard'

/**
 * The agent offers to act in the user's own browser (`offer_user_browser`). Only the conversation's
 * owner answers: the browser to link is theirs. Linking any browser settles the card for every
 * conversation that waits on one.
 */
export function UserBrowserOfferCard({ conversationId, item, canDecide }: { conversationId: string; item: UserBrowserOfferItem; canDecide: boolean }) {
  const t = useTranslate()
  const dismiss = useDismissBrowserOffer(conversationId)
  const { answer, button, error } = useRequestAnswer<'dismissed'>()
  const [installing, setInstalling] = useState(false)
  const pending = item.status === 'pending'

  return (
    <RequestCard
      data-user-browser-offer
      icon={AppWindow}
      title={t(pending ? 'userBrowser.offer.title' : 'userBrowser.offer.titlePast')}
      detail={<>
        {item.purpose ? <p>{item.purpose}</p> : null}
        {item.status === 'linked' && item.label ? <p className="text-ink-faint">{t('userBrowser.offer.linked', { label: item.label })}</p> : null}
      </>}
      pending={pending}
      canAnswer={canDecide}
      outcome={{ label: t(item.status === 'linked' ? 'userBrowser.offer.status.linked' : 'request.status.declined'), positive: item.status === 'linked' }}
      error={error}
    >
      {pending && canDecide ? (
        <RequestActions>
          <Button size="sm" onClick={() => setInstalling(true)} data-user-browser-offer-install>{t('userBrowser.offer.install')}</Button>
          <Button size="sm" variant="danger" {...button('dismissed')} onClick={() => void answer('dismissed', () => dismiss.mutateAsync(item.id))}>{t('request.decline')}</Button>
        </RequestActions>
      ) : null}
      <InstallBrowserDialog open={installing} onOpenChange={setInstalling} />
    </RequestCard>
  )
}
