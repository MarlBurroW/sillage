import { useState } from 'react'
import { featureSpec, isFeatureId } from '@sillage/protocol'
import type { FeatureProposalItem } from '../../lib/chat-fold'
import { useResolveFeatureProposal } from '../../lib/features'
import { useTranslate } from '../../lib/i18n'
import { FEATURE_ICONS } from '../features/feature-meta'
import { FeatureSetupDialog, useSetupDone } from '../features/FeatureSetup'
import { usePhoneLayout } from '../../lib/viewport'
import { Button } from '../ui'
import { RequestActions, RequestCard, useRequestAnswer } from './RequestCard'

/**
 * An agent offers to turn on a feature the person's profile left out (`propose_feature`, card
 * 285). Only the conversation's owner answers: the switch is theirs. Turned on, what the feature
 * still needs opens at once, as from Settings › Features, and stays one click away on the card.
 * A feature the person asked for is on from the start: the card only says so, with that click.
 */
export function FeatureProposalCard({ conversationId, item, canDecide }: { conversationId: string; item: FeatureProposalItem; canDecide: boolean }) {
  const t = useTranslate()
  const resolve = useResolveFeatureProposal(conversationId)
  const { answer, button, error } = useRequestAnswer<'accepted' | 'declined'>()
  const [setting, setSetting] = useState(false)
  const phone = usePhoneLayout()
  const id = isFeatureId(item.feature) ? item.feature : null
  const setup = id ? featureSpec(id).setup : undefined
  // Read only where it can matter: on the owner's card, until they decline.
  const done = useSetupDone(canDecide && item.status !== 'declined' ? setup : undefined)
  // A feature this version does not know cannot be named, nor switched from here.
  if (!id) return null
  const label = t(`features.${id}`)
  const pending = item.status === 'pending'
  const accept = () => void answer('accepted', async () => {
    await resolve.mutateAsync({ requestId: item.id, outcome: 'accepted' })
    if (setup && done === false) setSetting(true)
  })
  // Said yes to, and still to be set up.
  const toSetUp = item.status === 'accepted' && canDecide && setup && done === false
  return <>
    <RequestCard
      data-feature-proposal={id}
      icon={FEATURE_ICONS[id]}
      title={t(item.asked ? 'features.proposal.titleAsked' : pending ? 'features.proposal.title' : 'features.proposal.titlePast', { feature: label })}
      detail={item.reason ? <p>{item.reason}</p> : null}
      info={t(`features.${id}.hint`)}
      pending={pending}
      canAnswer={canDecide}
      // Asked for, the title already says it is on.
      outcome={item.asked ? null : { label: t(item.status === 'accepted' ? 'features.proposal.status.accepted' : 'request.status.declined'), positive: item.status === 'accepted' }}
      aside={toSetUp && !phone ? <Button size="low" variant="secondary" onClick={() => setSetting(true)} data-feature-proposal-setup>{t('features.setup.todo')}</Button> : undefined}
      error={error}
    >
      {pending && canDecide ? (
        <RequestActions>
          <Button size="sm" {...button('accepted')} onClick={accept} data-feature-proposal-accept>{t('features.proposal.accept')}</Button>
          <Button size="sm" variant="danger" {...button('declined')} onClick={() => void answer('declined', () => resolve.mutateAsync({ requestId: item.id, outcome: 'declined' }))}
            data-feature-proposal-decline>
            {t('request.decline')}
          </Button>
        </RequestActions>
      ) : null}
      {toSetUp && phone ? (
        <RequestActions>
          <Button size="sm" variant="secondary" onClick={() => setSetting(true)} data-feature-proposal-setup>{t('features.setup.todo')}</Button>
        </RequestActions>
      ) : null}
    </RequestCard>
    {setup ? <FeatureSetupDialog setup={setup} title={label} open={setting} onOpenChange={setSetting} /> : null}
  </>
}
