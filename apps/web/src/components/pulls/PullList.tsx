import type { PullRequestSummaryDto } from '@sillage/protocol'
import { CircleCheck, CircleX, Clock, GitPullRequest, GitPullRequestDraft, KeyRound } from 'lucide-react'
import { Link, NavLink } from 'react-router-dom'
import { relativeDate } from '../../lib/dates'
import { useTranslate } from '../../lib/i18n'
import { useNow } from '../../lib/now'
import { useProjects } from '../../lib/projects'
import { usePhoneLayout } from '../../lib/viewport'
import { groupPulls, pullKey, pullNote, pullPath, PULL_TABS, usePullLists, usePullTab, type PullGroup, type PullTab } from '../../lib/pull-request-inbox'
import { LinesLoading } from '../PageLoading'
import { ProjectMark } from '../ProjectMark'
import { ListNote } from '../phone/ListNote'
import { Banner, EmptyState, Tabs, buttonClass, cx } from '../ui'
import { LoadError, LoadingStatus, Skeleton } from '../ui/Loading'

const NOTE_TONES = { caution: 'text-caution', critical: 'text-critical', positive: 'text-positive', neutral: 'text-ink-faint' }

export function PullIcon({ draft, size = 16 }: { draft: boolean; size?: number }) {
  const Icon = draft ? GitPullRequestDraft : GitPullRequest
  return <Icon size={size} aria-hidden="true" className={cx('shrink-0', draft ? 'text-ink-faint' : 'text-positive')} />
}

/** Same marks and words as a worktree's pull request; nothing where there is nothing to say. */
export function PullChecks({ checks, size = 14 }: { checks: PullRequestSummaryDto['checks']; size?: number }) {
  const t = useTranslate()
  if (checks === 'none' || checks === 'unknown') return null
  const Icon = { success: CircleCheck, failure: CircleX, pending: Clock }[checks]
  const label = t(`worktrees.pr.checks.${checks}`)
  return <span title={label} className="shrink-0">
    <Icon size={size} aria-label={label} className={checks === 'success' ? 'text-positive' : checks === 'failure' ? 'text-critical' : 'text-caution'} />
  </span>
}

/**
 * Pull requests in three lists. The same one fills the space's column, the space's page on a phone
 * or with the column folded, and a project's page (`projectId`), where every row is of one
 * repository and needs no heading.
 */
export function PullList({ projectId, query, padded = false }: {
  projectId: string | null
  query: string
  /** On a page, rows line up with its header rather than with a narrow column. */
  padded?: boolean
}) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const [tab, setTab] = usePullTab(projectId)
  const { lists, error, retry } = usePullLists(projectId, tab)
  const { data: projects } = useProjects()
  useNow(60_000)
  const label = (key: PullTab) => {
    const count = lists?.connected ? lists.pulls[key]?.length : undefined
    return count === undefined ? t(`pulls.tab.${key}`) : `${t(`pulls.tab.${key}`)} ${count}`
  }

  if (lists && !lists.connected) return <GitHubNeeded />
  if (lists && projectId && !lists.repo) return <EmptyState alone icon={<GitPullRequest size={22} />} title={t('pr.noRepo')} />
  const pulls = lists?.pulls[tab]
  const groups = pulls ? groupPulls(pulls, projects ?? [], query) : []
  const none = t(query.trim() ? 'pulls.noResults' : `pulls.empty.${tab}`)
  return (
    <Tabs label={t('pulls.title')} dense={!padded} value={tab} onChange={setTab} tabs={PULL_TABS.map((value) => ({ value, label: label(value) }))}>
      <div className="-mt-2 pb-4" data-pull-list={tab}>
        {lists?.hiddenBySso ? <div className="p-2"><Banner tone="caution">{t('pulls.sso')}</Banner></div> : null}
        {error && !pulls ? <LoadError retry={retry} /> : !pulls ? <Loading /> : groups.length === 0 ? (
          phone ? <ListNote>{none}</ListNote> : <p role="status" className={cx('py-4 text-sm text-ink-faint', padded ? 'px-4 md:px-6' : 'px-3')}>{none}</p>
        ) : groups.map((group) => <Group key={group.key} group={group} projectId={projectId} padded={padded} />)}
        {tab === 'all' && lists?.unreadable.length ? <Note padded={padded} text={t('pulls.unreadable', { repos: lists.unreadable.join(', ') })} /> : null}
        {tab === 'all' && lists?.truncated.length ? <Note padded={padded} text={t('pulls.truncated', { repos: lists.truncated.join(', ') })} /> : null}
      </div>
    </Tabs>
  )
}

function Note({ text, padded }: { text: string; padded: boolean }) {
  return <p className={cx('pt-3 text-xs break-words text-ink-faint phone:type-13', padded ? 'px-4 md:px-6' : 'px-3')}>{text}</p>
}

function Loading() {
  const t = useTranslate()
  const phone = usePhoneLayout()
  if (phone) return <LinesLoading label={t('pulls.loading')} />
  return <LoadingStatus label={t('pulls.loading')} className="flex flex-col gap-4 p-3">
    {[0, 1, 2].map((row) => <div key={row} className="mb-4 flex flex-col gap-2"><Skeleton className="h-3.5 w-4/5" /><Skeleton className="h-3 w-2/5" /></div>)}
  </LoadingStatus>
}

/** The whole feature rests on the account's own token: say where it goes. */
export function GitHubNeeded() {
  const t = useTranslate()
  return <EmptyState alone icon={<KeyRound size={22} />} title={t('pulls.connect.title')} description={t('pulls.connect.text')}
    action={<Link to="/settings/git" className={buttonClass({ size: 'sm' })}>{t('pulls.connect.action')}</Link>} />
}

function Group({ group, projectId, padded }: { group: PullGroup; projectId: string | null; padded: boolean }) {
  const phone = usePhoneLayout()
  return (
    <section aria-label={group.name}>
      {projectId ? null : (
        <h3 className={phone ? 'list-heading' : cx('flex min-w-0 items-center gap-2 pt-4 pb-1 text-xs font-medium text-ink-soft', padded ? 'px-4 md:px-6' : 'px-3')}>
          {group.project ? <ProjectMark project={group.project} size={16} /> : null}
          <span className="truncate">{group.name}</span>
        </h3>
      )}
      <ul>
        {group.pulls.map((pull) => <li key={pullKey(pull)}><Row pull={pull} projectId={projectId} padded={padded} /></li>)}
      </ul>
    </section>
  )
}

function Row({ pull, projectId, padded }: { pull: PullRequestSummaryDto; projectId: string | null; padded: boolean }) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const note = pullNote(pull)
  const about = `#${pull.number} · ${pull.mine ? t('pulls.you') : pull.author ?? t('pulls.ghost')} · ${relativeDate(pull.updatedAt)}`
  if (phone) return (
    <Link to={pullPath(pull, projectId)} data-pull={pullKey(pull)} className="list-line">
      <PullIcon draft={pull.draft} size={20} />
      <span className="list-line-text">
        <span className="list-line-title line-clamp-2 whitespace-normal text-ink wrap-anywhere">{pull.title}</span>
        <span className="list-line-detail"><span className="truncate">{about}</span></span>
        {note ? <span className={cx('type-13 block leading-[1.35]', NOTE_TONES[note.tone])}>{t(note.key)}</span> : null}
      </span>
      <PullChecks checks={pull.checks} size={18} />
    </Link>
  )
  return (
    <NavLink to={pullPath(pull, projectId)} data-pull={pullKey(pull)}
      className={({ isActive }) => cx(
        'flex items-start gap-2.5 border-l-2 py-2.5 hover:bg-surface-high focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent',
        padded ? 'pr-4 pl-3.5 md:pr-6 md:pl-5.5' : 'pr-2.5 pl-2.5',
        isActive ? 'border-accent bg-accent-wash/55' : 'border-transparent',
      )}>
      <span className="mt-0.5"><PullIcon draft={pull.draft} size={15} /></span>
      <span className="min-w-0 flex-1">
        <span className="line-clamp-2 text-[0.8125rem] leading-snug font-medium break-words text-ink">{pull.title}</span>
        <span className="mt-0.5 block truncate text-xs text-ink-faint">{about}</span>
        {note ? <span className={cx('mt-0.5 block text-xs', NOTE_TONES[note.tone])}>{t(note.key)}</span> : null}
      </span>
      {padded ? <span className="mt-0.5 hidden shrink-0 gap-1.5 font-mono text-xs sm:flex"><span className="text-positive">+{pull.added}</span><span className="text-critical">-{pull.removed}</span></span> : null}
      <span className="mt-0.5"><PullChecks checks={pull.checks} /></span>
    </NavLink>
  )
}
