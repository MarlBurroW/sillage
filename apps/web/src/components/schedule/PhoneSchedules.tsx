import type { ProjectDto } from '@sillage/protocol'
import { CalendarClock, Layers, ListFilter, Plus } from 'lucide-react'
import { useId } from 'react'
import { useTranslate } from '../../lib/i18n'
import { useUnreadableNotice } from '../../lib/unreadable'
import { AutomationRow } from '../phone/AutomationRow'
import { ListNote } from '../phone/ListNote'
import { PhoneScreen } from '../phone/PhoneScreen'
import { ProjectMark } from '../ProjectMark'
import { PhoneWatches } from '../pull-requests/PhoneWatches'
import { Banner, EmptyState, Menu, MenuItem, ScreenButton, TabStrip } from '../ui'
import { tabId } from '../ui/TabStrip'
import { AutomationGroupMark } from './AutomationGroupMark'
import { NewAutomationItems } from './NewAutomationItems'
import type { SchedulePageModel } from './use-schedule-page'

/** The automations on a phone, of one project or of all of them. */
export function PhoneSchedules({ page }: { page: SchedulePageModel }) {
  const t = useTranslate()
  const panel = useId()
  const unreadable = useUnreadableNotice('schedules')
  const { query, project, routeProject, personal, filter, tasks, groups, creatable, filterGroups, setFilter, pulls, tabbed, openTab, memory, setEditing, editTask } = page
  const shown = pulls ? 'pulls' : 'tasks'
  const choices = pulls ? creatable.map((entry) => ({ key: entry.id, project: entry })) : filterGroups
  const name = (group: { project: ProjectDto | null }) => group.project?.name ?? t('schedule.personal')
  const tabs = [{ value: 'tasks' as const, label: t('pr.tasks') }, { value: 'pulls' as const, label: t('pr.watches') }]
  return (
    <PhoneScreen title={t('schedule.title')} memory={memory} onRefresh={() => query.refetch()}
      mark={routeProject && project ? <ProjectMark project={project} size={26} /> : undefined}
      detail={routeProject ? project?.name : undefined}
      row={tabbed ? <TabStrip look="segments" label={t('schedule.title')} items={tabs} value={shown} onChange={openTab} panel={panel} /> : undefined}
      actions={<>
        {!routeProject && (choices.length > 1 || filter) ? (
          <Menu scrollable trigger={<ScreenButton label={t('schedule.filter')} aria-pressed={Boolean(filter)} className={filter ? 'text-accent' : undefined}><ListFilter /></ScreenButton>}>
            {[{ key: null, label: t('schedule.filter.all'), icon: <Layers size={16} /> }, ...choices.map((group) => ({ key: group.key, label: name(group), icon: <AutomationGroupMark project={group.project} size={16} /> }))].map((choice) => (
              <MenuItem key={choice.key ?? 'all'} icon={choice.icon} onSelect={() => setFilter(choice.key)}>
                <span className={choice.key === filter ? 'text-accent' : undefined}>{choice.label}</span>
              </MenuItem>
            ))}
          </Menu>
        ) : null}
        {pulls ? null : project || routeProject || personal ? (
          <ScreenButton label={t('schedule.new')} disabled={!project && !personal} onClick={() => setEditing({ project: project ?? null })}><Plus /></ScreenButton>
        ) : (
          <Menu scrollable trigger={<ScreenButton label={t('schedule.new')}><Plus /></ScreenButton>}>
            <NewAutomationItems projects={creatable} onSelect={(chosen) => setEditing({ project: chosen })} />
          </Menu>
        )}
      </>}>
      <div {...(tabbed ? { id: panel, role: 'tabpanel', 'aria-labelledby': tabId(panel, shown) } : {})}>{pulls ? <PhoneWatches projectId={personal ? undefined : filter ?? undefined} /> : <>
        {query.isError ? <div className="px-4 pb-2"><Banner>{t('schedule.loadError')}</Banner></div> : null}
        {query.isPending ? null : tasks.length === 0 ? (
          <EmptyState alone icon={<CalendarClock />} title={unreadable ?? t(personal ? 'schedule.emptyPersonal' : filter ? 'schedule.empty' : 'schedule.emptyAll')} description={t('schedule.emptyHint')} />
        ) : groups.filter((group) => !filter || group.key === filter).map((group) => (
          <section key={group.key} aria-label={name(group)} data-automation-group={name(group)}>
            {/* Inside a project, the bar already names it. */}
            {routeProject ? null : (
              <h2 className="list-heading"><AutomationGroupMark project={group.project} size={18} /><span className="min-w-0 truncate">{name(group)}</span><span className="font-normal">{group.tasks.length}</span></h2>
            )}
            <ul>{group.tasks.map((task) => <AutomationRow key={task.id} task={task} onEdit={() => editTask(task)} />)}</ul>
          </section>
        ))}
        {unreadable && tasks.length > 0 ? <ListNote>{unreadable}</ListNote> : null}
      </>}</div>
    </PhoneScreen>
  )
}
