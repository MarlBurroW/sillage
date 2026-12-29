import { BookMarked, CheckCheck, ExternalLink, GitPullRequest, GitPullRequestArrow, KeySquare, RefreshCw } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useCarriedState } from '../../lib/carried-state'
import { relativeDate } from '../../lib/dates'
import { useTranslate } from '../../lib/i18n'
import { useNow } from '../../lib/now'
import { useProjects } from '../../lib/projects'
import { PULL_TABS, placeOf, pullSections, usePullLists, usePullPlace, usePullTab, useRefreshPullRequests, type PullTab } from '../../lib/pull-request-inbox'
import { ProjectMark } from '../ProjectMark'
import {
  BarPiece, Button, Page, PageBar, PageBody, PageNotice, PageState, PageStrip, StripButton, StripSearch, StripSpace, Tooltip, buttonClass, cx, type BarKey, type EmptyPage,
} from '../ui'
import { PullTable } from './PullTable'

/** GitHub authorizes a token for an organization's single sign-on from its own list of tokens. */
const TOKENS_URL = 'https://github.com/settings/tokens'
/** Repositories named in a line; past them, a tooltip has the others. */
const NAMED = 3

/**
 * The list as a page: the whole space's, kept to one repository by its column, or a project's. What is
 * expected of the reader comes first; opening the first one by itself would call GitHub for one nobody asked for.
 */
export function PullsDesk({ projectId }: { projectId: string | null }) {
  const t = useTranslate()
  const [tab, setTab] = usePullTab(projectId)
  const kept = usePullPlace()
  const place = projectId ? '' : kept
  const [search, setSearch] = useCarriedState('pulls.query', '')
  const { lists, query } = usePullLists(projectId, tab)
  const { data: projects = [] } = useProjects()
  const refresh = useRefreshPullRequests()
  useNow(60_000)

  const linked = lists?.connected !== false && !(projectId && lists && !lists.repo)
  const here = (key: PullTab) => (linked ? lists?.pulls[key]?.filter((pull) => !place || placeOf(pull) === place) : undefined)
  const sections = pullSections(lists?.pulls[tab] ?? [], { tab, projects, place: projectId ?? place, query: search })
  const project = projects.find((entry) => entry.id === (projectId ?? place))
  const repo = projectId ? lists?.repo ?? null : place ? here('all')?.[0]?.repo ?? here('mine')?.[0]?.repo ?? here('review')?.[0]?.repo ?? (project ? null : place) : null
  const open = project ?? (place ? place.split('/')[1] ?? place : null)

  const keys: BarKey[] = [
    ...(repo ? [{ id: 'github', icon: <ExternalLink size={18} />, label: t('pulls.github'), href: `https://github.com/${repo}/pulls` }] : []),
    ...(projectId ? [{ id: 'all', icon: <GitPullRequestArrow size={18} />, label: t('pulls.places.all'), to: '/pulls' }] : []),
  ]
  const named = open === null ? null : typeof open === 'string' ? open : open.name

  const nothing = (): EmptyPage => {
    if (lists?.connected === false) return {
      icon: <KeySquare size={20} />, title: t('pulls.connect.title'), text: t('pulls.connect.text'),
      action: <Link to="/settings/git" className={buttonClass({ size: 'sm' })}>{t('pulls.connect.action')}</Link>,
    }
    if (!linked) return { title: t('pr.noRepo') }
    if (tab === 'all') return { title: t('pulls.empty.mine.title'), text: t('pulls.empty.all.text') }
    if (tab === 'mine') return { title: t('pulls.empty.mine.title'), text: t('pulls.empty.mine.text') }
    return {
      icon: <CheckCheck size={20} />, title: t('pulls.empty.review.title'), text: t('pulls.empty.review.text'),
      action: <Button size="sm" variant="secondary" onClick={() => setTab('all')}>{t('pulls.empty.all.show')}</Button>,
    }
  }

  return (
    <Page>
      <PageBar<PullTab>
        mark={projectId || !place ? <GitPullRequestArrow size={20} /> : project ? <ProjectMark project={project} size={28} /> : <BookMarked size={20} />}
        context={projectId ? <>{project ? <BarPiece to={`/p/${projectId}`}>{project.name}</BarPiece> : null}{repo ? <BarPiece secondary wide><span className="font-mono">{repo}</span></BarPiece> : null}</>
          : place ? <><BarPiece to="/pulls">{t('pulls.title')}</BarPiece>{repo ? <BarPiece secondary wide><span className="font-mono">{repo}</span></BarPiece> : null}</> : undefined}
        belongs={projectId ? project?.name : place ? t('pulls.title') : undefined}
        title={projectId ? t('pulls.title') : named ?? t('pulls.title')}
        tabs={PULL_TABS.map((value) => {
          const count = here(value)?.length
          return { value, label: t(`pulls.tab.${value}`), count, tone: value === 'review' && count ? 'caution' as const : undefined }
        })}
        tab={tab} onTab={setTab} keys={keys} />
      {lists?.hiddenBySso ? (
        <PageNotice icon={<KeySquare size={16} aria-hidden="true" className="text-caution" />}
          action={<a href={TOKENS_URL} target="_blank" rel="noreferrer" className={buttonClass({ variant: 'secondary', size: 'low' })}>{t('pulls.sso.action')}</a>}>{t('pulls.sso')}</PageNotice>
      ) : null}
      {linked ? (
        <PageStrip>
          <StripSearch value={search} onChange={setSearch} label={t('pulls.search')} />
          <StripSpace />
          {query.data ? <span className="desk-strip-say" data-pull-read="">{t('pulls.readAt', { age: relativeDate(query.dataUpdatedAt) })}</span> : null}
          <StripButton icon={<RefreshCw size={14} className={cx(refresh.isPending && 'motion-safe:animate-spin')} />} label={t('pulls.refresh.short')} aria-label={t('pulls.refresh')}
            aria-busy={refresh.isPending || undefined} onClick={() => { if (!refresh.isPending) refresh.mutate() }} />
        </PageStrip>
      ) : null}
      <PageBody memory={`pulls:${projectId ?? place}:${tab}`}>
        <PageState query={query} rows={4} tall table="headless" failed={t('pulls.loadError')} icon={<GitPullRequest size={20} />}
          empty={sections.length === 0 && nothing()}
          filter={search.trim() ? { text: search.trim(), onClear: () => setSearch('') } : null}>
          <PullTable sections={sections} tab={tab} projectId={projectId} placed={Boolean(projectId || place)} />
        </PageState>
        {tab === 'all' && lists && linked ? <Limits unreadable={place ? [] : lists.unreadable} truncated={lists.truncated.filter((name) => !place || name === repo)} /> : null}
      </PageBody>
    </Page>
  )
}

/** What the list does not hold, under it: repositories the token cannot read, those with more than it shows. */
function Limits({ unreadable, truncated }: { unreadable: string[]; truncated: string[] }) {
  const t = useTranslate()
  if (unreadable.length + truncated.length === 0) return null
  return (
    <div className="mx-5 mt-4 flex flex-col gap-1 text-xs text-ink-faint">
      {unreadable.length > 0 ? (
        <p className="flex flex-wrap items-center gap-x-3" data-pull-unreadable="">
          <Named text={(repos) => t('pulls.unreadable', { repos })} names={unreadable} />
          <Link to="/settings/git" className="rounded-xs text-accent hover:underline">{t('settings.section.git')}</Link>
        </p>
      ) : null}
      {truncated.length > 0 ? <p><Named text={(repos) => t('pulls.truncated', { repos })} names={truncated} /></p> : null}
    </div>
  )
}

function Named({ text, names }: { text: (repos: string) => string; names: string[] }) {
  const more = names.slice(NAMED)
  return (
    <span className="min-w-0 break-words">
      {text(names.slice(0, NAMED).join(', '))}
      {more.length > 0 ? <> <Tooltip label={more.join(', ')}><span tabIndex={0} className="rounded-xs tabular-nums">+{more.length}</span></Tooltip></> : null}
    </span>
  )
}
