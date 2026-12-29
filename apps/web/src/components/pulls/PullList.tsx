import type { PullRequestSummaryDto } from '@sillage/protocol'
import { CircleCheck, CircleX, Clock, GitPullRequest, GitPullRequestDraft, KeyRound } from 'lucide-react'
import { Link } from 'react-router-dom'
import { relativeDate } from '../../lib/dates'
import { useTranslate } from '../../lib/i18n'
import { useNow } from '../../lib/now'
import { useProjects } from '../../lib/projects'
import { groupPulls, pullKey, pullNote, pullPath, PULL_TABS, usePullLists, usePullTab, type PullGroup, type PullTab } from '../../lib/pull-request-inbox'
import { LinesLoading } from '../PageLoading'
import { ProjectMark } from '../ProjectMark'
import { ListNote } from '../phone/ListNote'
import { Banner, EmptyState, Tabs, buttonClass, cx } from '../ui'
import { LoadError } from '../ui/Loading'

export const NOTE_TONES = { caution: 'text-caution', critical: 'text-critical', positive: 'text-positive', neutral: 'text-ink-faint' }

export function PullIcon({ draft, size = 16 }: { draft: boolean; size?: number }) {
  const Icon = draft ? GitPullRequestDraft : GitPullRequest
  return <Icon size={size} aria-hidden="true" className={cx('shrink-0', draft ? 'text-ink-faint' : 'text-positive')} />
}

export const CHECK_ICONS = {
  success: { icon: CircleCheck, tone: 'text-positive' },
  failure: { icon: CircleX, tone: 'text-critical' },
  pending: { icon: Clock, tone: 'text-caution' },
}

/** Same marks and words as a worktree's pull request; nothing where there is nothing to say. */
function PullChecks({ checks }: { checks: PullRequestSummaryDto['checks'] }) {
  const t = useTranslate()
  if (checks === 'none' || checks === 'unknown') return null
  const { icon: Icon, tone } = CHECK_ICONS[checks]
  const label = t(`worktrees.pr.checks.${checks}`)
  return <span title={label} className="shrink-0">
    <Icon size={18} aria-label={label} className={tone} />
  </span>
}

/**
 * Pull requests in three lists, on a phone: the whole space's, or a project's (`projectId`), where
 * every row is of one repository and needs no heading. Larger screens have `PullTable`.
 */
export function PullList({ projectId, query }: { projectId: string | null; query: string }) {
  const t = useTranslate()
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
    <Tabs label={t('pulls.title')} value={tab} onChange={setTab} tabs={PULL_TABS.map((value) => ({ value, label: label(value) }))}>
      <div className="-mt-2 pb-4" data-pull-list={tab}>
        {lists?.hiddenBySso ? <div className="p-2"><Banner tone="caution">{t('pulls.sso')}</Banner></div> : null}
        {error && !pulls ? <LoadError retry={retry} /> : !pulls ? <LinesLoading label={t('pulls.loading')} /> : groups.length === 0 ? <ListNote>{none}</ListNote>
          : groups.map((group) => <Group key={group.key} group={group} projectId={projectId} />)}
        {tab === 'all' && lists?.unreadable.length ? <Note text={t('pulls.unreadable', { repos: lists.unreadable.join(', ') })} /> : null}
        {tab === 'all' && lists?.truncated.length ? <Note text={t('pulls.truncated', { repos: lists.truncated.join(', ') })} /> : null}
      </div>
    </Tabs>
  )
}

function Note({ text }: { text: string }) {
  return <p className="px-4 pt-3 text-xs break-words text-ink-faint phone:type-13 md:px-6">{text}</p>
}

/** The whole feature rests on the account's own token: say where it goes. */
export function GitHubNeeded() {
  const t = useTranslate()
  return <EmptyState alone icon={<KeyRound size={22} />} title={t('pulls.connect.title')} description={t('pulls.connect.text')}
    action={<Link to="/settings/git" className={buttonClass({ size: 'sm' })}>{t('pulls.connect.action')}</Link>} />
}

function Group({ group, projectId }: { group: PullGroup; projectId: string | null }) {
  return (
    <section aria-label={group.name}>
      {projectId ? null : (
        <h3 className="list-heading">
          {group.project ? <ProjectMark project={group.project} size={16} /> : null}
          <span className="truncate">{group.name}</span>
        </h3>
      )}
      <ul>
        {group.pulls.map((pull) => <li key={pullKey(pull)}><Row pull={pull} projectId={projectId} /></li>)}
      </ul>
    </section>
  )
}

function Row({ pull, projectId }: { pull: PullRequestSummaryDto; projectId: string | null }) {
  const t = useTranslate()
  const note = pullNote(pull)
  const about = `#${pull.number} · ${pull.mine ? t('pulls.you') : pull.author ?? t('pulls.ghost')} · ${relativeDate(pull.updatedAt)}`
  return (
    <Link to={pullPath(pull, projectId)} data-pull={pullKey(pull)} className="list-line">
      <PullIcon draft={pull.draft} size={20} />
      <span className="list-line-text">
        <span className="list-line-title line-clamp-2 whitespace-normal text-ink wrap-anywhere">{pull.title}</span>
        <span className="list-line-detail"><span className="truncate">{about}</span></span>
        {note ? <span className={cx('type-13 block leading-[1.35]', NOTE_TONES[note.tone])}>{t(note.key)}</span> : null}
      </span>
      <PullChecks checks={pull.checks} />
    </Link>
  )
}
