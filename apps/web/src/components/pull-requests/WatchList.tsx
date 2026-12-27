import { ExternalLink, GitPullRequest, History, Settings2 } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { conversationPath, type PullRequestWatchDto } from '@sillage/protocol'
import { formatMoment } from '../../lib/dates'
import { useTranslate } from '../../lib/i18n'
import { usePullRequests, watching } from '../../lib/pull-requests'
import { usePhoneLayout } from '../../lib/viewport'
import { Badge, Banner, Button, cx, EmptyState, Select, TabStrip } from '../ui'
import { WatchChecks, WatchDialog, WatchIcon, watchStatus } from './WatchDialog'

type Filter = 'all' | 'active' | 'paused' | 'ended'
function priority(row: PullRequestWatchDto) {
  return row.state === 'paused' ? 0 : row.state === 'active' ? 1 : 2
}

export function WatchList({ projectId }: { projectId?: string }) {
  const t = useTranslate()
  const { data, error, isPending } = usePullRequests({})
  const [detail, setDetail] = useState<string>()
  const [filter, setFilter] = useState<Filter>('all')
  const phone = usePhoneLayout()
  if (isPending) return phone ? null : <p role="status" className="text-sm text-ink-faint">{t('pr.loading')}</p>
  if (error) return <div className="phone:px-4"><Banner>{error.message}</Banner></div>
  const rows = projectId ? data.filter((row) => row.projectId === projectId) : data
  const visible = rows.filter((row) => filter === 'all' || (filter === 'ended' ? !watching(row) : row.state === filter))
    .sort((a, b) => priority(a) - priority(b))
  const selected = rows.find((row) => row.id === detail)
  const dialog = selected ? <WatchDialog watches={[selected]} initial={selected.id} onClose={() => setDetail(undefined)} /> : null
  const filters = [
    { value: 'all' as const, label: t('pr.all') }, { value: 'active' as const, label: t('pr.state.active') },
    { value: 'paused' as const, label: t('pr.state.paused') }, { value: 'ended' as const, label: t('pr.ended') },
  ]
  if (phone) {
    if (rows.length === 0) return <EmptyState alone icon={<GitPullRequest />} title={t('pr.empty')} description={t('pr.empty.hint')} />
    return <>
      <TabStrip look="chips" label={t('pr.filter')} className="px-4 pb-1" value={filter} onChange={setFilter} items={filters} />
      {visible.length === 0 ? <EmptyState alone icon={<GitPullRequest />} title={t('pr.empty')} /> : (
        <ul>{visible.map((row) => (
          <li key={row.id}>
            <button type="button" className="list-line w-full" onClick={() => setDetail(row.id)}>
              <WatchIcon watch={row} size={24} />
              <span className="list-line-text">
                <span className="list-line-title">{row.repo}#{row.number}</span>
                <span className="list-line-detail">
                  <span className={cx('shrink-0', row.state === 'paused' && 'text-caution')}>{watchStatus(row)}</span>
                  <span className="truncate">· {[row.projectName, row.conversationTitle].filter(Boolean).join(' · ')}</span>
                </span>
                {row.issue ? <span className="type-13 block text-caution">{t(`pr.issue.${row.issue}`)}</span> : null}
              </span>
              <span className="list-line-end"><WatchChecks watch={row} compact /></span>
            </button>
          </li>
        ))}</ul>
      )}
      {dialog}
    </>
  }
  return <div className="flex flex-col gap-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="flex items-center gap-2 text-sm font-medium">{t('pr.watches')}<Badge>{visible.length}</Badge></span>
      <Select<Filter> placeholder={t('pr.filter')} value={filter} onChange={setFilter} options={filters} />
    </div>
    {!visible.length ? <EmptyState icon={<GitPullRequest size={22} />} title={t('pr.empty')} description={!rows.length ? t('pr.empty.hint') : undefined} /> :
      <ul className="surface divide-y divide-line rounded-lg border border-line">
        {visible.map((row) => (
          <li key={row.id} className="flex flex-col gap-2 p-4 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <WatchIcon watch={row} />
              <a className="inline-flex min-w-0 items-center gap-1 font-medium hover:text-accent hover:underline" href={row.url} target="_blank" rel="noreferrer">
                <span className="truncate">{row.repo}#{row.number}</span><ExternalLink className="shrink-0 text-ink-faint" size={13} />
              </a>
              <Badge tone={row.state === 'paused' ? 'caution' : row.state === 'active' ? 'accent' : 'neutral'}>{watchStatus(row)}</Badge>
              {row.draft ? <Badge>{t('worktrees.pr.draft')}</Badge> : null}
              <span className="ml-auto"><WatchChecks watch={row} /></span>
            </div>
            <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs">
              <Link className="inline-flex min-w-0 items-center gap-1 text-ink-soft hover:underline" title={t('pr.project')} to={`/p/${row.projectId}?section=pullRequests`}>
                <Settings2 className="shrink-0" size={13} /><span className="truncate">{row.projectName}</span>
              </Link>
              <Link className="truncate text-accent hover:underline" to={conversationPath({ id: row.conversationId, projectId: row.projectId })}>
                {row.conversationTitle || t('pr.session')}
              </Link>
            </div>
            {row.issue ? <p className="text-xs text-caution">{t(`pr.issue.${row.issue}`)}</p> : null}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-ink-faint">{row.checkedAt ? `${t('pr.lastCheck')} · ${formatMoment(row.checkedAt)}` : t('pr.firstCheck')}</span>
              <Button size="sm" variant="ghost" icon={<History size={14} />} onClick={() => setDetail(row.id)}>{t('pr.detail')}</Button>
            </div>
          </li>
        ))}
      </ul>}
    {dialog}
  </div>
}
