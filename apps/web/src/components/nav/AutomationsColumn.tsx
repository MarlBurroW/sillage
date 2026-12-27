import { conversationPath, type PullRequestWatchDto, type ScheduledTaskDto } from '@sillage/protocol'
import { Plus, Search, Webhook, X } from 'lucide-react'
import { useRef, type ComponentPropsWithRef } from 'react'
import { NavLink, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { relativeDate } from '../../lib/dates'
import { useNow } from '../../lib/now'
import { useTranslate } from '../../lib/i18n'
import { useFeature } from '../../lib/features'
import { usePullRequests } from '../../lib/pull-requests'
import { WatchChecks, WatchIcon, watchStatus } from '../pull-requests/WatchDialog'
import { useProjects } from '../../lib/projects'
import { PERSONAL_TASKS, SCHEDULE_STATE_LABELS, SCHEDULE_STATE_TONES, scheduleState, tasksByProject, useSchedules } from '../../lib/schedules'
import { fieldAttributes } from '../../lib/field-kind'
import { useUnreadableNotice } from '../../lib/unreadable'
import { useViewMemory } from '../../lib/view-memory'
import { NewAutomationItems } from '../schedule/NewAutomationItems'
import { Tooltip } from '../ui/Tooltip'
import { IconButton, Menu, cx } from '../ui'
import { ColumnHead, ColumnHeading, useColumnScroll } from './chrome'

/** The state's tone as a dot, the colour its badge has on the task's card. */
const TONE_DOTS: Record<(typeof SCHEDULE_STATE_TONES)[keyof typeof SCHEDULE_STATE_TONES], string> = {
  accent: 'bg-accent animate-pulse',
  caution: 'bg-caution',
  neutral: 'bg-line-strong',
  critical: 'bg-critical',
  positive: 'bg-positive',
}

/**
 * Every automation the account sees, its personal ones first, then each project's, so one is found
 * without first finding its project. A row opens the task's page in this space; a group's heading,
 * the list filtered on it. Their runs are not listed: each task's page carries its history.
 */
export function AutomationsColumn() {
  const t = useTranslate()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const [params] = useSearchParams()
  const { data: schedules } = useSchedules()
  const unreadable = useUnreadableNotice('schedules')
  const { data: projects } = useProjects()
  // The rows' "in 2 hours" age with the clock, not only when the list is refetched with changes.
  useNow(60_000)
  const [{ filterOpen, filter }, setView] = useViewMemory('automations', { filterOpen: false as boolean, filter: '' })
  const list = useColumnScroll('automations')
  const filterInput = useRef<HTMLInputElement>(null)
  const all = schedules ?? []
  const listed = pathname === '/automations'
  const shown = listed ? params.get('project') : null
  const enableWatches = useFeature('pullRequestWatch')
  const enableTasks = useFeature('schedules')
  const pulls = listed && enableWatches && (!enableTasks || params.get('tab') === 'pulls')
  const search = t(pulls ? 'pr.search' : 'schedule.column.search')

  // A task is remembered by its name, by what it asks, or by its group.
  const query = filter.trim().toLocaleLowerCase()
  const groups = tasksByProject(all, projects ?? []).map((group) => ({ ...group, name: group.project?.name ?? t('schedule.personal') })).flatMap((group) => {
    if (!query || group.name.toLocaleLowerCase().includes(query)) return [group]
    const tasks = group.tasks.filter((task) => [task.name, task.prompt].some((text) => text.toLocaleLowerCase().includes(query)))
    return tasks.length ? [{ ...group, tasks }] : []
  })
  const creatable = (projects ?? []).filter((project) => project.archivedAt === null)
  const toggleFilter = () => {
    setView({ filterOpen: !filterOpen, filter: '' })
    if (!filterOpen) requestAnimationFrame(() => filterInput.current?.focus())
  }

  return (
    <>
      <ColumnHead title={t(pulls ? 'pr.watches' : 'schedule.title')} actions={<>
        <IconButton label={pulls ? search : t('schedule.column.filter')} size="sm" aria-expanded={filterOpen} onClick={toggleFilter}><Search size={14} /></IconButton>
        {!pulls ? <Menu scrollable trigger={<AddButton label={t('schedule.new')} />}>
          <NewAutomationItems projects={creatable} onSelect={(project) => navigate(`/automations?new=${project?.id ?? PERSONAL_TASKS}`)} />
        </Menu> : null}
      </>} />
      {filterOpen && <div className="sidebar-session-filter"><Search size={14} /><input {...fieldAttributes('search')} ref={filterInput} type="search" value={filter} onChange={(event) => setView({ filter: event.target.value })} onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); setView({ filterOpen: false, filter: '' }) } }} aria-label={search} placeholder={search} /><IconButton label={t('shell.sessions.clear')} size="sm" onClick={() => { setView({ filter: '' }); filterInput.current?.focus() }}><X size={13} /></IconButton></div>}
      {pulls ? <WatchGroups query={query} shown={shown} /> :
      <div ref={list} className="nav-column-scroll nav-column-sections" data-sidebar-automations>
        {groups.map((group) => (
          <section key={group.key} aria-label={group.name} data-automation-project={group.name}>
            <ColumnHeading label={group.name} count={group.tasks.length}
              link={{ to: `/automations?project=${group.key}`, current: shown === group.key }} />
            <ul className="flex flex-col gap-px">
              {group.tasks.map((task) => <AutomationRow key={task.id} task={task} />)}
            </ul>
          </section>
        ))}
        {!all.length && schedules && !unreadable ? <p className="px-3 py-3 text-xs text-ink-faint">{t('schedule.emptyAll')}</p> : null}
        {query && all.length > 0 && !groups.length ? <p role="status" className="px-3 py-3 text-xs text-ink-faint">{t('schedule.column.noResults')}</p> : null}
        {unreadable ? <p role="status" className="px-3 py-3 text-xs text-ink-faint">{unreadable}</p> : null}
      </div>}
    </>
  )
}

function WatchGroups({ query, shown }: { query: string; shown: string | null }) {
  const t = useTranslate()
  const { data } = usePullRequests({})
  const list = useColumnScroll('watches')
  const groups = new Map<string, { name: string; watches: PullRequestWatchDto[] }>()
  for (const row of data ?? []) {
    const names = [row.projectName, row.conversationTitle, row.branch, `${row.repo}#${row.number}`]
    if (query && !names.some((name) => name?.toLocaleLowerCase().includes(query))) continue
    if (!groups.has(row.projectId)) groups.set(row.projectId, { name: row.projectName, watches: [] })
    groups.get(row.projectId)!.watches.push(row)
  }
  return <div ref={list} className="nav-column-scroll nav-column-sections" data-sidebar-watches>
    {[...groups].map(([id, group]) => (
      <section key={id} aria-label={group.name}>
        <ColumnHeading label={group.name} count={group.watches.length}
          link={{ to: `/automations?tab=pulls&project=${id}`, current: id === shown }} />
        <ul className="flex flex-col gap-px">
          {group.watches.map((row) => (
            <li key={row.id}>
              <NavLink to={conversationPath({ id: row.conversationId, projectId: id })}
                className="sidebar-session nav-automation" title={`${row.repo}#${row.number} · ${watchStatus(row)}`}>
                <WatchIcon watch={row} size={13} /><span className="sr-only">{watchStatus(row)}</span>
                <span className="sidebar-session-title flex-1">#{row.number} · {row.conversationTitle || row.branch || row.repo}</span>
                <WatchChecks watch={row} compact />
              </NavLink>
            </li>
          ))}
        </ul>
      </section>
    ))}
    {data && !groups.size ? <p role="status" className="px-3 py-3 text-xs text-ink-faint">{t(query ? 'schedule.column.noResults' : 'pr.empty')}</p> : null}
  </div>
}

function AutomationRow({ task }: { task: ScheduledTaskDto }) {
  const t = useTranslate()
  const state = scheduleState(task)
  const label = t(SCHEDULE_STATE_LABELS[state])
  // What a glance needs: when a waiting task runs next, otherwise its state (paused, failing…).
  const aside = task.webhook ? null : state === 'waiting' && task.nextRunAt !== null ? relativeDate(task.nextRunAt) : label
  return (
    <li>
      <NavLink
        to={`/automations/${task.id}`}
        title={`${task.name} · ${label}`}
        data-automation={task.name}
        className={({ isActive }) => cx('sidebar-session nav-automation', isActive && 'sidebar-current')}
      >
        <span aria-hidden className={cx('size-1.5 shrink-0 rounded-full', TONE_DOTS[SCHEDULE_STATE_TONES[state]])} />
        <span className="sr-only">{label}</span>
        <span className="sidebar-session-title flex-1">{task.name}</span>
        {task.webhook ? <Webhook size={12} className="shrink-0 text-ink-faint" aria-label={t('automation.badge.webhook')} /> : null}
        {aside ? <span className="shrink-0 text-[0.6875rem] text-ink-faint">{aside}</span> : null}
      </NavLink>
    </li>
  )
}

/** The column's add button, a menu trigger with the column's quick tooltip. */
function AddButton({ label, ...props }: ComponentPropsWithRef<'button'> & { label: string }) {
  // Open, its menu stands where the tooltip would.
  const open = (props as { 'data-state'?: string })['data-state'] === 'open'
  return (
    <Tooltip label={label} side="bottom" disabled={open || undefined}>
      <button type="button" {...props} aria-label={label} className="sidebar-add-session disabled:opacity-45"><Plus size={16} /></button>
    </Tooltip>
  )
}
