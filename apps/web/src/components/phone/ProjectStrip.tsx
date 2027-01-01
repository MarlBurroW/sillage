import { DndContext, closestCenter, type DragEndEvent } from '@dnd-kit/core'
import { restrictToHorizontalAxis, restrictToParentElement } from '@dnd-kit/modifiers'
import { SortableContext, horizontalListSortingStrategy, useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import type { ProjectDto } from '@sillage/protocol'
import { Minus, Plus, SlidersHorizontal } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import { activityTone, type ActivityCounts } from '../../lib/activity'
import { sessionsPath } from '../../lib/back-target'
import { useDragSaid } from '../../lib/drag-said'
import { dragSurface, useDragSensors } from '../../lib/drag-sensors'
import { edgeFade } from '../../lib/edge-fade'
import { useTranslate } from '../../lib/i18n'
import { swallowNextClick } from '../../lib/long-press'
import { useRailProjects, type RailProjects } from '../../lib/rail-projects'
import { usePrefetchTopics } from '../../lib/topics'
import { useNavModel } from '../nav/nav-model'
import { ProjectsDialog } from '../windows'
import { countsLabel } from '../nav/shared'
import { remoteLocation } from '../../lib/remote-path'
import { RemoteProjectMark } from '../machines/RemoteProjectMark'
import { ProjectMark } from '../ProjectMark'
import { ContextMenu, ContextMenuItem, ContextMenuSeparator, CountDot, cx } from '../ui'

/** What shows of the next mark beside the one on screen. */
const AROUND_PX = 24

/** How far the strip was moved: another project draws the whole page again. */
let left = 0

/**
 * The projects kept at hand, as marks one goes between, the one on screen ringed. The others are
 * behind « Add », which says when one of them has something to say.
 */
export function ProjectStrip({ current }: { current: ProjectDto | undefined }) {
  const t = useTranslate()
  const navigate = useNavigate()
  const { projects = [], visits, countsOf, reorder, remote } = useNavModel()
  const active = remoteLocation(useLocation().pathname)?.root
  const distant = remote.projects.filter(project => project.kept || project.root === active)
  const rail = useRailProjects(projects, visits, current?.id ?? null)
  const sensors = useDragSensors()
  const said = useDragSaid({
    name: (id) => rail.kept.find((project) => project.id === id)?.name ?? '',
    position: (id) => rail.kept.findIndex((project) => project.id === id) + 1,
  })
  usePrefetchTopics(rail.kept.map((project) => project.id))
  const [managing, setManaging] = useState(false)
  const strip = useRef<HTMLDivElement>(null)
  const shown = rail.visiting ? [...rail.kept, rail.visiting] : rail.kept
  const hidden = projects.filter((project) => !shown.includes(project)).map((project) => countsOf(project.id))
  hidden.push(...remote.projects.filter(p => !p.kept && p.root !== active).map(p => p.counts))
  const waiting = hidden.reduce((sum, counts) => sum + counts.awaiting, 0)
  const unread = hidden.some((counts) => counts.unread > 0)

  const ref = useCallback((node: HTMLDivElement | null) => {
    strip.current = node
    if (!node) return
    node.scrollLeft = left
    const keep = () => { left = node.scrollLeft }
    node.addEventListener('scroll', keep, { passive: true })
    const stops = [edgeFade(node), dragSurface(node), () => node.removeEventListener('scroll', keep)]
    return () => { for (const stop of stops) stop?.() }
  }, [])
  // The one on screen is always in sight, wherever it was chosen. Not scrollIntoView, which would
  // also move the list the strip sits in.
  useEffect(() => {
    const node = strip.current
    const mark = node?.querySelector('[aria-current]')?.getBoundingClientRect()
    if (!node || !mark) return
    const box = node.getBoundingClientRect()
    node.scrollLeft += Math.min(0, mark.left - box.left - AROUND_PX) + Math.max(0, mark.right - box.right + AROUND_PX)
  }, [current?.id, active, distant.length])

  // Against the address, not the page: the last one tapped may still be on its way.
  const open = (id: string) => { if (window.location.pathname !== sessionsPath(id)) void navigate(sessionsPath(id), { replace: true }) }
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    swallowNextClick()
    if (over && active.id !== over.id) reorder(rail.kept.map((project) => project.id), String(active.id), String(over.id))
  }

  return (
    <>
      <div ref={ref} className="phone-projects edge-fade" role="group" aria-label={t('phoneNav.projects')}>
        <DndContext sensors={sensors} collisionDetection={closestCenter} modifiers={[restrictToHorizontalAxis, restrictToParentElement]} onDragEnd={onDragEnd} onDragCancel={swallowNextClick} accessibility={said}>
          <SortableContext items={rail.kept.map((project) => project.id)} strategy={horizontalListSortingStrategy}>
            {shown.map((project) => (
              <Mark key={project.id} project={project} counts={countsOf(project.id)} current={project.id === current?.id} rail={rail} onOpen={() => open(project.id)} />
            ))}
          </SortableContext>
        </DndContext>
        {distant.map(project => {
          const tone = activityTone(project.counts)
          const name = t('machines.projectOn', { name: project.name, machine: project.link.name })
          return <ContextMenu key={project.root} title={name} trigger={
            <button type="button" className="phone-project" data-project-mark={project.space}
              aria-label={[name, countsLabel(project.counts, t)].filter(Boolean).join(' · ')}
              aria-current={project.root === active ? 'true' : undefined}
              onClick={() => { if (project.root !== active) void navigate(project.root, { replace: true }) }}>
              <span className="phone-project-mark">
                <RemoteProjectMark project={project} size={46} />
                {project.counts.awaiting ? <CountDot count={project.counts.awaiting} className="phone-project-count" />
                  : tone ? <i aria-hidden className="phone-project-dot" data-tone={tone} /> : null}
              </span>
              <span className="phone-project-name">{project.name}</span>
            </button>
          }>
            <ContextMenuItem icon={project.kept ? <Minus size={14} /> : <Plus size={14} />} onSelect={project.toggle}>
              {t(project.kept ? 'phoneNav.projects.unkeep' : 'phoneNav.projects.keep')}
            </ContextMenuItem>
          </ContextMenu>
        })}
        <button type="button" className="phone-project" onClick={() => setManaging(true)} data-add-project=""
          aria-label={[t('shell.projects.heading'), waiting > 0 ? t('shell.overview.awaitingCount', { count: waiting }) : null].filter(Boolean).join(' · ')}>
          <span className="phone-project-mark">
            <span className="phone-project-add"><Plus size={20} strokeWidth={1.9} aria-hidden /></span>
            {waiting > 0 ? <CountDot count={waiting} className="phone-project-count" /> : unread ? <i aria-hidden className="phone-project-dot" /> : null}
          </span>
          <span className="phone-project-name">{t('phoneNav.projects.add')}</span>
        </button>
      </div>
      <ProjectsDialog open={managing} onOpenChange={setManaging} projects={projects} rail={rail} currentId={current?.id} recent={visits.map((visit) => visit.projectId)} countsOf={countsOf}
        onOpenRemote={project => { void navigate(project.root, { replace: true }) }} onOpenProject={(project) => open(project.id)} onCreate={() => { void navigate('/projects/new') }} onSettings={(project) => { void navigate(`/p/${project.id}`) }} />
    </>
  )
}

function Mark({ project, counts, current, rail, onOpen }: { project: ProjectDto; counts: ActivityCounts; current: boolean; rail: RailProjects; onOpen: () => void }) {
  const t = useTranslate()
  const navigate = useNavigate()
  const kept = rail.isKept(project.id)
  const { listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: project.id, disabled: !kept })
  const tone = activityTone(counts)
  const state = countsLabel(counts, t)
  return (
    <ContextMenu title={project.name} trigger={
      <button ref={setNodeRef} type="button" {...listeners} style={{ transform: CSS.Transform.toString(transform), transition }}
        aria-label={state ? `${project.name} · ${state}` : project.name} aria-current={current ? 'true' : undefined} data-project-mark={project.id}
        onClick={onOpen} className={cx('phone-project', isDragging && 'z-10 opacity-90')}>
        <span className="phone-project-mark">
          <ProjectMark project={project} size={46} />
          {counts.awaiting > 0 ? <CountDot count={counts.awaiting} className="phone-project-count" />
            : tone ? <i aria-hidden className="phone-project-dot" data-tone={tone} /> : null}
        </span>
        <span className="phone-project-name">{project.name}</span>
      </button>
    }>
      <ContextMenuItem icon={<SlidersHorizontal size={14} />} onSelect={() => { void navigate(`/p/${project.id}`) }}>{t('shell.project.settings')}</ContextMenuItem>
      <ContextMenuSeparator />
      {kept
        ? <ContextMenuItem icon={<Minus size={14} />} disabled={!rail.canRemove} onSelect={() => rail.setKept(project, false)}>{t('phoneNav.projects.unkeep')}</ContextMenuItem>
        : <ContextMenuItem icon={<Plus size={14} />} onSelect={() => rail.setKept(project, true)}>{t('phoneNav.projects.keep')}</ContextMenuItem>}
    </ContextMenu>
  )
}
