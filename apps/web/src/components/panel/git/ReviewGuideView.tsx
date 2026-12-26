import { Loader, RefreshCw, SquareArrowOutUpRight, X } from 'lucide-react'
import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { conversationPath, type ConversationDto } from '@sillage/protocol'
import { citationOf, formatCitations } from '../../../lib/code-citations'
import { sendMessage } from '../../../lib/conversations'
import type { DiffLine } from '../../../lib/diff'
import { readRemarks, storeRemarks, withRemark, type ReviewRemarks } from '../../../lib/diff-remarks'
import { useTranslate } from '../../../lib/i18n'
import { guideRemarksKey, requestReview, sumFiles, useReviewGuide, type ConversationGuide } from '../../../lib/review-guides'
import { uuidv4 } from '../../../lib/uuid'
import { Counts, ReviewSteps } from '../../ReviewSteps'
import { Banner, Button, IconButton, buttonClass, cx } from '../../ui'

/**
 * A guided review in place of the repository, like one turn's changes: ordered steps the reader
 * unfolds, with the lines that carry each one. The code comes from Git, never from the guide.
 */
export function ReviewGuideView({ guide, conversation, opener, onClose }: {
  guide: ConversationGuide
  conversation: ConversationDto
  /** First words of the reviewed turn's message. */
  opener: string | null
  onClose: () => void
}) {
  const t = useTranslate()
  const { data: detail } = useReviewGuide(guide.id)
  const { added, removed } = sumFiles(guide.files)
  const owner = conversation.isOwner
  const subject = guide.branch ?? opener
  const again = () => requestReview(guide.target)

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-review={guide.id}>
      <div className="surface flex shrink-0 items-center gap-1 border-b border-line py-1.5 pr-1.5 pl-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold">{t('review.title')}</h2>
          <p className="flex min-w-0 items-center gap-1.5 text-xs text-ink-faint">
            {subject ? <span className={cx('min-w-0 truncate', guide.branch && 'font-mono')} title={guide.base ? t('review.against', { branch: subject, base: guide.base }) : subject}>{subject}</span> : null}
            {subject ? <span aria-hidden="true">·</span> : null}
            <span className="shrink-0">{t(guide.files.length > 1 ? 'changes.files.countMany' : 'changes.files.countOne', { count: guide.files.length })}</span>
            <Counts added={added} removed={removed} />
          </p>
        </div>
        {guide.writerId ? (
          <Link
            to={conversationPath({ projectId: conversation.projectId, id: guide.writerId })}
            aria-label={t('review.session.open')}
            title={t('review.session.open')}
            className={buttonClass({ variant: 'ghost', size: 'sm', className: 'w-11 px-0 md:w-9 pointer-coarse:w-11' })}
          >
            <SquareArrowOutUpRight size={14} />
          </Link>
        ) : null}
        {owner && guide.state === 'ready' ? (
          <IconButton size="sm" label={t('review.again')} onClick={again}><RefreshCw size={14} /></IconButton>
        ) : null}
        <IconButton size="sm" label={t('checkpoint.view.close')} onClick={onClose}><X size={14} /></IconButton>
      </div>

      {guide.state === 'writing' ? (
        <p role="status" className="flex items-center gap-2 px-3 py-4 text-sm text-ink-soft">
          <Loader size={14} className="shrink-0 motion-safe:animate-spin" />
          {t('review.writing')}
        </p>
      ) : null}
      {guide.state === 'failed' ? (
        <div className="flex flex-col items-start gap-3 p-3">
          <Banner>{guide.error ?? t('review.failed')}</Banner>
          {owner ? <Button size="sm" variant="secondary" icon={<RefreshCw size={14} />} onClick={again}>{t('crash.retry')}</Button> : null}
        </div>
      ) : null}
      {guide.state === 'ready' ? (
        <Steps key={guide.id} guide={guide} conversation={conversation} stale={detail?.stale ?? false} />
      ) : null}
    </div>
  )
}

function Steps({ guide, conversation, stale }: { guide: ConversationGuide; conversation: ConversationDto; stale: boolean }) {
  const t = useTranslate()
  const owner = conversation.isOwner
  const [remarks, setRemarks] = useState(() => readRemarks(guideRemarksKey(guide)))
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // One identifier until the send succeeds: a retry after a lost answer must not post twice.
  const attempt = useRef<string | null>(null)
  const count = Object.keys(remarks).length

  const change = (next: ReviewRemarks) => {
    attempt.current = null
    setRemarks(next)
    storeRemarks(guideRemarksKey(guide), next)
  }
  const save = (path: string, line: DiffLine, comment: string) => change(withRemark(remarks, path, line, comment))
  const send = async () => {
    setSending(true)
    setError(null)
    attempt.current ??= uuidv4()
    const order = new Map(guide.files.map((file, index) => [file.path, index]))
    const citations = Object.values(remarks)
      .sort((a, b) => (order.get(a.path) ?? 0) - (order.get(b.path) ?? 0) || (a.line.after ?? a.line.before ?? 0) - (b.line.after ?? b.line.before ?? 0))
      .map(({ path, line, comment }) => ({ ...citationOf(path, [line]), comment }))
    try {
      await sendMessage(conversation.id, attempt.current, [
        t(count > 1 ? 'review.message.many' : 'review.message.one'),
        formatCitations(citations, { on: (ref) => t('citations.message.on', { ref }), before: t('citations.message.before') }),
      ].join('\n\n'))
      change({})
    } catch (err) {
      setError(err instanceof Error ? err.message : t('review.send.error'))
    } finally {
      setSending(false)
    }
  }

  return (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <ReviewSteps guide={guide} stale={stale} onAgain={owner ? () => requestReview(guide.target) : undefined} remarking={{ remarks, save: owner ? save : undefined }} />
      </div>
      <div className="surface flex shrink-0 flex-col gap-2 border-t border-line px-3 py-2">
        {error ? <Banner tone="critical">{error}</Banner> : null}
        <div className="flex min-h-9 items-center gap-2">
          <span className="flex-1 text-xs text-ink-faint tabular-nums">{t('review.progress', { read: guide.read.length, count: guide.steps.length })}</span>
          {owner && count > 0 ? (
            <Button size="sm" busy={sending} onClick={() => void send()}>
              {t(count > 1 ? 'review.send.many' : 'review.send.one', { count })}
            </Button>
          ) : null}
        </div>
      </div>
    </>
  )
}
