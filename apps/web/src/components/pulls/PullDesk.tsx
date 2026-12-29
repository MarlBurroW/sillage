import { conversationPath, type PullRequestDetailDto, type PullRequestRef } from '@sillage/protocol'
import { ArrowRight, Bot, ExternalLink, GitMerge, GitPullRequestClosed, KeySquare, MessageSquare, MessageSquareCheck, SearchX } from 'lucide-react'
import { useCallback, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ApiRequestError } from '../../lib/api'
import { useTranslate } from '../../lib/i18n'
import { useProjects } from '../../lib/projects'
import { threadsByLine } from '../../lib/pull-request-comment'
import {
  placePath, pullPath, pullRefOf, remarksKeyOf, useMergePullRequest, useOpenPullRequests, usePullPlace, usePullTab,
} from '../../lib/pull-request-inbox'
import { carryPart, useNextToReview, usePullPage, type PullPart } from '../../lib/pull-request-page'
import { useNavColumnFolded } from '../../lib/sidebar'
import type { Remarking } from '../RemarkableLines'
import {
  Banner, BarPiece, Bone, ConfirmDialog, Count, CutText, ListBones, Page, PageBar, PageBody, PageNotice, PageState, StateTile, Tag, buttonClass, type BarKey, type BarPrimary,
} from '../ui'
import { tabId } from '../ui/TabStrip'
import { PullDiffs, type DiffTarget } from './PullDiffs'
import { PullGuidePage } from './PullGuidePage'
import { HandoffWindow } from './PullHandoff'
import { PullIcon } from './PullList'
import { DeskThread, PullTalk } from './PullTalk'
import { ReviewDialog } from './ReviewDialog'

const FILES = 'pull-files'

/** One pull request, beside the queue it was opened from, or in its project. */
export function PullDesk({ projectId, repo, number }: { projectId: string | null; repo: string | null; number: string | undefined }) {
  const t = useTranslate()
  // A project's address carries the number alone: the repository is the project's.
  const list = useOpenPullRequests(projectId, projectId !== null)
  const back = usePullBack(projectId)
  const ref = pullRefOf(projectId ? list.data?.repo : repo, number)
  // Keyed: tab, open files and drafts belong to one pull request.
  if (ref) return <Pull key={remarksKeyOf(ref)} refOf={ref} projectId={projectId} />
  return (
    <Page>
      <PageBar back={back} mark={<PullIcon draft={false} size={20} />} context={back ? <BarPiece to={back.to} data-pull-back="">{back.name}</BarPiece> : null} belongs={t('pulls.title')} title={`#${number ?? ''}`} />
      <PageBody>
        {projectId && !list.data ? <PageState query={list} failed={t('pulls.loadError')} bones={<TalkBones />}>{null}</PageState> : <NotFound projectId={projectId} />}
      </PageBody>
    </Page>
  )
}

/** The way back to the list, where no column holds it. */
function usePullBack(projectId: string | null): { to: string; name: string; label: string } | undefined {
  const t = useTranslate()
  const [tab] = usePullTab(null)
  const place = usePullPlace()
  const folded = useNavColumnFolded()
  if (projectId) return { to: `/p/${projectId}/pulls`, name: t('pulls.title'), label: t('pulls.back') }
  return folded ? { to: placePath(place), name: t(`pulls.tab.${tab}`), label: t('pulls.back') } : undefined
}

function NotFound({ projectId }: { projectId: string | null }) {
  const t = useTranslate()
  const place = usePullPlace()
  return <StateTile icon={<SearchX size={22} />} title={t('error.pull_requests_not_found')}
    action={<Link to={projectId ? `/p/${projectId}/pulls` : placePath(place)} className={buttonClass({ variant: 'secondary', size: 'sm' })}>{t('pulls.back')}</Link>} />
}

function TalkBones() {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_14.5rem] gap-x-10 @max-[47.5rem]/desk-body:grid-cols-1">
      <div className="flex gap-3">
        <Bone className="size-7 shrink-0 rounded-full" />
        <div className="flex flex-1 flex-col gap-3 pt-2"><Bone className="h-3 w-40" /><Bone className="mt-2 h-3 w-full" /><Bone className="h-3 w-11/12" /><Bone className="h-3 w-2/3" /></div>
      </div>
      <div className="flex flex-col gap-4 pt-2 @max-[47.5rem]/desk-body:hidden"><Bone className="h-3 w-24" /><Bone className="h-3 w-full" /><Bone className="h-3 w-full" /><Bone className="h-3 w-3/4" /></div>
    </div>
  )
}

function Pull({ refOf, projectId }: { refOf: PullRequestRef; projectId: string | null }) {
  const t = useTranslate()
  const back = usePullBack(projectId)
  const page = usePullPage(refOf)
  const { detail, pull, files, session, guides, guide, part, setPart, open, toggleFile, openFile, foldAll, remarks, count, saveRemark, drafts, finishing, setFinishing, sent, active, reviews, merges } = page
  const { data: projects = [] } = useProjects()
  const project = projects.find((entry) => entry.id === (pull?.projectId ?? projectId))
  const [handing, setHanding] = useState(false)
  const [merging, setMerging] = useState(false)
  const merge = useMergePullRequest(refOf)
  const mergeStatus = active ? merge.data?.status : undefined
  const next = useNextToReview(projectId, { repo: `${refOf.owner}/${refOf.name}`, number: refOf.number }, sent && count === 0)

  const [target, setTarget] = useState<DiffTarget | null>(null)
  const reached = useCallback(() => setTarget(null), [])
  const showPlace = (path: string, line?: DiffTarget['line']) => {
    openFile(path)
    setPart('files')
    setTarget({ path, line })
  }
  const said = useMemo((): Remarking['said'] => {
    const threads = threadsByLine(pull?.entries)
    return (path, line) => {
      const here = threads(path, line)
      return here.length > 0 ? <div className="flex flex-col gap-2">{here.map((thread) => <DeskThread key={thread.id} thread={thread} refOf={refOf} />)}</div> : null
    }
  }, [pull?.entries, refOf])
  const remarking = useMemo((): Remarking => ({ remarks, save: saveRemark, said, drafts }), [remarks, saveRemark, said, drafts])

  const name = project?.name ?? `${refOf.owner}/${refOf.name}`
  const code = detail.error instanceof ApiRequestError ? detail.error.code : null
  const pending = count > 0 ? t(count > 1 ? 'pulls.pending.many' : 'pulls.pending.one', { count }) : undefined
  const finish = () => setFinishing(true)
  const followed = next !== null

  const keys: BarKey[] = [
    ...(session ? [{ id: 'session', icon: <MessageSquare size={18} />, label: t('pr.session'), to: conversationPath({ id: session.conversationId, projectId: session.projectId }) }] : []),
    // Still at hand once sent, where the next one takes the main place; and on one's own, beside the merge.
    ...(reviews && (followed || merges) ? [{ id: 'finish', icon: <MessageSquareCheck size={18} />, label: t('pulls.finish'), count: count || undefined, state: pending, disabled: !files.data, onSelect: finish }] : []),
    ...(active ? [{ id: 'handoff', icon: <Bot size={18} />, label: t('pulls.handoff'), onSelect: () => setHanding(true) }] : []),
    ...(pull ? [{ id: 'github', icon: <ExternalLink size={18} />, label: t('pulls.github'), href: pull.url }] : []),
  ]
  const primary: BarPrimary | null = !pull ? null
    : next ? { icon: <ArrowRight size={16} />, label: t('pulls.next'), to: pullPath(next, projectId), onSelect: () => carryPart(remarksKeyOf(refOf), remarksKeyOf(pullRefOf(next.repo, String(next.number))!)), data: { 'data-pull-next': '' } }
    : merges && !mergeStatus ? {
        icon: <GitMerge size={16} />, label: t('pulls.merge'), onSelect: () => setMerging(true),
        reason: pull.conflict ? t('pulls.merge.conflict', { base: pull.base }) : pull.draft ? t('pulls.merge.draft') : undefined,
      }
    : reviews && !merges ? { icon: <MessageSquareCheck size={16} />, label: t('pulls.finish'), count: count || undefined, disabled: !files.data, onSelect: finish }
    : null

  return (
    <Page>
      <PageBar<PullPart>
        back={back}
        mark={pull ? <StateIcon pull={pull} /> : <PullIcon draft={false} size={20} />}
        context={<>
          {back ? <BarPiece to={back.to} data-pull-back="">{back.name}</BarPiece> : null}
          {projectId ? null : <BarPiece>{name}</BarPiece>}
          <BarPiece><span className="tabular-nums">#{refOf.number}</span></BarPiece>
          {pull ? <>
            <BarPiece secondary>{pull.author ?? t('pulls.ghost')}</BarPiece>
            <BarPiece secondary wide><span className="font-mono" title={`${pull.branch} → ${pull.base}`}>{pull.branch}</span></BarPiece>
            <BarPiece secondary>{t('pulls.to', { base: pull.base })}</BarPiece>
          </> : null}
        </>}
        belongs={`${name} #${refOf.number}`} title={pull?.title ?? `#${refOf.number}`}
        heading={pull ? <CutText text={pull.title} /> : detail.isError ? undefined : <Bone className="h-3 w-56" />}
        badge={pull ? <>
          {pull.draft ? <Tag>{t('worktrees.pr.draft')}</Tag> : null}
          {pull.state === 'open' ? null : <Tag tone={pull.state === 'merged' ? 'accent' : undefined}>{t(`worktrees.pr.${pull.state}`)}</Tag>}
          {pull.conflict && active ? <Tag tone="critical">{t('pulls.note.conflict')}</Tag> : null}
          {pull.decision === 'approved' && active ? <Tag tone="positive">{t('pulls.verdict.approved')}</Tag> : null}
          {pull.decision === 'changesRequested' && active ? <Tag tone="caution">{t('pulls.verdict.changesRequested')}</Tag> : null}
          <span role="status" className="contents">
            {mergeStatus ? <Tag tone="accent">{t(`pulls.merge.${mergeStatus}`)}</Tag> : sent && count === 0 ? <Tag tone="positive">{t('pulls.sent')}</Tag> : pending ? <span className="sr-only">{pending}</span> : null}
          </span>
        </> : undefined}
        tabs={pull ? [
          { value: 'talk', label: t('pulls.talk') },
          // Once merged, the base holds the change: there is nothing left to compare.
          ...(active || guide ? [{ value: 'guide' as const, label: t('review.title'), badge: guide?.state === 'ready' ? <Count>{guide.read.length}/{guide.steps.length}</Count> : undefined }] : []),
          { value: 'files', label: t('pulls.files'), count: pull.files },
        ] : undefined}
        tab={part} onTab={setPart} tabsPanel={part === 'files' && files.data ? FILES : undefined}
        keys={keys} primary={primary} />
      {pull && files.data?.truncated && part === 'files' ? (
        <PageNotice action={<a href={`${pull.url}/files`} target="_blank" rel="noreferrer" className={buttonClass({ variant: 'secondary', size: 'low' })}>{t('pulls.github')}</a>}>{t('pulls.files.truncated', { count: files.data.files.length })}</PageNotice>
      ) : null}
      {pull && files.data && part === 'files' ? (
        <PullDiffs id={FILES} labelledBy={tabId(FILES, 'files')} memory={`pull:${remarksKeyOf(refOf)}:files`} pull={pull} files={files.data} open={open} onToggle={toggleFile} onFoldAll={foldAll}
          remarking={remarking} target={target} onReached={reached} />
      ) : (
        <PageBody memory={`pull:${remarksKeyOf(refOf)}:${part}`}>
          {code === 'pull_requests_no_token' && !pull ? (
            <StateTile icon={<KeySquare size={22} />} title={t('pulls.connect.title')} text={t('pulls.connect.text')} action={<Link to="/settings/git" className={buttonClass({ size: 'sm' })}>{t('pulls.connect.action')}</Link>} />
          ) : code === 'pull_requests_not_found' && !pull ? <NotFound projectId={projectId} /> : (
            <PageState query={detail} failed={t('pulls.loadError.one')} bones={<TalkBones />}>
              {(shown) => part === 'talk' ? <PullTalk pull={shown} refOf={refOf} files={files.data} remarks={remarks} onPlace={showPlace} onFiles={() => setPart('files')} />
                : part === 'guide' ? <PullGuidePage pull={shown} refOf={refOf} guide={guide} guides={guides} remarking={remarking} />
                : <PageState query={files} failed={t('pulls.files.loadError')} bones={<ListBones rows={8} />}>{null}</PageState>}
            </PageState>
          )}
        </PageBody>
      )}
      {finishing && pull && files.data ? <ReviewDialog pull={pull} refOf={refOf} files={files.data} remarks={remarks} onOpenChange={setFinishing} onSent={page.onSent} /> : null}
      {handing && pull ? <HandoffWindow pull={pull} refOf={refOf} files={files.data} filesFailed={files.isError} remarks={remarks} onClose={() => setHanding(false)} /> : null}
      {pull ? (
        <ConfirmDialog open={merging} onOpenChange={(next) => { setMerging(next); if (!next) merge.reset() }} title={t('pulls.merge.title', { number: pull.number })} confirmLabel={t('pulls.merge')}
          busy={merge.isPending} onConfirm={() => merge.mutate({ head: pull.head }, { onSuccess: () => setMerging(false) })}>
          <p>{t('pulls.merge.text', { branch: pull.branch, base: pull.base })}</p>
          {pull.checks === 'failure' || pull.checks === 'pending' ? <Banner tone="caution">{t(`worktrees.pr.checks.${pull.checks}`)}</Banner> : null}
          {merge.error ? <Banner>{merge.error.message}</Banner> : null}
        </ConfirmDialog>
      ) : null}
    </Page>
  )
}

function StateIcon({ pull }: { pull: PullRequestDetailDto }) {
  if (pull.state === 'merged') return <GitMerge size={20} className="text-branch" />
  if (pull.state === 'closed') return <GitPullRequestClosed size={20} className="text-critical" />
  return <PullIcon draft={pull.draft} size={20} />
}
