import type { ConversationDto, ConversationReviewTarget } from '@sillage/protocol'
import { useTranslate } from '../../lib/i18n'
import { useCreateReviewGuide } from '../../lib/review-guides'
import { ReviewLaunchDialog } from '../ReviewLaunchDialog'

/** A review of a conversation's own work, offered first to its CLI: signed in, for sure. */
export function ReviewDialog({ source, target, onClose }: { source: ConversationDto; target: ConversationReviewTarget; onClose: () => void }) {
  const t = useTranslate()
  const create = useCreateReviewGuide(source.id)
  return (
    <ReviewLaunchDialog projectId={source.projectId} preferred={source.agent} error={create.error} busy={create.isPending} onClose={onClose}
      onLaunch={(config) => create.mutate({ target, config, title: t('review.session.title', { title: source.title }).slice(0, 200) }, { onSuccess: onClose })} />
  )
}
