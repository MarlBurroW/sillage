import { conversationPath, type PullRequestDetailDto, type PullRequestRef, type ReviewGuideDto } from '@sillage/protocol'
import { ListOrdered, Loader, RefreshCw, SquareArrowOutUpRight } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { agentLabel } from '../../lib/agent-identities'
import { useTranslate } from '../../lib/i18n'
import { useCreatePullReviewGuide } from '../../lib/review-guides'
import { AgentIcon } from '../AgentIcon'
import type { Remarking } from '../RemarkableLines'
import { ReviewLaunchDialog } from '../ReviewLaunchDialog'
import { ReviewSteps } from '../ReviewSteps'
import { Banner, Button, EmptyState, IconButton, buttonClass } from '../ui'
import { Tooltip } from '../ui/Tooltip'

/**
 * A pull request read in the order that matters rather than file by file. Its remarks are those of
 * the files' tab: both leave with the one review the person sends.
 */
export function PullGuide({ pull, refOf, guide, remarking }: {
  pull: PullRequestDetailDto
  refOf: PullRequestRef
  guide: ReviewGuideDto | null
  remarking: Remarking
}) {
  const t = useTranslate()
  const [asking, setAsking] = useState(false)
  const create = useCreatePullReviewGuide(refOf)
  const ask = () => { create.reset(); setAsking(true) }

  return (
    <div className="mx-auto w-full max-w-4xl pb-6 md:px-6" data-review={guide?.id}>
      {guide ? <>
        <div className="flex min-h-11 items-center gap-1 pr-1.5 pl-3 phone:pl-4">
          <span className="flex min-w-0 flex-1 items-center gap-1.5 text-xs text-ink-faint">
            <AgentIcon agent={guide.agent} size={13} />
            <span className="truncate">{agentLabel(guide.agent)}{guide.model ? ` · ${guide.model}` : ''}</span>
          </span>
          {guide.writerId ? (
            <Tooltip label={t('review.session.open')}>
              <Link to={conversationPath({ projectId: pull.projectId, id: guide.writerId })} aria-label={t('review.session.open')}
                className={buttonClass({ variant: 'ghost', size: 'sm', className: 'w-11 px-0 md:w-9 pointer-coarse:w-11' })}><SquareArrowOutUpRight size={14} className="shrink-0" /></Link>
            </Tooltip>
          ) : null}
          {guide.state === 'ready' ? <IconButton size="sm" label={t('review.again')} onClick={ask}><RefreshCw size={14} /></IconButton> : null}
        </div>
        {guide.state === 'writing' ? (
          <p role="status" className="flex items-center gap-2 px-3 py-4 text-sm text-ink-soft phone:px-4 phone:type-15">
            <Loader size={14} className="shrink-0 motion-safe:animate-spin" />
            {t('review.writing')}
          </p>
        ) : null}
        {guide.state === 'failed' ? (
          <div className="flex flex-col items-start gap-3 p-3 phone:px-4">
            <Banner>{guide.error ?? t('review.failed')}</Banner>
            <Button size="sm" variant="secondary" icon={<RefreshCw size={14} />} onClick={ask}>{t('crash.retry')}</Button>
          </div>
        ) : null}
        {guide.state === 'ready' ? (
          <div className="@container border-t border-line">
            <ReviewSteps key={guide.id} guide={guide} stale={guide.head !== pull.head} onAgain={ask} remarking={remarking} />
          </div>
        ) : null}
      </> : pull.projectId ? (
        <EmptyState icon={<ListOrdered size={22} />} title={t('pulls.guide.none')} action={<Button size="sm" onClick={ask}>{t('review.launch.action')}</Button>} />
      ) : (
        <EmptyState icon={<ListOrdered size={22} />} title={t('pulls.guide.noProject', { repo: pull.repo })}
          action={<Link to="/projects/new" className={buttonClass({ variant: 'secondary', size: 'sm' })}>{t('pulls.guide.addProject')}</Link>} />
      )}
      {asking ? (
        <ReviewLaunchDialog projectId={pull.projectId} preferred={guide?.agent ?? null} error={create.error} busy={create.isPending} onClose={() => setAsking(false)}
          onLaunch={(config) => create.mutate({ config, title: t('review.session.title', { title: `#${pull.number} ${pull.title}` }).slice(0, 200) }, { onSuccess: () => setAsking(false) })} />
      ) : null}
    </div>
  )
}
