import type { PullRequestRef, PullRequestSummaryDto } from '@sillage/protocol'
import { BookMarked, ChevronLeft, GitCommitHorizontal, GitPullRequestArrow, KeySquare } from 'lucide-react'
import type { ReactNode } from 'react'
import { matchPath, useLocation } from 'react-router-dom'
import { compactRelativeDate, relativeDate } from '../../lib/dates'
import { useTranslate } from '../../lib/i18n'
import { useNow } from '../../lib/now'
import { useProjects } from '../../lib/projects'
import {
  placeOf, placePath, pullKey, pullPath, pullPlaces, pullRefOf, pullSections, remarksKeyOf, usePullLists, usePullPlace, usePullRequest, usePullTab,
} from '../../lib/pull-request-inbox'
import { carryPart } from '../../lib/pull-request-page'
import { ProjectMark } from '../ProjectMark'
import { PullIcon } from '../pulls/PullList'
import { ChecksMark } from '../pulls/PullTable'
import { Count, IconLink, ListBones, NothingHere, SideDot, SideHeading, SideLink, SideList, SideRow, SideScroll, Tooltip } from '../ui'
import { LoadError } from '../ui/Loading'
import { ColumnHead } from './chrome'

/** Beside the list, its repositories; beside one of them, the list itself, as it was left. */
export function PullsColumn() {
  const { pathname } = useLocation()
  const { owner, name, number } = matchPath('/pulls/:owner/:name/:number', pathname)?.params ?? {}
  const ref = pullRefOf(`${owner}/${name}`, number)
  return owner && ref ? <Queue refOf={ref} /> : <Places />
}

function Places() {
  const t = useTranslate()
  const [tab] = usePullTab(null)
  const place = usePullPlace()
  const { lists } = usePullLists(null, tab)
  const { data: projects = [] } = useProjects()
  const places = pullPlaces(lists, projects, place)
  const pulls = lists?.pulls[tab]
  const link = (key: string, icon: ReactNode, name: string) => {
    const count = pulls?.filter((pull) => !key || placeOf(pull) === key).length
    return <SideLink key={key} to={placePath(key)} icon={icon} count={count || undefined} aria-current={key === place ? 'page' : 'false'} data-pull-place={key}>{name}</SideLink>
  }
  return <>
    <ColumnHead title={t('pulls.title')} />
    <SideScroll memory="column:pulls" className="pt-2">
      <SideList>{link('', <GitPullRequestArrow size={16} />, t('pulls.places.all'))}</SideList>
      {places.projects.length > 0 ? <>
        <SideHeading>{t('pulls.places.projects')}</SideHeading>
        <SideList>{places.projects.map((project) => link(project.id, <ProjectMark project={project} size={16} />, project.name))}</SideList>
      </> : null}
      {places.repos.length + places.unreadable.length > 0 ? <>
        <SideHeading>{t('pulls.places.others')}</SideHeading>
        <SideList>
          {places.repos.map((repo) => link(repo.toLowerCase(), <BookMarked size={16} />, repo))}
          {places.unreadable.map((repo) => (
            <SideLink key={repo} to="/settings/git" icon={<KeySquare size={16} />} title={t('pulls.unreadable', { repos: repo })} className="text-ink-faint">{repo}</SideLink>
          ))}
        </SideList>
      </> : null}
    </SideScroll>
    <div className="shrink-0 border-t border-line py-2 pr-2.5 pl-2">
      <SideLink to="/settings/git" icon={<KeySquare size={16} />}>{t('settings.section.git')}</SideLink>
    </div>
  </>
}

function Queue({ refOf }: { refOf: PullRequestRef }) {
  const t = useTranslate()
  const [tab] = usePullTab(null)
  const place = usePullPlace()
  const { lists, query } = usePullLists(null, tab)
  const { data: projects = [] } = useProjects()
  const { data: open } = usePullRequest(refOf)
  useNow(60_000)
  const listed = pullSections(lists?.pulls[tab] ?? [], { tab, projects, place }).flatMap((section) => section.pulls)
  const current = remarksKeyOf(refOf)
  const isCurrent = (pull: PullRequestSummaryDto) => remarksKeyOf(pullRefOf(pull.repo, String(pull.number))!) === current
  // Opened by its address, from a card or once it has left the list: it still stands beside its page.
  const rows: PullRequestSummaryDto[] = open && !listed.some(isCurrent) ? [open, ...listed] : listed
  // It stays while the list is asked for again, or its key would take the focus away with it.
  const failed = !lists && query.errorUpdateCount > 0
  return <>
    <ColumnHead
      lead={<IconLink to={placePath(place)} size="sm" label={t('pulls.back')} data-pull-back="" className="-ml-1.5"><ChevronLeft size={16} /></IconLink>}
      title={<span className="flex items-center gap-2"><span className="truncate">{t(`pulls.tab.${tab}`)}</span>{lists ? <Count tone={tab === 'review' && listed.length > 0 ? 'caution' : undefined}>{listed.length}</Count> : null}</span>} />
    <SideScroll memory="column:pulls-queue" className="pt-2">
      {!query.data && !failed && rows.length === 0 ? <ListBones rows={4} tall label={t('pulls.loading')} /> : null}
      <SideList>
        {rows.map((pull) => {
          const project = projects.find((entry) => entry.id === pull.projectId)
          const key = pullKey(pull)
          return (
            <SideRow key={key} data-pull={key} to={pullPath(pull, null)} current={isCurrent(pull)} icon={<PullIcon draft={pull.draft} />} title={pull.title}
              onClick={() => carryPart(current, remarksKeyOf(pullRefOf(pull.repo, String(pull.number))!))}
              className="[&_.desk-side-detail]:w-full"
              // On its second line, all of it: the title is what one tells them apart by, and takes the first.
              detail={<>
                <SideDot label={project ? project.name : pull.repo} color={project?.color ?? 'var(--sg-ink-faint)'} />
                <span className="min-w-0 flex-1 truncate">{project?.name ?? pull.repo.split('/')[1]} #{pull.number}</span>
                {pull.reason === 'newCommits' ? <Tooltip label={t('pulls.reason.newCommits')}><span role="img" aria-label={t('pulls.reason.newCommits')} className="relative z-1 text-caution"><GitCommitHorizontal size={14} aria-hidden="true" /></span></Tooltip> : null}
                <ChecksMark checks={pull.checks} size={14} />
                <Tooltip label={relativeDate(pull.updatedAt)}><time className="desk-side-age relative z-1" dateTime={new Date(pull.updatedAt).toISOString()}>{compactRelativeDate(pull.updatedAt)}</time></Tooltip>
              </>} />
          )
        })}
        {query.data && rows.length === 0 ? <NothingHere>{t(`pulls.empty.${tab}`)}</NothingHere> : null}
      </SideList>
      {failed ? <LoadError retry={query.refetch} /> : null}
    </SideScroll>
  </>
}
