import { GitPullRequest } from 'lucide-react'
import { useState } from 'react'
import type { PullRequestWatchDto } from '@sillage/protocol'
import { useTranslate } from '../../lib/i18n'
import { usePullRequests, watching } from '../../lib/pull-requests'
import { Banner, cx, EmptyState, TabStrip } from '../ui'
import { WatchDialog } from './WatchDialog'
import { WatchChecks, WatchIcon, watchStatus } from './watch-marks'

type Filter = 'all' | 'active' | 'paused' | 'ended'
function priority(row: PullRequestWatchDto) {
  return row.state === 'paused' ? 0 : row.state === 'active' ? 1 : 2
}

/** The pull requests being followed, on a phone: a tap on one opens what its follow-up did. */
export function PhoneWatches({ projectId }: { projectId?: string }) {
  const t = useTranslate()
  const { data, error, isPending } = usePullRequests({})
  const [detail, setDetail] = useState<string>()
  const [filter, setFilter] = useState<Filter>('all')
  if (isPending) return null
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
