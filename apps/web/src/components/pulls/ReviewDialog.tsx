import type { PullRequestDetailDto, PullRequestFilesDto, PullRequestRef, PullRequestVerdict } from '@sillage/protocol'
import { CircleCheck, FileDiff, MessageSquare } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { ReviewRemarks } from '../../lib/diff-remarks'
import { useTranslate } from '../../lib/i18n'
import { placeRemarks, reviewBody, sideOf, useReviewPullRequest } from '../../lib/pull-request-inbox'
import { FormDialog } from '../settings/SettingsKit'
import { Banner, ChoiceList } from '../ui'
import { REVIEW_TEXTAREA } from './PullDiscussion'

/** The one place that publishes a review: what was written, and the verdict that goes with it. */
export function ReviewDialog({ pull, refOf, files, remarks, onOpenChange, onSent }: {
  pull: PullRequestDetailDto
  refOf: PullRequestRef
  files: PullRequestFilesDto
  remarks: ReviewRemarks
  onOpenChange: (open: boolean) => void
  onSent: () => void
}) {
  const t = useTranslate()
  const review = useReviewPullRequest(refOf)
  const [message, setMessage] = useState('')
  const [chosen, setChosen] = useState<PullRequestVerdict>('comment')
  const { placed, stray } = useMemo(() => placeRemarks(files.files, remarks), [files, remarks])
  // GitHub refuses a verdict on one's own work.
  const verdict = pull.mine ? 'comment' : chosen
  const body = reviewBody(message, stray)
  const missing = verdict === 'approve' ? null : verdict === 'requestChanges' ? !body : !body && placed.length === 0
  const send = () => review.mutate({
    head: files.head, verdict, body,
    remarks: placed.map(({ path, line, comment }) => ({ path, line: (line.after ?? line.before)!, side: sideOf(line), body: comment })),
  }, { onSuccess: onSent })
  return (
    <FormDialog open onOpenChange={onOpenChange} title={t('pulls.finish')} submitLabel={t(`pulls.send.${verdict}`)} busy={review.isPending} submitDisabled={Boolean(missing)} onSubmit={send}>
      <textarea rows={3} autoFocus value={message} onChange={(event) => setMessage(event.target.value)}
        aria-label={t('pulls.message')} placeholder={t(verdict === 'requestChanges' ? 'pulls.message.required' : 'pulls.message')} className={REVIEW_TEXTAREA} />
      {placed.length + stray.length > 0 ? (
        <ul aria-label={t('pulls.remarks')} className="flex shrink-0 flex-col gap-1.5 text-sm pointer-fine:max-h-48 pointer-fine:overflow-y-auto">
          {[...placed, ...stray].map((remark, index) => (
            <li key={index} className="flex min-w-0 gap-2">
              <code className="max-w-[45%] shrink-0 truncate text-xs leading-5 text-ink-faint" title={remark.path}>{remark.path.split('/').at(-1)}:{remark.line.after ?? remark.line.before}</code>
              <span className="line-clamp-2 min-w-0 break-words">{remark.comment}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {stray.length > 0 ? <Banner tone="caution">{t(stray.length > 1 ? 'pulls.stray.many' : 'pulls.stray.one', { count: stray.length })}</Banner> : null}
      {pull.mine ? null : <ChoiceList label={t('pulls.verdict')} value={verdict} onChange={setChosen} wrapHints options={[
        { value: 'comment', label: t('pulls.choice.comment'), hint: t('pulls.choice.comment.hint'), icon: <MessageSquare size={16} /> },
        { value: 'approve', label: t('pulls.choice.approve'), hint: t('pulls.choice.approve.hint'), icon: <CircleCheck size={16} /> },
        { value: 'requestChanges', label: t('pulls.choice.requestChanges'), hint: t('pulls.choice.requestChanges.hint'), icon: <FileDiff size={16} /> },
      ]} />}
      {review.error ? <Banner>{review.error.message}</Banner> : null}
    </FormDialog>
  )
}
