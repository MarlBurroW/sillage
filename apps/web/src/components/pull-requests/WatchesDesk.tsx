import '../../styles/automations.css'
import { ExternalLink, GitPullRequest, History, MessageSquare, SlidersHorizontal } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { conversationPath, type AgentKind, type PullRequestWatchDto as Watch } from '@sillage/protocol'
import { useAllConversations } from '../../lib/conversations'
import { relativeDate } from '../../lib/dates'
import { useFeature } from '../../lib/features'
import { useTranslate } from '../../lib/i18n'
import { pullPath } from '../../lib/pull-request-inbox'
import { watching } from '../../lib/pull-requests'
import { useViewMemory } from '../../lib/view-memory'
import { hasWords, typedWords } from '../../lib/typed-words'
import { AgentIcon } from '../AgentIcon'
import { Button, ContextMenuItem, ContextMenuSeparator, IconButton, IconLink, ListCard, ListRow, PageBody, PageState, PageStrip, Segmented, StripSearch, StripSpace, Tag, Tooltip, type StateQuery } from '../ui'
import { WatchDialog } from './WatchDialog'
import { WatchIcon, WatchMark, checkStatus, watchStatus } from './watch-marks'

type Shown = 'all' | 'active' | 'paused' | 'ended'
/** The ones that wait for somebody first, then those at work. */
const rank = (watch: Watch) => (watch.state === 'paused' ? 0 : watch.state === 'active' ? 1 : 2)

/**
 * The pull requests an agent follows, in a project (`filter` null) or in all of them: the second tab
 * of the automations, strip and content. What stops one is said on its line; the rest is behind
 * « Détails du suivi ».
 */
export function WatchesDesk({ query, projectId, filter, memory }: {
  query: StateQuery<Watch[]>
  projectId: string | null
  /** The filter by project, across all of them. */
  filter: ReactNode
  memory: string
}) {
  const t = useTranslate()
  const [{ search, shown }, setView] = useViewMemory(`followed:${filter ? 'all' : projectId}`, { search: '', shown: 'all' as Shown })
  const [detail, setDetail] = useState<string | null>(null)
  const { data: conversations } = useAllConversations()
  const agents = useMemo(() => new Map(conversations?.map((entry) => [entry.id, entry.agent] as const)), [conversations])
  const rows = (query.data ?? []).filter((watch) => !projectId || watch.projectId === projectId)
  const wanted = typedWords(search)
  const visible = rows
    .filter((watch) => shown === 'all' || (shown === 'ended' ? !watching(watch) : watch.state === shown))
    .filter((watch) => hasWords(wanted, watch.projectName, watch.conversationTitle, watch.branch, `${watch.repo}#${watch.number}`))
    .sort((a, b) => rank(a) - rank(b))
  const open = rows.find((watch) => watch.id === detail)
  const showAll = () => setView({ search: '', shown: 'all' })
  return (
    <>
      {rows.length > 0 || filter || query.data === undefined ? (
        <PageStrip>
          {filter ? <><StripSearch value={search} onChange={(value) => setView({ search: value })} label={t('pr.search')} />{filter}<StripSpace /></> : null}
          <Segmented<Shown> low label={t('pr.filter')} value={shown} onChange={(value) => setView({ shown: value })} options={[
            { value: 'all', label: t('pr.all') }, { value: 'active', label: t('pr.state.active') },
            { value: 'paused', label: t('pr.state.paused') }, { value: 'ended', label: t('pr.ended') },
          ]} />
        </PageStrip>
      ) : null}
      <PageBody width="manage" memory={memory}>
        <PageState query={query} rows={3} tall failed={t('automations.followed.failed')} icon={<GitPullRequest size={22} />}
          empty={rows.length === 0 ? { title: t('pr.empty'), text: t('pr.empty.hint') } : visible.length === 0 && {
            title: t('pr.empty'), text: t('automations.followed.none'), action: <Button size="sm" variant="secondary" onClick={showAll}>{t('automations.showAll')}</Button>,
          }}
          filter={rows.length > 0 && search.trim() ? { text: search.trim(), onClear: () => setView({ search: '' }) } : null}>
          <ListCard oneStop aria-label={t('pr.watches')}>
            {visible.map((watch) => <WatchRow key={watch.id} watch={watch} project={filter ? watch.projectName : null} mark={agents.get(watch.conversationId)} onDetail={() => setDetail(watch.id)} />)}
          </ListCard>
        </PageState>
      </PageBody>
      {open ? <WatchDialog watches={[open]} initial={open.id} onClose={() => setDetail(null)} /> : null}
    </>
  )
}

function WatchRow({ watch, project, mark, onDetail }: { watch: Watch; project: string | null; mark?: AgentKind; onDetail: () => void }) {
  const t = useTranslate()
  const navigate = useNavigate()
  const readable = useFeature('pullRequests')
  const session = conversationPath({ id: watch.conversationId, projectId: watch.projectId })
  const rules = `/p/${watch.projectId}?section=pullRequests`
  const checked = watch.checkedAt ? t('automations.followed.checkedAt', { when: relativeDate(watch.checkedAt) }) : t('pr.firstCheck')
  return (
    <ListRow icon={<WatchIcon watch={watch} size={16} />} data-watch={`${watch.repo}#${watch.number}`}
      title={<span className="truncate tabular-nums">{watch.repo}#{watch.number}</span>}
      {...(readable ? { to: pullPath(watch, watch.projectId) } : { href: watch.url, target: '_blank', rel: 'noreferrer' })}
      tag={<><Tag tone={watch.state === 'paused' ? 'caution' : watch.state === 'active' ? 'accent' : undefined}>{watchStatus(watch)}</Tag>{watch.draft ? <Tag secondary>{t('worktrees.pr.draft')}</Tag> : null}</>}
      detail={watch.issue ? <span className="truncate text-caution">{t(`pr.issue.${watch.issue}`)}</span> : <>
        {mark ? <AgentIcon agent={mark} size={12} /> : null}
        <span className="truncate">{watch.conversationTitle || t('pr.session')}{project ? `, ${project}` : ''}</span>
      </>}
      menu={<>
        <ContextMenuItem icon={<History size={16} />} onSelect={onDetail}>{t('pr.detail')}</ContextMenuItem>
        <ContextMenuItem icon={<ExternalLink size={16} />} onSelect={() => window.open(watch.url, '_blank', 'noopener,noreferrer')}>{t('automations.followed.github')}</ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem icon={<MessageSquare size={16} />} onSelect={() => void navigate(session)}>{t('pr.session')}</ContextMenuItem>
        <ContextMenuItem icon={<SlidersHorizontal size={16} />} onSelect={() => void navigate(rules)}>{t('pr.project')}</ContextMenuItem>
      </>}
      trailing={<>
        <Tooltip label={<><p>{checkStatus(watch)}</p><p className="text-ink-faint">{checked}</p></>}><span className="watch-checks" aria-label={`${checkStatus(watch)}, ${checked}`} role="img"><WatchMark watch={watch} /><span className="watch-checks-words truncate">{checkStatus(watch)}</span></span></Tooltip>
        <IconLink size="sm" to={session} label={t('pr.session')}><MessageSquare size={16} /></IconLink>
        <IconLink size="sm" to={rules} label={t('pr.project')}><SlidersHorizontal size={16} /></IconLink>
        <IconButton size="sm" label={t('pr.detail')} data-watch-detail="" onClick={onDetail}><History size={16} /></IconButton>
      </>} />
  )
}
