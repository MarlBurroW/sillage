import '../../styles/automations.css'
import { CalendarClock, Layers, Plus, SlidersHorizontal } from 'lucide-react'
import { useState } from 'react'
import type { ScheduledTaskDto } from '@sillage/protocol'
import { useTranslate } from '../../lib/i18n'
import { usePullRequests } from '../../lib/pull-requests'
import { lastActualRun, runFailed } from '../../lib/schedules'
import { useUnreadableNotice } from '../../lib/unreadable'
import { useViewMemory } from '../../lib/view-memory'
import { hasWords, typedWords } from '../../lib/typed-words'
import { ProjectPanelRow } from '../panel/ProjectPanelRow'
import { WatchesDesk } from '../pull-requests/WatchesDesk'
import { BarPiece, Button, ListCard, ListCards, Page, PageBar, PageBody, PageNotice, PageState, PageStrip, Segmented, StripSearch, StripSpace, type BarKey } from '../ui'
import { ProjectFilter } from './ProjectFilter'
import { taskCadence } from './run-words'
import type { TaskAsks } from './TaskMenu'
import { TaskTable } from './TaskTable'
import { TaskWindows, type TaskWindow } from './TaskWindows'
import { useTaskActs } from './use-task-acts'
import type { SchedulePageModel } from './use-schedule-page'

type Shown = 'all' | 'failed' | 'paused'
const SHOWN: Record<Shown, (task: ScheduledTaskDto) => boolean> = {
  all: () => true,
  failed: (task) => runFailed(lastActualRun(task)),
  paused: (task) => !task.enabled,
}

/**
 * The automations of a project beside its column, or of all of them on a page alone: the same lines,
 * under the name of their project, with a search and filters. Followed pull requests have the second
 * tab; a follow-up starts from a conversation, so that tab creates nothing.
 */
export function DeskSchedules({ page }: { page: SchedulePageModel }) {
  const t = useTranslate()
  const { project, projects, routeProject, personal, pulls, tabbed, query, tasks, groups, creatable, filter, filterGroups } = page
  const unreadable = useUnreadableNotice('schedules')
  const watches = usePullRequests({}, pulls || tabbed)
  const acts = useTaskActs()
  const [over, setOver] = useState<TaskWindow>(null)
  const [{ search, shown }, setView] = useViewMemory('automations', { search: '', shown: 'all' as Shown })
  const watched = watches.data?.filter((watch) => !filter || personal || watch.projectId === filter).length
  const asks: TaskAsks = {
    edit: page.editTask,
    review: (task) => setOver({ window: 'review', task }),
    remove: (task) => setOver({ window: 'remove', task }),
  }

  const create = () => page.setEditing({ project: project ?? null, anywhere: !routeProject })
  const creates = { icon: <Plus size={16} />, label: t('schedule.new'), onSelect: create, disabled: Boolean(routeProject) && !project, data: { 'data-new-automation': '' } }
  const nothing = {
    icon: <CalendarClock />, title: unreadable ?? t(personal ? 'schedule.emptyPersonal' : filter ? 'schedule.empty' : 'schedule.emptyAll'), text: t('automations.empty.text'),
    action: <Button size="sm" icon={<Plus size={16} />} disabled={creates.disabled} data-new-automation="" onClick={create}>{t('schedule.new')}</Button>,
  }
  const keys: BarKey[] = routeProject ? [
    ...(pulls ? [{ id: 'rules', icon: <SlidersHorizontal size={18} />, label: t('pr.project'), to: `/p/${routeProject}?section=pullRequests` }] : []),
    { id: 'all', icon: <Layers size={18} />, label: t('schedule.all'), to: pulls ? '/automations?tab=pulls' : '/automations', data: { 'data-all-automations': '' } },
  ] : []

  const wanted = typedWords(search)
  const found = routeProject ? groups.filter((group) => group.key === routeProject) : groups.filter((group) => !filter || group.key === filter).map((group) => ({
    ...group,
    tasks: group.tasks.filter((task) => SHOWN[shown](task) && hasWords(wanted, task.name, task.prompt, group.project?.name ?? t('schedule.personal'), taskCadence(task))),
  })).filter((group) => group.tasks.length > 0)
  const showAll = () => { setView({ search: '', shown: 'all' }); page.setFilter(null) }

  const view = (
    <Page className={routeProject ? 'flex-1' : undefined}>
      <PageBar<'tasks' | 'pulls'> panel={Boolean(routeProject)} mark={<CalendarClock size={20} />} title={t('schedule.title')} belongs={routeProject ? project?.name : undefined}
        context={routeProject && project ? <BarPiece to={`/p/${project.id}`} wide>{project.name}</BarPiece> : undefined}
        hint={t(pulls ? 'automations.followed.hint' : routeProject ? 'automations.hint' : 'automations.hint.all')}
        count={tabbed ? undefined : pulls ? watched : query.data ? tasks.length : undefined}
        tabs={tabbed ? [
          { value: 'tasks', label: t('pr.tasks'), count: query.data ? tasks.length : undefined },
          { value: 'pulls', label: t('pr.watches'), count: watched },
        ] : undefined}
        tab={pulls ? 'pulls' : 'tasks'} tabsLabel={t('schedule.title')} onTab={page.openTab} keys={keys}
        // An empty page carries its action itself.
        primary={pulls || (query.data && tasks.length === 0) ? null : creates} />
      {pulls ? (
        <WatchesDesk query={watches} projectId={personal ? null : filter} memory={page.memory}
          filter={routeProject ? null : <ProjectFilter value={personal ? null : filter} groups={creatable.map((entry) => ({ key: entry.id, project: entry }))} onChange={page.setFilter} />} />
      ) : <>
        {unreadable && tasks.length > 0 ? <PageNotice>{unreadable}</PageNotice> : null}
        {/* There from the first image: nothing under it moves once the automations are known. */}
        {!routeProject && (groups.length > 0 || filter || query.isPending) ? (
          <PageStrip>
            <StripSearch value={search} onChange={(value) => setView({ search: value })} label={t('automations.search')} disabled={query.isPending} />
            {filterGroups.length > 1 || filter ? <ProjectFilter value={filter} groups={filterGroups} onChange={page.setFilter} /> : null}
            <StripSpace />
            <Segmented<Shown> low label={t('automations.show')} value={shown} onChange={(value) => setView({ shown: value })} options={[
              { value: 'all', label: t('automations.show.all') },
              { value: 'failed', label: t('automations.show.failed'), count: tasks.filter(SHOWN.failed).length },
              { value: 'paused', label: t('automations.show.paused'), count: tasks.filter(SHOWN.paused).length },
            ]} />
          </PageStrip>
        ) : null}
        <PageBody width="manage" memory={page.memory}>
          <PageState query={{ ...query, data: projects ? query.data : undefined }} rows={5} tall table={routeProject ? true : 'titled'} failed={t('automations.failed')} icon={<CalendarClock size={22} />}
            empty={tasks.length === 0 ? nothing : found.length === 0 && { title: t('automations.none.shown'), text: t('automations.none.shown.text'), action: <Button size="sm" variant="secondary" onClick={showAll}>{t('automations.showAll')}</Button> }}
            filter={tasks.length > 0 && search.trim() ? { text: search.trim(), onClear: () => setView({ search: '' }) } : null}>
            <ListCards>
              {found.map((group, index) => {
                const name = group.project?.name ?? t('schedule.personal')
                return (
                  <ListCard key={group.key} content="bare" data-automation-group={name} {...(routeProject ? {} : { title: name, count: group.tasks.length, hint: group.project ? undefined : t('automations.personal.hint') })}>
                    <TaskTable label={name} tasks={group.tasks} acts={acts} asks={asks} head={index === 0} />
                  </ListCard>
                )
              })}
            </ListCards>
          </PageState>
        </PageBody>
      </>}
      <TaskWindows over={over} onClose={() => setOver(null)} />
    </Page>
  )
  return routeProject ? <ProjectPanelRow projectId={routeProject}>{view}</ProjectPanelRow> : view
}
