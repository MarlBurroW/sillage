import { useMemo } from 'react'
import { agentKindSchema, type ConversationDto, type ReviewTarget } from '@sillage/protocol'
import { useTranslate } from '../../lib/i18n'
import { useCreateReviewGuide } from '../../lib/review-guides'
import { Banner, Button, ChoiceList } from '../ui'
import * as Sheet from '../ui/Sheet'
import { AccountChoice } from './AccountChoice'
import { ModelChoice, useAgentChoice } from './agent-choice'

/** Who reads the change. Always asked: writing a guide spends quota, so nothing starts one on its own. */
export function ReviewDialog({ source, target, onClose }: { source: ConversationDto; target: ReviewTarget; onClose: () => void }) {
  const t = useTranslate()
  // The conversation's own CLI first: signed in, for sure. Any other may give the second opinion.
  const agents = useMemo(() => [source.agent, ...agentKindSchema.options.filter((agent) => agent !== source.agent)], [source.agent])
  const choice = useAgentChoice(source, agents, true)
  const create = useCreateReviewGuide(source.id)

  return (
    <Sheet.Root open onOpenChange={(next) => { if (!next) onClose() }}>
      <Sheet.Content width="28rem">
        <Sheet.Header title={t('review.title')} hint={t('review.launch.hint')} />
        <Sheet.Body className="flex flex-col gap-3">
          <ChoiceList label={t('review.launch.agent')} value={choice.agent} options={choice.agentOptions} onChange={choice.selectAgent} />
          {choice.blocked ? <Banner>{choice.blocked}</Banner> : null}
          <ModelChoice choice={choice} />
          <AccountChoice config={choice.config} onChange={choice.setConfig} enabled={choice.usable} />

          {create.error ? <Banner tone="critical">{create.error.message}</Banner> : null}
        </Sheet.Body>
        <Sheet.Footer>
          <Sheet.Close asChild>
            <Button variant="ghost">{t('dialog.cancel')}</Button>
          </Sheet.Close>
          <Button
            variant="primary"
            busy={create.isPending}
            disabled={choice.blocked !== null}
            onClick={() => create.mutate(
              { target, config: choice.launchConfig, title: t('review.session.title', { title: source.title }).slice(0, 200) },
              { onSuccess: onClose },
            )}
          >
            {t('review.launch.action')}
          </Button>
        </Sheet.Footer>
      </Sheet.Content>
    </Sheet.Root>
  )
}
