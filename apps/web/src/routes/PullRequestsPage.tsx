import { conversationPath, type MergePullRequestResult, type PullRequestDetailDto, type PullRequestRef } from '@sillage/protocol'
import { CloudOff, Ellipsis, ExternalLink, GitMerge, GitPullRequest, MessageSquare, RotateCw, SquareKanban } from 'lucide-react'
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { NumberTitle } from '../components/phone/NumberTitle'
import { PhoneScreen } from '../components/phone/PhoneScreen'
import { SearchField } from '../components/phone/SearchField'
import { PullDesk } from '../components/pulls/PullDesk'
import { PullDiscussion } from '../components/pulls/PullDiscussion'
import { PullFiles, useSaidOnLines } from '../components/pulls/PullFiles'
import { PullGuide } from '../components/pulls/PullGuide'
import { PullHandoff } from '../components/pulls/PullHandoff'
import { PullLinks } from '../components/pulls/PullLinks'
import { GitHubNeeded, PullList } from '../components/pulls/PullList'
import { PullsDesk } from '../components/pulls/PullsDesk'
import { ReviewDialog } from '../components/pulls/ReviewDialog'
import { Badge, Banner, Button, ConfirmDialog, EmptyState, Menu, MenuItem, ScreenButton, Tabs, cx } from '../components/ui'
import { LoadError, LoadingStatus, Skeleton } from '../components/ui/Loading'
import { Tooltip } from '../components/ui/Tooltip'
import { ApiRequestError } from '../lib/api'
import { useCarriedState } from '../lib/carried-state'
import { useTranslate } from '../lib/i18n'
import { usePastBar } from '../lib/past-bar'
import { pullRefOf, remarksKeyOf, useMergePullRequest, useOpenPullRequests, usePullLists, usePullTab, useRefreshPullRequests } from '../lib/pull-request-inbox'
import { usePullPage } from '../lib/pull-request-page'
import { usePhoneLayout } from '../lib/viewport'

/** The list as a page: a project's, or the whole space's. */
export function PullRequestsPage() {
  const { projectId = null } = useParams()
  const key = projectId ?? ''
  return usePhoneLayout() ? <PhonePulls key={key} projectId={projectId} /> : <PullsDesk key={key} projectId={projectId} />
}

/** On a phone the search opens the list and leaves with it, and pulling it asks GitHub again. */
function PhonePulls({ projectId }: { projectId: string | null }) {
  const t = useTranslate()
  const { pathname } = useLocation()
  const [query, setQuery] = useCarriedState('pulls.query', '')
  const [tab] = usePullTab(projectId)
  const { lists } = usePullLists(projectId, tab)
  const refresh = useRefreshPullRequests()
  const repo = projectId ? lists?.repo : null
  return (
    <PhoneScreen title={t('pulls.title')} detail={repo ? <span className="truncate font-mono">{repo}</span> : undefined} tabs memory={`${pathname}?${tab}`}
      onRefresh={() => refresh.mutateAsync()} actions={repo ? <GitHubLink url={`https://github.com/${repo}/pulls`} /> : undefined}>
      {lists?.connected && (!projectId || repo) ? <div className="px-4 pb-3"><SearchField label={t('pulls.search')} value={query} onChange={setQuery} /></div> : null}
      <PullList projectId={projectId} query={query} />
    </PhoneScreen>
  )
}

function GitHubLink({ url }: { url: string }) {
  const t = useTranslate()
  return (
    <Tooltip label={t('pulls.github')}>
      <a href={url} target="_blank" rel="noreferrer" aria-label={t('pulls.github')} className="screen-bar-button"><ExternalLink size={16} className="shrink-0" /></a>
    </Tooltip>
  )
}

/** One pull request, in its own space or in a project's. */
export function PullRequestPage() {
  const { projectId = null, owner, name, number } = useParams()
  return usePhoneLayout()
    ? <PhonePull projectId={projectId} repo={owner ? `${owner}/${name}` : null} number={number} />
    : <PullDesk projectId={projectId} repo={owner ? `${owner}/${name}` : null} number={number} />
}

function PhonePull({ projectId, repo, number }: { projectId: string | null; repo: string | null; number: string | undefined }) {
  // A project's address carries the number alone: the repository is the project's.
  const { data: list, error, refetch } = useOpenPullRequests(projectId, projectId !== null)
  const ref = pullRefOf(projectId ? list?.repo : repo, number)
  if (projectId && !list) return <Frame number={number}>{error ? <LoadError layout="page" retry={refetch} /> : <Loading />}</Frame>
  if (!ref) return <Frame number={number}><NotFound /></Frame>
  // Keyed: drafts, tab and open files belong to one pull request.
  return <PullRequest key={remarksKeyOf(ref)} refOf={ref} projectId={projectId} />
}

function NotFound() {
  const t = useTranslate()
  return <EmptyState alone icon={<GitPullRequest size={22} />} title={t('error.pull_requests_not_found')} />
}

function Loading() {
  const t = useTranslate()
  return <LoadingStatus label={t('pulls.loading')} className="mx-auto w-full max-w-3xl p-6 phone:px-4 phone:pt-4"><Skeleton className="mb-4 h-4 w-3/4" /><Skeleton className="mb-2 h-3" /><Skeleton className="h-3 w-5/6" /></LoadingStatus>
}

interface FrameProps {
  number: string | number | undefined
  /** Known once GitHub has answered. */
  title?: string
  /** Where the project does not say it. */
  repo?: string
  subtitle?: ReactNode
  actions?: ReactNode
  children: ReactNode
  footer?: ReactNode
  /** The place to come back to, where each tab has its own. */
  memory?: string
  /** The height the footer covers of the end of the page. */
  float?: number
}

/**
 * The bar carries the number, with the tabs under it: a title takes lines of its own, so it
 * opens the page, and comes up beside the number as it leaves.
 */
function Frame({ number, title, repo, subtitle, actions, children, footer, memory, float }: FrameProps) {
  const { ref, past } = usePastBar()
  const refresh = useRefreshPullRequests()
  return (
    <PhoneScreen title={<NumberTitle number={number} title={title} past={past && Boolean(title)} />} detail={repo ? <span className="truncate">{repo}</span> : undefined}
      actions={actions} tabs memory={memory} onRefresh={() => refresh.mutateAsync()} over={footer}
      style={footer ? { '--screen-float': `${float}px` } as CSSProperties : undefined}>
      {title ? (
        <header className="px-4 pt-1.5 pb-3">
          <h2 ref={ref} data-selectable className="type-22 leading-[1.25] font-bold tracking-[-0.015em] text-ink [overflow-wrap:anywhere]">{title}</h2>
          {subtitle}
        </header>
      ) : null}
      {children}
    </PhoneScreen>
  )
}

function PullRequest({ refOf, projectId }: { refOf: PullRequestRef; projectId: string | null }) {
  const t = useTranslate()
  const page = usePullPage(refOf)
  const { detail, pull, files, session, guides, guide, part, setPart, open, toggleFile, openFile, remarks, count, saveRemark, finishing, setFinishing, sent, active, reviews, merges } = page
  const said = useSaidOnLines(pull?.entries, refOf)
  const [linking, setLinking] = useState(false)
  // A file asked for from the discussion: the tab must have painted before it can be scrolled to.
  const [target, setTarget] = useState<string | null>(null)
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!target || !files.data) return
    panel.current?.querySelector(`[data-pull-file="${CSS.escape(target)}"]`)?.scrollIntoView({ block: 'start' })
    setTarget(null)
  }, [target, files.data])

  const { pathname } = useLocation()
  const navigate = useNavigate()
  const repo = projectId ? undefined : `${refOf.owner}/${refOf.name}`
  if (!pull) {
    const { error, isFetching, refetch } = detail
    const code = error instanceof ApiRequestError ? error.code : null
    return (
      <Frame number={refOf.number} repo={repo}>
        {!error ? <Loading /> : code === 'pull_requests_no_token' ? <GitHubNeeded /> : code === 'pull_requests_not_found' ? <NotFound />
          : <EmptyState alone icon={<CloudOff size={22} />} title={error.message} action={<Button variant="secondary" icon={<RotateCw size={15} />} busy={isFetching} onClick={() => void refetch()}>{t('editor.retry')}</Button>} />}
      </Frame>
    )
  }

  const remarking = { remarks, save: saveRemark, said }
  const badges = <>
    {pull.draft ? <Badge>{t('worktrees.pr.draft')}</Badge> : null}
    {pull.state === 'open' ? null : <Badge tone={pull.state === 'merged' ? 'accent' : 'neutral'}>{t(`worktrees.pr.${pull.state}`)}</Badge>}
    {pull.conflict && active ? <Badge tone="critical">{t('pulls.note.conflict')}</Badge> : null}
    {pull.decision === 'approved' && active ? <Badge tone="positive">{t('pulls.verdict.approved')}</Badge> : null}
    {pull.decision === 'changesRequested' && active ? <Badge tone="caution">{t('pulls.verdict.changesRequested')}</Badge> : null}
  </>
  const pending = sent ? t('pulls.sent') : count > 0 ? t(count > 1 ? 'pulls.pending.many' : 'pulls.pending.one', { count }) : null

  return (
    <Frame number={pull.number} title={pull.title} repo={repo} memory={`${pathname}?${part}`} float={pending ? 108 : 72}
      subtitle={<>
        <p className="type-13 mt-1 text-ink-faint [overflow-wrap:anywhere]">{pull.author ?? t('pulls.ghost')} · <span className="font-mono text-[0.92em]">{pull.branch} → {pull.base}</span></p>
        <p className="mt-2 flex flex-wrap gap-1.5 empty:hidden">{badges}</p>
      </>}
      actions={<>
        {active ? <PullHandoff pull={pull} refOf={refOf} files={files.data} filesFailed={files.isError} remarks={remarks} /> : null}
        <Menu trigger={<ScreenButton label={t('toolbar.more')}><Ellipsis aria-hidden /></ScreenButton>}>
          {session ? <MenuItem icon={<MessageSquare size={16} />} onSelect={() => navigate(conversationPath({ id: session.conversationId, projectId: session.projectId }))}>{t('pr.session')}</MenuItem> : null}
          {pull.projectId ? <MenuItem icon={<SquareKanban size={16} />} onSelect={() => setLinking(true)}>{t('pulls.card.link')}</MenuItem> : null}
          <MenuItem icon={<ExternalLink size={16} />} onSelect={() => window.open(pull.url, '_blank', 'noreferrer')}>{t('pulls.github')}</MenuItem>
        </Menu>
      </>}
      footer={active && (reviews || merges || sent) ? (
        // Under the keyboard's fields, it would only cover what is typed.
        <div className="phone-dock flex-wrap kb:hidden">
          <span role="status" className="pointer-events-none flex w-full justify-center empty:hidden">
            {pending ? <span className={cx('type-13 rounded-full bg-surface-high px-3 py-1', sent ? 'text-positive' : 'text-ink-soft')}>{pending}</span> : null}
          </span>
          {reviews ? <button type="button" className={cx(merges ? 'phone-secondary' : 'phone-primary', 'flex-1')} disabled={!files.data} onClick={() => setFinishing(true)}>{t('pulls.finish')}</button> : null}
          {merges ? <Merge pull={pull} refOf={refOf} /> : null}
        </div>
      ) : null}>
      <div ref={panel}>
        <PullLinks pull={pull} refOf={refOf} picking={linking} onPicking={setLinking} />
        <Tabs chips label={`#${pull.number}`} value={part} onChange={setPart} tabs={[
          { value: 'talk', label: t('pulls.talk') },
          // Once merged, the base holds the change: there is nothing left to compare.
          ...(active || guide ? [{ value: 'guide' as const, label: guide?.state === 'ready' ? `${t('review.title')} ${guide.read.length}/${guide.steps.length}` : t('review.title') }] : []),
          { value: 'files', label: `${t('pulls.files')} ${pull.files}` },
        ]}>
          {part === 'talk' ? (
            <PullDiscussion pull={pull} refOf={refOf} onFile={(path) => { openFile(path); setPart('files'); setTarget(path) }} />
          ) : part === 'guide' ? (
            guides.isPending ? <Loading /> : guides.error ? <div className="px-4 md:px-6"><Banner>{guides.error.message}</Banner></div>
              : <PullGuide pull={pull} refOf={refOf} guide={guide} remarking={remarking} />
          ) : files.data ? (
            <PullFiles pull={pull} files={files.data} open={open} remarking={remarking} onToggle={toggleFile} />
          ) : files.error ? <div className="px-4 md:px-6"><Banner>{files.error.message}</Banner></div> : <Loading />}
        </Tabs>
      </div>
      {finishing && files.data ? (
        <ReviewDialog pull={pull} refOf={refOf} files={files.data} remarks={remarks} onOpenChange={setFinishing} onSent={page.onSent} />
      ) : null}
    </Frame>
  )
}

function Merge({ pull, refOf }: { pull: PullRequestDetailDto; refOf: PullRequestRef }) {
  const t = useTranslate()
  const merge = useMergePullRequest(refOf)
  const [asking, setAsking] = useState(false)
  const status: MergePullRequestResult['status'] | undefined = merge.data?.status
  if (status) return <span role="status" className="text-xs text-ink-soft phone:type-14 phone:m-auto phone:rounded-full phone:bg-surface-high phone:px-4 phone:py-2">{t(`pulls.merge.${status}`)}</span>
  return <>
    <button type="button" className="phone-primary flex-1" disabled={pull.draft || pull.conflict} onClick={() => setAsking(true)}><GitMerge aria-hidden size={17} />{t('pulls.merge')}</button>
    <ConfirmDialog open={asking} onOpenChange={(open) => { setAsking(open); if (!open) merge.reset() }} title={t('pulls.merge.title', { number: pull.number })} confirmLabel={t('pulls.merge')}
      busy={merge.isPending} onConfirm={() => merge.mutate({ head: pull.head }, { onSuccess: () => setAsking(false) })}>
      <p>{t('pulls.merge.text', { branch: pull.branch, base: pull.base })}</p>
      {pull.checks === 'failure' || pull.checks === 'pending' ? <Banner tone="caution">{t(`worktrees.pr.checks.${pull.checks}`)}</Banner> : null}
      {merge.error ? <Banner>{merge.error.message}</Banner> : null}
    </ConfirmDialog>
  </>
}
