import { conversationPath, type PullRequestDetailDto, type PullRequestRef } from '@sillage/protocol'
import { ListOrdered, Loader, RefreshCw, SquareArrowOutUpRight } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { agentLabel } from '../../lib/agent-identities'
import { useTranslate } from '../../lib/i18n'
import type { PullPage } from '../../lib/pull-request-page'
import { useCreatePullReviewGuide } from '../../lib/review-guides'
import { AgentIcon } from '../AgentIcon'
import type { Remarking } from '../RemarkableLines'
import { ReviewLaunchDialog } from '../ReviewLaunchDialog'
import { ReviewSteps } from '../ReviewSteps'
import { Button, buttonClass, IconButton, IconLink, PageNotice, PageState, StateTile } from '../ui'

/** The guided review on larger screens. A guide asks for an agent, so nothing starts one but a button. */
export function PullGuidePage({ pull, refOf, guide, guides, remarking }: {
  pull: PullRequestDetailDto
  refOf: PullRequestRef
  guide: PullPage['guide']
  guides: PullPage['guides']
  remarking: Remarking
}) {
  const t = useTranslate()
  const [asking, setAsking] = useState(false)
  const create = useCreatePullReviewGuide(refOf)
  const ask = () => { create.reset(); setAsking(true) }
  const stale = guide?.state === 'ready' && guide.head !== pull.head
  return (
    <div data-review={guide?.id}>
      <PageState query={guides} rows={4} tall failed={t('pulls.guide.loadError')}>
        {guide ? <>
          {stale ? <PageNotice box className="mb-4" action={<Button size="low" variant="secondary" onClick={ask}>{t('review.again')}</Button>}>{t('review.stale')}</PageNotice> : null}
          <div className="mb-1 flex h-9 items-center gap-2 pl-5 text-xs text-ink-soft pointer-coarse:h-11">
            <AgentIcon agent={guide.agent} size={16} />
            <span className="min-w-0 flex-1 truncate">{agentLabel(guide.agent)}{guide.model ? `, ${guide.model}` : ''}</span>
            {guide.writerId ? <IconLink to={conversationPath({ projectId: pull.projectId, id: guide.writerId })} size="sm" label={t('review.session.open')}><SquareArrowOutUpRight size={16} /></IconLink> : null}
            {guide.state === 'ready' && !stale ? <IconButton size="sm" label={t('review.again')} onClick={ask}><RefreshCw size={16} /></IconButton> : null}
          </div>
          {guide.state === 'writing' ? (
            <p role="status" className="desk-card flex min-h-14 items-center gap-3 px-5 text-sm text-ink-soft"><Loader size={16} aria-hidden="true" className="shrink-0 motion-safe:animate-spin" />{t('review.writing')}</p>
          ) : guide.state === 'failed' ? (
            <PageNotice box tone="critical" action={<Button size="low" variant="secondary" onClick={ask}>{t('crash.retry')}</Button>}>{guide.error ?? t('review.failed')}</PageNotice>
          ) : (
            // Said above, once, in the page's own notice.
            <div className="desk-card @container overflow-hidden"><ReviewSteps key={guide.id} guide={guide} stale={false} onAgain={ask} remarking={remarking} /></div>
          )}
        </> : pull.projectId ? (
          <StateTile icon={<ListOrdered size={20} />} title={t('pulls.guide.none')} action={<Button size="sm" onClick={ask}>{t('review.launch.action')}</Button>} />
        ) : (
          <StateTile icon={<ListOrdered size={20} />} title={t('pulls.guide.noProject', { repo: pull.repo })}
            action={<Link to="/projects/new" className={buttonClass({ variant: 'secondary', size: 'sm' })}>{t('pulls.guide.addProject')}</Link>} />
        )}
      </PageState>
      {asking ? (
        <ReviewLaunchDialog projectId={pull.projectId} preferred={guide?.agent ?? null} error={create.error} busy={create.isPending} onClose={() => setAsking(false)}
          onLaunch={(config) => create.mutate({ config, title: t('review.session.title', { title: `#${pull.number} ${pull.title}` }).slice(0, 200) }, { onSuccess: () => setAsking(false) })} />
      ) : null}
    </div>
  )
}
