import { conversationPath, type MergePullRequestResult, type PullRequestDetailDto, type PullRequestRef } from '@sillage/protocol'
import { CloudOff, Ellipsis, ExternalLink, GitMerge, GitPullRequest, MessageSquare, RotateCw, SquareKanban } from 'lucide-react'
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Link, useLocation, useNavigate, useNavigationType, useParams } from 'react-router-dom'
import { BackLink } from '../components/BackLink'
import { NavColumnUnfoldButton } from '../components/NavColumnUnfoldButton'
import { NumberTitle } from '../components/phone/NumberTitle'
import { PhoneScreen } from '../components/phone/PhoneScreen'
import { SearchField } from '../components/phone/SearchField'
import { PullDiscussion } from '../components/pulls/PullDiscussion'
import { initiallyOpen, PullFiles, useSaidOnLines } from '../components/pulls/PullFiles'
import { PullGuide } from '../components/pulls/PullGuide'
import { PullHandoff } from '../components/pulls/PullHandoff'
import { PullLinks } from '../components/pulls/PullLinks'
import { GitHubNeeded, PullList } from '../components/pulls/PullList'
import { usePullSearch } from '../components/pulls/PullSearch'
import { ReviewDialog } from '../components/pulls/ReviewDialog'
import { Badge, Banner, Button, ConfirmDialog, EmptyState, Menu, MenuItem, ScreenButton, ScrollArea, Tabs, buttonClass, cx } from '../components/ui'
import { LoadError, LoadingStatus, Skeleton } from '../components/ui/Loading'
import { Tooltip } from '../components/ui/Tooltip'
import { ApiRequestError } from '../lib/api'
import type { DiffLine } from '../lib/diff'
import { readRemarks, storeRemarks, withRemark, type ReviewRemarks } from '../lib/diff-remarks'
import { useTranslate } from '../lib/i18n'
import { usePastBar } from '../lib/past-bar'
import {
  pullRefOf, remarksKeyOf, useMergePullRequest, useOpenPullRequests, usePullLists, usePullRequest, usePullRequestFiles, usePullRequestSession, usePullTab,
  useRefreshPullRequests,
} from '../lib/pull-request-inbox'
import { currentGuide, usePullReviewGuides } from '../lib/review-guides'
import { useNavColumnFolded } from '../lib/sidebar'
import { usePhoneLayout } from '../lib/viewport'

function useColumnBeside(): boolean {
  const phone = usePhoneLayout()
  const folded = useNavColumnFolded()
  return !phone && !folded
}

/**
 * The list as a page: a project's, or the whole space's where its column is not beside (a phone, a
 * folded column). With the column there, the page only waits for a choice: opening the first pull
 * request by itself would call GitHub for one nobody asked for.
 */
export function PullRequestsPage() {
  const { projectId = null } = useParams()
  const phone = usePhoneLayout()
  return phone ? <PhonePulls key={projectId ?? ''} projectId={projectId} /> : <WidePulls projectId={projectId} />
}

/** On a phone the search opens the list and leaves with it, and pulling it asks GitHub again. */
function PhonePulls({ projectId }: { projectId: string | null }) {
  const t = useTranslate()
  const { pathname } = useLocation()
  const [query, setQuery] = useState('')
  const [tab] = usePullTab(projectId)
  const { lists } = usePullLists(projectId, tab)
  const refresh = useRefreshPullRequests()
  const repo = projectId ? lists?.repo : null
  return (
    <PhoneScreen title={t('pulls.title')} detail={repo ? <span className="truncate font-mono">{repo}</span> : undefined} tabs memory={`${pathname}?${tab}`}
      onRefresh={() => refresh.mutateAsync()} actions={repo ? <GitHubLink url={`https://github.com/${repo}/pulls`} /> : undefined}>
      {lists?.connected && (!projectId || repo) ? <div className="px-4 pb-3"><SearchField label={t('pulls.search')} value={query} onChange={setQuery} /></div> : null}
      <PullList projectId={projectId} query={query} padded />
    </PhoneScreen>
  )
}

function WidePulls({ projectId }: { projectId: string | null }) {
  const t = useTranslate()
  const beside = useColumnBeside()
  const search = usePullSearch()
  const { data } = useOpenPullRequests(projectId, projectId !== null)
  const waiting = beside && !projectId
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex shrink-0 items-center gap-1 border-b border-line px-4 py-3 md:px-6">
        <NavColumnUnfoldButton />
        <GitPullRequest size={19} className="mx-2 shrink-0 text-ink-faint" />
        <div className="min-w-0 flex-1">
          <h1 className="text-base font-semibold">{t('pulls.title')}</h1>
          {data?.repo ? <p className="truncate font-mono text-xs text-ink-faint">{data.repo}</p> : null}
        </div>
        {waiting ? null : search.buttons}
        {data?.repo ? <GitHubLink url={`https://github.com/${data.repo}/pulls`} /> : null}
      </header>
      {waiting ? <EmptyState icon={<GitPullRequest size={22} />} title={t('pulls.pick')} /> : <>
        {search.field ? <div className="shrink-0 px-3 pt-2 md:px-5">{search.field}</div> : null}
        <ScrollArea><PullList projectId={projectId} query={search.query} padded /></ScrollArea>
      </>}
    </div>
  )
}

/** A link of the page's header: a button of the bar on a phone. */
function useHeaderLink(): string {
  const phone = usePhoneLayout()
  return phone ? 'screen-bar-button' : buttonClass({ variant: 'ghost', size: 'sm', className: 'w-9 px-0 pointer-coarse:w-11' })
}

function GitHubLink({ url }: { url: string }) {
  const t = useTranslate()
  return (
    <Tooltip label={t('pulls.github')}>
      <a href={url} target="_blank" rel="noreferrer" aria-label={t('pulls.github')} className={useHeaderLink()}><ExternalLink size={16} className="shrink-0" /></a>
    </Tooltip>
  )
}

/** One pull request, in its own space or beside a project's column. */
export function PullRequestPage() {
  const { projectId = null, owner, name, number } = useParams()
  // A project's address carries the number alone: the repository is the project's.
  const { data: list, error, refetch } = useOpenPullRequests(projectId, projectId !== null)
  const ref = pullRefOf(projectId ? list?.repo : `${owner}/${name}`, number)
  const back = projectId ? `/p/${projectId}/pulls` : '/pulls'
  if (projectId && !list) return <Frame back={back} number={number}>{error ? <LoadError layout="page" retry={refetch} /> : <Loading />}</Frame>
  if (!ref) return <Frame back={back} number={number}><NotFound back={back} /></Frame>
  // Keyed: drafts, tab and open files belong to one pull request.
  return <PullRequest key={remarksKeyOf(ref)} refOf={ref} projectId={projectId} back={back} />
}

function NotFound({ back }: { back: string }) {
  const t = useTranslate()
  // A phone's chevron is that very way back.
  const phone = usePhoneLayout()
  return <EmptyState alone icon={<GitPullRequest size={22} />} title={t('error.pull_requests_not_found')} action={phone ? undefined : <Link to={back} className="text-sm text-accent hover:underline">{t('pulls.back')}</Link>} />
}

function Loading() {
  const t = useTranslate()
  return <LoadingStatus label={t('pulls.loading')} className="mx-auto w-full max-w-3xl p-6 phone:px-4 phone:pt-4"><Skeleton className="mb-4 h-4 w-3/4" /><Skeleton className="mb-2 h-3" /><Skeleton className="h-3 w-5/6" /></LoadingStatus>
}

interface FrameProps {
  back: string
  number: string | number | undefined
  /** Known once GitHub has answered. */
  title?: string
  /** Where the project does not say it. */
  repo?: string
  subtitle?: ReactNode
  actions?: ReactNode
  children: ReactNode
  footer?: ReactNode
  /** On a phone, the place to come back to, where each tab has its own. */
  memory?: string
  /** On a phone, the height the footer covers of the end of the page. */
  float?: number
}

/**
 * A phone's bar carries the number, with the tabs under it: a title takes lines of its own, so it
 * opens the page, and comes up beside the number as it leaves.
 */
function PhoneFrame({ number, title, repo, subtitle, actions, children, footer, memory, float }: FrameProps) {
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

function Frame(props: FrameProps) {
  return usePhoneLayout() ? <PhoneFrame {...props} /> : <WideFrame {...props} />
}

function WideFrame({ back, number, title, subtitle, actions, children, footer }: FrameProps) {
  const t = useTranslate()
  // The column already holds the list, the project's page does not: only the latter needs the way back.
  const beside = useColumnBeside() && back === '/pulls'
  const { pathname } = useLocation()
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex shrink-0 items-start gap-2 border-b border-line px-2 py-2.5 md:px-6">
        {beside ? null : <BackLink to={back} label={t('pulls.back')} />}
        <NavColumnUnfoldButton />
        <div className="min-w-0 flex-1 py-0.5">
          <h1 className="line-clamp-2 text-base leading-snug font-semibold break-words">{title ? <>{title} <span className="font-normal text-ink-faint">#{number}</span></> : `#${number}`}</h1>
          {subtitle}
        </div>
        {actions}
      </header>
      <ScrollArea memory={pathname}>{children}</ScrollArea>
      {footer}
    </div>
  )
}

type PullPart = 'talk' | 'guide' | 'files'
/** On a phone a session or a card opens in place of the page: Back finds the part it was opened from. */
const partsLeft = new Map<string, PullPart>()

function PullRequest({ refOf, projectId, back }: { refOf: PullRequestRef; projectId: string | null; back: string }) {
  const t = useTranslate()
  const { data: pull, error, refetch, isFetching } = usePullRequest(refOf)
  const files = usePullRequestFiles(refOf, pull?.head)
  const session = usePullRequestSession({ repo: `${refOf.owner}/${refOf.name}`, number: refOf.number })
  const phone = usePhoneLayout()
  const returning = useNavigationType() === 'POP' && phone
  const [tab, setPart] = useState<PullPart>(() => (returning ? partsLeft.get(remarksKeyOf(refOf)) : undefined) ?? 'talk')
  const setTab = (next: PullPart) => {
    partsLeft.set(remarksKeyOf(refOf), next)
    setPart(next)
  }
  const guides = usePullReviewGuides(refOf)
  const guide = currentGuide(guides.data)
  const said = useSaidOnLines(pull?.entries, refOf)
  const [toggled, setToggled] = useState<ReadonlyMap<string, boolean>>(new Map())
  const [remarks, setRemarks] = useState(() => readRemarks(remarksKeyOf(refOf)))
  const [finishing, setFinishing] = useState(false)
  const [sent, setSent] = useState(false)
  const [linking, setLinking] = useState(false)
  // A file asked for from the discussion: the tab must have painted before it can be scrolled to.
  const [target, setTarget] = useState<string | null>(null)
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!target || !files.data) return
    panel.current?.querySelector(`[data-pull-file="${CSS.escape(target)}"]`)?.scrollIntoView({ block: 'start' })
    setTarget(null)
  }, [target, files.data])

  const link = useHeaderLink()
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const repo = projectId ? undefined : `${refOf.owner}/${refOf.name}`
  if (!pull) {
    const code = error instanceof ApiRequestError ? error.code : null
    return (
      <Frame back={back} number={refOf.number} repo={repo}>
        {!error ? <Loading /> : code === 'pull_requests_no_token' ? <GitHubNeeded /> : code === 'pull_requests_not_found' ? <NotFound back={back} />
          : phone ? <EmptyState alone icon={<CloudOff size={22} />} title={error.message} action={<Button variant="secondary" icon={<RotateCw size={15} />} busy={isFetching} onClick={() => void refetch()}>{t('editor.retry')}</Button>} />
          : <div className="p-4 md:p-6"><Banner>{error.message}</Banner><Button size="sm" variant="secondary" className="mt-3" onClick={() => void refetch()}>{t('editor.retry')}</Button></div>}
      </Frame>
    )
  }

  const change = (next: ReviewRemarks) => {
    setRemarks(next)
    storeRemarks(remarksKeyOf(refOf), next)
    setSent(false)
  }
  const save = (path: string, line: DiffLine, comment: string) => change(withRemark(remarks, path, line, comment))
  const defaults = initiallyOpen(files.data?.files ?? [])
  const isOpen = (path: string) => toggled.get(path) ?? defaults.has(path)
  const open = new Set(files.data?.files.map((file) => file.path).filter(isOpen))
  const count = Object.keys(remarks).length
  const active = pull.state === 'open'
  const remarking = { remarks, save: active ? save : undefined, said }
  const badges = <>
    {pull.draft ? <Badge>{t('worktrees.pr.draft')}</Badge> : null}
    {pull.state === 'open' ? null : <Badge tone={pull.state === 'merged' ? 'accent' : 'neutral'}>{t(`worktrees.pr.${pull.state}`)}</Badge>}
    {pull.conflict && active ? <Badge tone="critical">{t('pulls.note.conflict')}</Badge> : null}
    {pull.decision === 'approved' && active ? <Badge tone="positive">{t('pulls.verdict.approved')}</Badge> : null}
    {pull.decision === 'changesRequested' && active ? <Badge tone="caution">{t('pulls.verdict.changesRequested')}</Badge> : null}
  </>
  const pending = sent ? t('pulls.sent') : count > 0 ? t(count > 1 ? 'pulls.pending.many' : 'pulls.pending.one', { count }) : null
  const reviews = !pull.mine || count > 0
  const merges = pull.mine && pull.canMerge

  return (
    <Frame back={back} number={pull.number} title={pull.title} repo={repo} memory={`${pathname}?${tab}`} float={pending ? 108 : 72}
      subtitle={phone ? <>
        <p className="type-13 mt-1 text-ink-faint [overflow-wrap:anywhere]">{pull.author ?? t('pulls.ghost')} · <span className="font-mono text-[0.92em]">{pull.branch} → {pull.base}</span></p>
        <p className="mt-2 flex flex-wrap gap-1.5 empty:hidden">{badges}</p>
      </> : (
        <p className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-1.5 text-xs text-ink-faint">
          {projectId ? null : <span className="truncate">{pull.repo} ·</span>}
          <span>{pull.author ?? t('pulls.ghost')}</span>
          <span aria-hidden="true">·</span>
          <span className="max-w-full truncate font-mono" title={`${pull.branch} → ${pull.base}`}>{pull.branch} → {pull.base}</span>
          {badges}
        </p>
      )}
      actions={phone ? <>
        {active ? <PullHandoff pull={pull} refOf={refOf} files={files.data} filesFailed={files.isError} remarks={remarks} /> : null}
        <Menu trigger={<ScreenButton label={t('toolbar.more')}><Ellipsis aria-hidden /></ScreenButton>}>
          {session ? <MenuItem icon={<MessageSquare size={16} />} onSelect={() => navigate(conversationPath({ id: session.conversationId, projectId: session.projectId }))}>{t('pr.session')}</MenuItem> : null}
          {pull.projectId ? <MenuItem icon={<SquareKanban size={16} />} onSelect={() => setLinking(true)}>{t('pulls.card.link')}</MenuItem> : null}
          <MenuItem icon={<ExternalLink size={16} />} onSelect={() => window.open(pull.url, '_blank', 'noreferrer')}>{t('pulls.github')}</MenuItem>
        </Menu>
      </> : <div className="flex shrink-0 items-center">
        {active ? <PullHandoff pull={pull} refOf={refOf} files={files.data} filesFailed={files.isError} remarks={remarks} /> : null}
        {session ? (
          <Tooltip label={t('pr.session')}>
            <Link to={conversationPath({ id: session.conversationId, projectId: session.projectId })} aria-label={t('pr.session')} className={link}><MessageSquare size={16} className="shrink-0" /></Link>
          </Tooltip>
        ) : null}
        <GitHubLink url={pull.url} />
      </div>}
      footer={phone ? active && (reviews || merges || sent) ? (
        // Under the keyboard's fields, it would only cover what is typed.
        <div className="phone-dock flex-wrap kb:hidden">
          <span role="status" className="pointer-events-none flex w-full justify-center empty:hidden">
            {pending ? <span className={cx('type-13 rounded-full bg-surface-high px-3 py-1', sent ? 'text-positive' : 'text-ink-soft')}>{pending}</span> : null}
          </span>
          {reviews ? <button type="button" className={cx(merges ? 'phone-secondary' : 'phone-primary', 'flex-1')} disabled={!files.data} onClick={() => setFinishing(true)}>{t('pulls.finish')}</button> : null}
          {merges ? <Merge pull={pull} refOf={refOf} /> : null}
        </div>
      ) : null : active ? (
        <footer className="surface flex shrink-0 items-center gap-2 border-t border-line px-3 pt-2 pb-[max(0.5rem,var(--sg-safe-bottom))] md:px-6">
          <span role="status" className={cx('min-w-0 flex-1 text-xs', sent ? 'text-positive' : 'text-ink-faint')}>
            {pending}
          </span>
          {reviews ? <Button size="sm" variant={pull.mine ? 'secondary' : 'primary'} disabled={!files.data} onClick={() => setFinishing(true)}>{t('pulls.finish')}</Button> : null}
          {merges ? <Merge pull={pull} refOf={refOf} /> : null}
        </footer>
      ) : null}>
      <div ref={panel}>
        <PullLinks pull={pull} refOf={refOf} picking={linking} onPicking={setLinking} />
        <Tabs chips label={`#${pull.number}`} value={tab} onChange={setTab} tabs={[
          { value: 'talk', label: t('pulls.talk') },
          // Once merged, the base holds the change: there is nothing left to compare.
          ...(active || guide ? [{ value: 'guide' as const, label: guide?.state === 'ready' ? `${t('review.title')} ${guide.read.length}/${guide.steps.length}` : t('review.title') }] : []),
          { value: 'files', label: `${t('pulls.files')} ${pull.files}` },
        ]}>
          {tab === 'talk' ? (
            <PullDiscussion pull={pull} refOf={refOf} onFile={(path) => { setToggled(new Map(toggled).set(path, true)); setTab('files'); setTarget(path) }} />
          ) : tab === 'guide' ? (
            guides.isPending ? <Loading /> : guides.error ? <div className="px-4 md:px-6"><Banner>{guides.error.message}</Banner></div>
              : <PullGuide pull={pull} refOf={refOf} guide={guide} remarking={remarking} />
          ) : files.data ? (
            <PullFiles pull={pull} files={files.data} open={open} remarking={remarking}
              onToggle={(path) => setToggled((current) => new Map(current).set(path, !(current.get(path) ?? defaults.has(path))))} />
          ) : files.error ? <div className="px-4 md:px-6"><Banner>{files.error.message}</Banner></div> : <Loading />}
        </Tabs>
      </div>
      {finishing && files.data ? (
        <ReviewDialog pull={pull} refOf={refOf} files={files.data} remarks={remarks} onOpenChange={setFinishing}
          onSent={() => { change({}); setFinishing(false); setSent(true) }} />
      ) : null}
    </Frame>
  )
}

function Merge({ pull, refOf }: { pull: PullRequestDetailDto; refOf: PullRequestRef }) {
  const t = useTranslate()
  const merge = useMergePullRequest(refOf)
  const [asking, setAsking] = useState(false)
  const phone = usePhoneLayout()
  const status: MergePullRequestResult['status'] | undefined = merge.data?.status
  if (status) return <span role="status" className="text-xs text-ink-soft phone:type-14 phone:m-auto phone:rounded-full phone:bg-surface-high phone:px-4 phone:py-2">{t(`pulls.merge.${status}`)}</span>
  return <>
    {phone ? <button type="button" className="phone-primary flex-1" disabled={pull.draft || pull.conflict} onClick={() => setAsking(true)}><GitMerge aria-hidden size={17} />{t('pulls.merge')}</button> : <Button size="sm" icon={<GitMerge size={15} />} disabled={pull.draft || pull.conflict} onClick={() => setAsking(true)}>{t('pulls.merge')}</Button>}
    <ConfirmDialog open={asking} onOpenChange={(open) => { setAsking(open); if (!open) merge.reset() }} title={t('pulls.merge.title', { number: pull.number })} confirmLabel={t('pulls.merge')}
      busy={merge.isPending} onConfirm={() => merge.mutate({ head: pull.head }, { onSuccess: () => setAsking(false) })}>
      <p>{t('pulls.merge.text', { branch: pull.branch, base: pull.base })}</p>
      {pull.checks === 'failure' || pull.checks === 'pending' ? <Banner tone="caution">{t(`worktrees.pr.checks.${pull.checks}`)}</Banner> : null}
      {merge.error ? <Banner>{merge.error.message}</Banner> : null}
    </ConfirmDialog>
  </>
}
