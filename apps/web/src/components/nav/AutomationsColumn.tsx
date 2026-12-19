import type { ScheduledTaskDto } from '@sillage/protocol'
import { Plus, Search, Webhook, X } from 'lucide-react'
import { useRef, useState, type ComponentPropsWithRef } from 'react'
import { NavLink, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { relativeDate } from '../../lib/dates'
import { useNow } from '../../lib/now'
import { useTranslate } from '../../lib/i18n'
import { useProjects } from '../../lib/projects'
import { PERSONAL_TASKS, SCHEDULE_STATE_LABELS, SCHEDULE_STATE_TONES, scheduleState, tasksByProject, useSchedules } from '../../lib/schedules'
import { NewAutomationItems } from '../schedule/NewAutomationItems'
import { Tooltip } from '../ui/Tooltip'
import { IconButton, Menu, cx } from '../ui'
import { ColumnHead, ColumnHeading, useNavChrome } from './chrome'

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
  const { onNavigate } = useNavChrome()
  const { data: schedules } = useSchedules()
  const { data: projects } = useProjects()
  // The rows' "in 2 hours" age with the clock, not only when the list is refetched with changes.
  useNow(60_000)
  const [filterOpen, setFilterOpen] = useState(false)
  const [filter, setFilter] = useState('')
  const filterInput = useRef<HTMLInputElement>(null)
  const all = schedules ?? []
  const listed = pathname === '/automations'
  const shown = listed ? params.get('project') : null

  // A task is remembered by its name, by what it asks, or by its group.
  const query = filter.trim().toLocaleLowerCase()
  const groups = tasksByProject(all, projects ?? []).map((group) => ({ ...group, name: group.project?.name ?? t('schedule.personal') })).flatMap((group) => {
    if (!query || group.name.toLocaleLowerCase().includes(query)) return [group]
    const tasks = group.tasks.filter((task) => [task.name, task.prompt].some((text) => text.toLocaleLowerCase().includes(query)))
    return tasks.length ? [{ ...group, tasks }] : []
  })
  const creatable = (projects ?? []).filter((project) => project.archivedAt === null)
  const toggleFilter = () => {
    setFilterOpen((value) => !value)
    setFilter('')
    if (!filterOpen) requestAnimationFrame(() => filterInput.current?.focus())
  }

  return (
    <>
      <ColumnHead title={t('schedule.title')} actions={<>
        <IconButton label={t('schedule.column.filter')} size="sm" aria-expanded={filterOpen} onClick={toggleFilter}><Search size={14} /></IconButton>
        <Menu scrollable trigger={<AddButton label={t('schedule.new')} />}>
          <NewAutomationItems projects={creatable} onSelect={(project) => { navigate(`/automations?new=${project?.id ?? PERSONAL_TASKS}`); onNavigate() }} />
        </Menu>
      </>} />
      {filterOpen && <div className="sidebar-session-filter"><Search size={14} /><input ref={filterInput} type="search" value={filter} onChange={(event) => setFilter(event.target.value)} onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); setFilterOpen(false); setFilter('') } }} aria-label={t('schedule.column.search')} placeholder={t('schedule.column.search')} /><IconButton label={t('shell.sessions.clear')} size="sm" onClick={() => { setFilter(''); filterInput.current?.focus() }}><X size={13} /></IconButton></div>}
      <div className="nav-column-scroll nav-column-sections" data-sidebar-automations>
        {groups.map((group) => (
          <section key={group.key} aria-label={group.name} data-automation-project={group.name}>
            <ColumnHeading label={group.name} count={group.tasks.length}
              link={{ to: `/automations?project=${group.key}`, current: shown === group.key, onClick: onNavigate }} />
            <ul className="flex flex-col gap-px">
              {group.tasks.map((task) => <AutomationRow key={task.id} task={task} onNavigate={onNavigate} />)}
            </ul>
          </section>
        ))}
        {!all.length && schedules ? <p className="px-3 py-3 text-xs text-ink-faint">{t('schedule.emptyAll')}</p> : null}
        {query && all.length > 0 && !groups.length ? <p role="status" className="px-3 py-3 text-xs text-ink-faint">{t('schedule.column.noResults')}</p> : null}
      </div>
    </>
  )
}

function AutomationRow({ task, onNavigate }: { task: ScheduledTaskDto; onNavigate: () => void }) {
  const t = useTranslate()
  const state = scheduleState(task)
  const label = t(SCHEDULE_STATE_LABELS[state])
  // What a glance needs: when a waiting task runs next, otherwise its state (paused, failing…).
  const aside = task.webhook ? null : state === 'waiting' && task.nextRunAt !== null ? relativeDate(task.nextRunAt) : label
  return (
    <li>
      <NavLink
        to={`/automations/${task.id}`}
        onClick={onNavigate}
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
