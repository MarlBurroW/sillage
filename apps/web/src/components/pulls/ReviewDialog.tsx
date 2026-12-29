import type { PullRequestDetailDto, PullRequestFilesDto, PullRequestRef, PullRequestVerdict } from '@sillage/protocol'
import { CircleCheck, FileDiff, MessageSquare } from 'lucide-react'
import { useMemo } from 'react'
import { useCarriedState } from '../../lib/carried-state'
import type { ReviewRemarks } from '../../lib/diff-remarks'
import { useTranslate } from '../../lib/i18n'
import { placeRemarks, reviewBody, sideOf, useReviewPullRequest } from '../../lib/pull-request-inbox'
import { returnPublishes, usePhoneLayout } from '../../lib/viewport'
import { FormDialog } from '../settings/SettingsKit'
import { Banner, ChoiceList, Count, CutText, FieldLabel, TextArea } from '../ui'

/** Written out on a phone, where `TextArea` takes nothing but the classes of its place. */
export const PHONE_TEXTAREA = 'block w-full resize-y rounded-md border border-line-strong bg-canvas px-3 py-2 text-base text-ink placeholder:text-ink-faint focus-visible:outline-2 focus-visible:outline-accent md:text-sm'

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
  const phone = usePhoneLayout()
  const review = useReviewPullRequest(refOf)
  const [message, setMessage] = useCarriedState(`review.message:${pull.url}`, '')
  const [chosen, setChosen] = useCarriedState<PullRequestVerdict>(`review.verdict:${pull.url}`, 'comment')
  const { placed, stray } = useMemo(() => placeRemarks(files.files, remarks), [files, remarks])
  const all = [...placed, ...stray]
  // GitHub refuses a verdict on one's own work.
  const verdict = pull.mine ? 'comment' : chosen
  const body = reviewBody(message, stray)
  const missing = verdict === 'approve' ? false : verdict === 'requestChanges' ? !body : !body && placed.length === 0
  const send = () => {
    if (missing || review.isPending) return
    review.mutate({
      head: files.head, verdict, body,
      remarks: placed.map(({ path, line, comment }) => ({ path, line: (line.after ?? line.before)!, side: sideOf(line), body: comment })),
    }, { onSuccess: onSent })
  }
  const verdicts = pull.mine ? null : <ChoiceList label={t('pulls.verdict')} value={verdict} onChange={setChosen} wrapHints options={[
    { value: 'comment', label: t('pulls.choice.comment'), hint: t('pulls.choice.comment.hint'), icon: <MessageSquare size={16} /> },
    { value: 'approve', label: t('pulls.choice.approve'), hint: t('pulls.choice.approve.hint'), icon: <CircleCheck size={16} /> },
    { value: 'requestChanges', label: t('pulls.choice.requestChanges'), hint: t('pulls.choice.requestChanges.hint'), icon: <FileDiff size={16} /> },
  ]} />
  const strayed = stray.length > 0 ? <Banner tone="caution">{t(stray.length > 1 ? 'pulls.stray.many' : 'pulls.stray.one', { count: stray.length })}</Banner> : null
  return (
    <FormDialog open onOpenChange={onOpenChange} title={t('pulls.finish')} submitLabel={t(`pulls.send.${verdict}`)} busy={review.isPending}
      submitDisabled={phone && missing} missing={!phone && missing && { text: t(verdict === 'requestChanges' ? 'pulls.missing.changes' : 'pulls.missing.message'), field: 'pull-review' }} onSubmit={send}>
      {/* Read at once by others: Enter only makes a new line, ⌘ Enter sends. */}
      <div>
        {phone ? null : <FieldLabel htmlFor="pull-review" optional={verdict === 'requestChanges' ? undefined : t('pulls.optional')}>{t(verdict === 'requestChanges' ? 'pulls.message.required' : 'pulls.message.label')}</FieldLabel>}
        <TextArea id="pull-review" rows={3} autoFocus value={message} onChange={(event) => setMessage(event.target.value)}
          onKeyDown={phone ? undefined : (event) => { if (returnPublishes(event)) { event.preventDefault(); send() } }}
          aria-label={phone ? t('pulls.message') : undefined} placeholder={phone ? t(verdict === 'requestChanges' ? 'pulls.message.required' : 'pulls.message') : undefined} phoneClassName={PHONE_TEXTAREA} />
      </div>
      {all.length === 0 ? null : phone ? (
        <ul aria-label={t('pulls.remarks')} className="flex shrink-0 flex-col gap-1.5 text-sm pointer-fine:max-h-48 pointer-fine:overflow-y-auto">
          {all.map((remark, index) => (
            <li key={index} className="flex min-w-0 gap-2">
              <code className="max-w-[45%] shrink-0 truncate text-xs leading-5 text-ink-faint" title={remark.path}>{remark.path.split('/').at(-1)}:{remark.line.after ?? remark.line.before}</code>
              <span className="line-clamp-2 min-w-0 break-words">{remark.comment}</span>
            </li>
          ))}
        </ul>
      ) : (
        <section aria-label={t('pulls.remarks')} className="shrink-0">
          <h3 className="desk-label flex items-center gap-2">{t('pulls.remarks')}<Count>{all.length}</Count></h3>
          <ul className="flex max-h-48 flex-col gap-3 overflow-y-auto [scrollbar-width:thin]">
            {all.map((remark, index) => (
              <li key={index} className="min-w-0">
                <CutText className="block font-mono text-11 text-ink-faint" text={`${remark.path}:${remark.line.after ?? remark.line.before}`} />
                <p className="text-13 break-words whitespace-pre-line text-ink">{remark.comment}</p>
              </li>
            ))}
          </ul>
        </section>
      )}
      {strayed}
      {verdicts}
      {review.error ? <Banner>{review.error.message}</Banner> : null}
    </FormDialog>
  )
}
