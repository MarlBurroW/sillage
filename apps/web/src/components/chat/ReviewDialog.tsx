import * as Dialog from '@radix-ui/react-dialog'
import { X } from 'lucide-react'
import { useMemo } from 'react'
import { builtinAgentSchema, type ConversationDto, type ReviewTarget } from '@sillage/protocol'
import { useTranslate } from '../../lib/i18n'
import { useCreateReviewGuide } from '../../lib/review-guides'
import { Banner, Button, ChoiceList, IconButton, InfoHint, cx } from '../ui'
import { AccountChoice } from './AccountChoice'
import { ModelChoice, useAgentChoice } from './agent-choice'

/** Who reads the change. Always asked: writing a guide spends quota, so nothing starts one on its own. */
export function ReviewDialog({ source, target, onClose }: { source: ConversationDto; target: ReviewTarget; onClose: () => void }) {
  const t = useTranslate()
  // The conversation's own CLI first: signed in, for sure. Any other may give the second opinion, but
  // not an agent an administrator added, which nothing keeps from writing.
  const agents = useMemo(() => [...builtinAgentSchema.options].sort((a, b) => Number(b === source.agent) - Number(a === source.agent)), [source.agent])
  const choice = useAgentChoice(source, agents, true)
  const create = useCreateReviewGuide(source.id)

  return (
    <Dialog.Root open onOpenChange={(next) => { if (!next) onClose() }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/60 backdrop-blur-[2px]" />
        <Dialog.Content
          aria-describedby={undefined}
          className={cx(
            'surface fixed top-1/2 left-1/2 z-50 max-h-[85dvh] w-[min(28rem,92vw)] -translate-x-1/2 -translate-y-1/2',
            'flex flex-col gap-3 overflow-y-auto rounded-lg border border-line p-4 shadow-pop',
          )}
        >
          <div className="flex items-center gap-1">
            <Dialog.Title className="text-[0.9375rem] font-semibold tracking-tight">{t('review.title')}</Dialog.Title>
            <InfoHint label={t('review.launch.about')}>{t('review.launch.hint')}</InfoHint>
            <span className="flex-1" />
            <Dialog.Close asChild>
              <IconButton label={t('common.close')}><X size={18} /></IconButton>
            </Dialog.Close>
          </div>

          <ChoiceList label={t('review.launch.agent')} value={choice.agent} options={choice.agentOptions} onChange={choice.selectAgent} />
          {choice.blocked ? <Banner>{choice.blocked}</Banner> : null}
          <ModelChoice choice={choice} />
          <AccountChoice config={choice.config} onChange={choice.setConfig} enabled={choice.usable} />

          {create.error ? <Banner tone="critical">{create.error.message}</Banner> : null}
          <div className="mt-1 flex justify-end gap-2">
            <Dialog.Close asChild>
              <Button variant="ghost">{t('dialog.cancel')}</Button>
            </Dialog.Close>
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
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
