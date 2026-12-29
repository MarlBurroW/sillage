import { ArrowLeft, ListChecks, Loader, RefreshCw, SquareArrowOutUpRight } from 'lucide-react'
import { useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { conversationPath, type ConversationDto } from '@sillage/protocol'
import { agentLabel } from '../../../lib/agent-identities'
import { citationOf, formatCitations } from '../../../lib/code-citations'
import { sendMessage } from '../../../lib/conversations'
import type { DiffLine } from '../../../lib/diff'
import { readRemarks, storeRemarks, withRemark, type ReviewRemarks } from '../../../lib/diff-remarks'
import { useTranslate } from '../../../lib/i18n'
import { guideRemarksKey, requestReview, sumFiles, useReviewGuide, type ConversationGuide } from '../../../lib/review-guides'
import { useScrollMemory } from '../../../lib/scroll-memory'
import { uuidv4 } from '../../../lib/uuid'
import { AgentIcon } from '../../AgentIcon'
import { PanelPage, usePhonePanel } from '../../phone/PanelPage'
import { Counts, ReviewSteps } from '../../ReviewSteps'
import { Banner, Button, IconButton, IconLink, PageNotice, PageStrip, ScreenButton, StateTile, StripSpace, Tooltip, cx } from '../../ui'
import { Changed } from '../ToolLine'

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
  const phone = usePhonePanel() !== null
  const navigate = useNavigate()
  const count = t(guide.files.length > 1 ? 'changes.files.countMany' : 'changes.files.countOne', { count: guide.files.length })
  const compared = subject ? (guide.base ? t('review.against', { branch: subject, base: guide.base }) : subject) : undefined
  const writer = guide.writerId ? conversationPath({ projectId: conversation.projectId, id: guide.writerId }) : null
  const steps = guide.state === 'ready' ? <Steps key={guide.id} guide={guide} conversation={conversation} stale={detail?.stale ?? false} /> : null

  if (!phone) return (
    <PanelPage title={t('review.title')}>
      <div className="flex min-h-0 flex-1 flex-col" data-review={guide.id}>
        <PageStrip label={t('review.title')} className="git-strip">
          <IconButton size="sm" label={t('checkpoint.view.close')} onClick={onClose}><ArrowLeft size={16} /></IconButton>
          <Tooltip label={agentLabel(guide.agent) + (guide.model ? `, ${guide.model}` : '')}><span className="ml-1 flex shrink-0"><AgentIcon agent={guide.agent} size={16} /></span></Tooltip>
          {subject ? <span className={cx('git-about', guide.branch && 'font-mono')} title={compared}>{subject}</span> : null}
          <span className="ml-1 flex shrink-0 items-center gap-2 text-xs text-ink-faint tabular-nums">{count}<Changed added={added} removed={removed} /></span>
          <StripSpace />
          {writer ? <IconLink to={writer} size="sm" label={t('review.session.open')}><SquareArrowOutUpRight size={16} /></IconLink> : null}
          {owner && guide.state === 'ready' ? <IconButton size="sm" label={t('review.again')} onClick={again}><RefreshCw size={16} /></IconButton> : null}
        </PageStrip>
        {guide.state === 'writing' ? <div role="status"><StateTile icon={<Loader size={22} className="motion-safe:animate-spin" />} title={t('review.writing')} /></div> : null}
        {guide.state === 'failed' ? (
          <StateTile icon={<ListChecks size={22} />} title={t('review.failed')} text={guide.error ?? undefined} alert
            action={owner ? <Button size="sm" variant="secondary" icon={<RefreshCw size={16} />} onClick={again}>{t('crash.retry')}</Button> : undefined} />
        ) : null}
        {steps}
      </div>
    </PanelPage>
  )

  return (
    <PanelPage title={t('review.title')} detail={<>
      {subject ? <span className={cx('min-w-0 truncate', guide.branch && 'font-mono')} title={compared}>{subject}</span> : null}
      {subject ? <span aria-hidden="true">·</span> : null}
      <span className="shrink-0">{count}</span>
      <Counts added={added} removed={removed} />
    </>} actions={<>
      {owner && guide.state === 'ready' ? <ScreenButton label={t('review.again')} onClick={again}><RefreshCw aria-hidden /></ScreenButton> : null}
      {writer ? <ScreenButton label={t('review.session.open')} onClick={() => navigate(writer)}><SquareArrowOutUpRight aria-hidden /></ScreenButton> : null}
    </>}>
    <div className="flex min-h-0 flex-1 flex-col" data-review={guide.id}>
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
      {steps}
    </div>
    </PanelPage>
  )
}

/** What is being written on a line, by guide: the panel shows another tool, and it is found again. */
const drafts = new Map<string, Map<string, string>>()
const draftsOf = (guideId: string) => {
  let own = drafts.get(guideId)
  if (!own) drafts.set(guideId, own = new Map())
  return own
}

function Steps({ guide, conversation, stale }: { guide: ConversationGuide; conversation: ConversationDto; stale: boolean }) {
  const t = useTranslate()
  const phone = usePhonePanel() !== null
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

  const progress = t('review.progress', { read: guide.read.length, count: guide.steps.length })
  const sendLabel = t(count > 1 ? 'review.send.many' : 'review.send.one', { count })
  const pane = useRef<HTMLDivElement>(null)
  useScrollMemory(pane, `review ${guide.id}`, 'always')
  const steps = <ReviewSteps guide={guide} stale={stale} onAgain={owner ? () => requestReview(guide.target) : undefined} remarking={{ remarks, save: owner ? save : undefined, drafts: draftsOf(guide.id) }} />

  if (!phone) return (
    <>
      <div ref={pane} className="tool-scroll @container">{steps}</div>
      {error ? <PageNotice tone="critical" action={<Button size="low" variant="secondary" onClick={() => void send()}>{t('crash.retry')}</Button>}>{error}</PageNotice> : null}
      <div className="tool-foot">
        <span className="flex-1 text-xs text-ink-faint tabular-nums">{progress}</span>
        {owner && count > 0 ? <Button size="sm" busy={sending} onClick={() => void send()}>{sendLabel}</Button> : null}
      </div>
    </>
  )

  return (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto">{steps}</div>
      <div className="surface flex shrink-0 flex-col gap-2 border-t border-line px-3 py-2">
        {error ? <Banner tone="critical">{error}</Banner> : null}
        <div className="flex min-h-9 items-center gap-2">
          <span className="flex-1 text-xs text-ink-faint tabular-nums">{progress}</span>
          {owner && count > 0 ? (
            <Button size="sm" busy={sending} onClick={() => void send()}>
              {sendLabel}
            </Button>
          ) : null}
        </div>
      </div>
    </>
  )
}
