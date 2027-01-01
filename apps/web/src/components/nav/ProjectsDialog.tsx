import type { ProjectDto } from '@sillage/protocol'
import { GitBranch, Plus, Search, SlidersHorizontal, Users } from 'lucide-react'
import { useRef, useState, type KeyboardEvent } from 'react'
import { activityTone, type ActivityCounts } from '../../lib/activity'
import { useTranslate } from '../../lib/i18n'
import type { RailProjects } from '../../lib/rail-projects'
import { scoreMatch } from '../../lib/search'
import { useMediaQuery, usePhoneLayout } from '../../lib/viewport'
import { giveFocus } from '../../lib/focus-ring'
import { homeRelativePath } from '../../lib/home-path'
import { useInstance } from '../../lib/instance'
import { fieldAttributes } from '../../lib/field-kind'
import { ProjectMark } from '../ProjectMark'
import { Button, IconButton, Segmented, StripSearch, Tag, cx } from '../ui'
import * as Sheet from '../ui/Sheet'
import type { RemoteProject } from '../../lib/machines'
import { RemoteProjectChoice, RemoteChoiceStatus, useRemoteChoices } from '../machines/RemoteProjectChoice'
import { RailToggle } from './RailToggle'
import { countsLabel } from './shared'

type Filter = 'all' | 'kept' | 'others'

export interface ProjectsProps {
  projects: ProjectDto[]
  rail: RailProjects
  currentId: string | undefined
  /** Project ids, most recently visited first. */
  recent: string[]
  countsOf: (projectId: string) => ActivityCounts
  onOpenRemote: (project: RemoteProject) => void
  onOpenProject: (project: ProjectDto) => void
  onCreate: () => void
  onSettings: (project: ProjectDto) => void
}

/**
 * Every project at a glance: where each lives, what it holds and what waits there, with the same
 * rail button as the rail's own panel. That panel is the quick way; this is the full list, and the
 * place a new project starts from.
 */
export function ProjectsDialog({ open, onOpenChange, ...projects }: ProjectsProps & { open: boolean; onOpenChange: (open: boolean) => void }) {
  const left = useRef(false)
  const leave = (action: () => void) => { left.current = true; onOpenChange(false); action() }
  const phone = usePhoneLayout()
  const Projects = phone ? PhoneProjects : DeskProjects
  return (
    <Sheet.Root open={open} onOpenChange={onOpenChange}>
      <Sheet.Content size="tall" width={phone ? '42rem' : 'browse'} dirty={false} data-projects-dialog className="max-h-[84dvh]"
        onOpenAutoFocus={() => { left.current = false }}
        // Opened from the panel of the rail, which is gone: the key that opened that one takes the focus.
        onCloseAutoFocus={(event) => {
          const key = left.current ? null : document.querySelector<HTMLElement>('[data-nav-add-project]')
          if (!key || document.activeElement !== document.body) return
          event.preventDefault()
          giveFocus(key)
        }}>
        <Projects {...projects} onOpenRemote={project => leave(() => projects.onOpenRemote(project))} onOpenProject={(project) => leave(() => projects.onOpenProject(project))} onCreate={() => leave(projects.onCreate)} onSettings={(project) => leave(() => projects.onSettings(project))} />
      </Sheet.Content>
    </Sheet.Root>
  )
}

/** Mounted with the dialog, so each opening starts from an empty search and the rail as it stands. */
function useProjectsList({ projects, rail, recent }: Pick<ProjectsProps, 'projects' | 'rail' | 'recent'>) {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  // Rows keep the order they opened in: adding one to the rail must not move it from under the pointer.
  const [keptOnOpen] = useState<ReadonlySet<string>>(() => new Set(rail.kept.map((project) => project.id)))
  const list = useRef<HTMLUListElement>(null)
  const needle = query.trim()
  const remote = useRemoteChoices(needle, filter)
  const visited = (project: ProjectDto) => { const index = recent.indexOf(project.id); return index === -1 ? recent.length : index }
  // The rail's projects in its order, then the others, latest visited first.
  const ordered = [...projects.filter((project) => keptOnOpen.has(project.id)), ...projects.filter((project) => !keptOnOpen.has(project.id)).sort((a, b) => visited(a) - visited(b))]
  const shown = ordered.filter((project) => (filter === 'all' || (filter === 'kept') === rail.isKept(project.id)) && (!needle || scoreMatch(project.name, needle) !== null))
  return {
    query, setQuery, filter, setFilter, list, shown, remote, needle,
    /** In the search: down to the list, or straight to its first line. */
    searchKeys: (event: KeyboardEvent) => {
      if (event.nativeEvent.isComposing) return
      const first = list.current?.querySelector<HTMLButtonElement>('[data-project-choice]')
      if (event.key === 'ArrowDown') { event.preventDefault(); first?.focus() }
      if (event.key === 'Enter') { event.preventDefault(); first?.click() }
    },
    listKeys: (event: KeyboardEvent) => {
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
      const choices = Array.from(list.current?.querySelectorAll<HTMLButtonElement>('[data-project-choice]') ?? [])
      const index = choices.indexOf((event.target as HTMLElement).closest('li')?.querySelector('[data-project-choice]') as HTMLButtonElement)
      if (index < 0) return
      event.preventDefault()
      choices[(index + (event.key === 'ArrowDown' ? 1 : choices.length - 1)) % choices.length]?.focus()
    },
  }
}

function DeskProjects({ projects, rail, currentId, recent, countsOf, onOpenProject, onOpenRemote, onCreate, onSettings }: ProjectsProps) {
  const t = useTranslate()
  const { data: instance } = useInstance()
  const { query, setQuery, filter, setFilter, list, shown, remote, needle, searchKeys, listKeys } = useProjectsList({ projects, rail, recent })
  return (
    <>
      <Sheet.Header title={t('shell.projects.heading')} hint={t('shell.projects.hint')} />
      <div className="flex h-15 shrink-0 items-center gap-3 border-b border-line px-5">
        <StripSearch autoFocus value={query} onChange={setQuery} label={t('shell.switcher.search')} onKeyDown={searchKeys} />
        <Segmented low label={t('shell.projects.filter')} value={filter} onChange={setFilter} options={[
          { value: 'all', label: t('shell.projects.filter.all'), text: t('shell.projects.filter.all'), count: projects.length + remote.projects.length },
          { value: 'kept', label: t('shell.rail.picker.kept'), text: t('shell.rail.picker.kept') },
          { value: 'others', label: t('shell.projects.filter.others'), text: t('shell.projects.filter.others') },
        ]} />
        <Button className="ml-auto" icon={<Plus size={16} />} onClick={onCreate}>{t('projects.create.title')}</Button>
      </div>
      <ul ref={list} className="min-h-80 flex-1 overflow-y-auto overscroll-contain px-3 pt-2 pb-3" onKeyDown={listKeys}>
        {shown.map((project) => {
          const counts = countsOf(project.id)
          const tone = activityTone(counts)
          return (
            <li key={project.id} className="flex items-center gap-2 rounded-lg pr-2 transition-colors focus-within:bg-surface-high hover:bg-surface-high" data-project-line={project.id}>
              <button type="button" data-project-choice aria-current={project.id === currentId ? true : undefined} onClick={() => onOpenProject(project)}
                className="flex h-15 min-w-0 flex-1 items-center gap-3 rounded-lg px-2 text-left text-xs outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset">
                <ProjectMark project={project} size={32} />
                <span className="grid min-w-0 flex-1 gap-0.5 text-ink-faint">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate text-sm font-medium text-ink">{project.name}</span>
                    {/* Mark only shared projects: private is normal and a lock on every project adds no information. */}
                    {project.visibility === 'shared' ? <Users size={12} className="shrink-0" aria-label={t('shell.project.shared')} /> : null}
                    {project.id === currentId ? <Tag tone="accent">{t('shell.projects.current')}</Tag> : null}
                  </span>
                  <span className="flex min-w-0 items-center gap-1.5 font-mono text-11">
                    <span className="truncate" title={project.workspacePath}>{homeRelativePath(project.workspacePath, instance?.homeDir)}</span>
                    {project.git ? <><GitBranch size={12} className="ml-1 shrink-0" aria-hidden="true" /><span className="max-w-40 shrink-0 truncate">{project.git.branch}</span></> : null}
                  </span>
                </span>
                {tone ? <span className="flex shrink-0 items-center gap-1.5 text-ink-soft"><span aria-hidden className={cx('nav-inline-dot', `nav-tone-${tone}`)} />{countsLabel(counts, t)}</span> : null}
                <span className="w-26 shrink-0 text-right text-ink-faint tabular-nums">{t(project.conversationCount === 1 ? 'shell.projects.sessions.one' : 'shell.projects.sessions', { count: project.conversationCount })}</span>
              </button>
              <RailToggle project={project} rail={rail} />
              <IconButton size="sm" label={t('shell.project.settings')} onClick={() => onSettings(project)}><SlidersHorizontal size={16} /></IconButton>
            </li>
          )
        })}
        {remote.matches.map(project => <li key={project.root} data-project-line={project.space}>
          <RemoteProjectChoice project={project} open={onOpenRemote} />
        </li>)}
        {remote.pending || remote.failures.length || remote.pinError || remote.error ? <li><RemoteChoiceStatus /></li> : null}
        {shown.length === 0 && remote.empty && <li role="status" className="px-2 py-4 text-13 text-ink-faint">
          {t(projects.length + remote.projects.length === 0 ? 'shell.projects.empty' : !needle && filter === 'others' ? 'shell.projects.allKept' : 'shell.switcher.empty')}
        </li>}
      </ul>
    </>
  )
}

function PhoneProjects({ projects, rail, currentId, recent, countsOf, onOpenProject, onOpenRemote, onCreate, onSettings }: ProjectsProps) {
  const t = useTranslate()
  const { query, setQuery, filter, setFilter, list, shown, remote, needle, searchKeys, listKeys } = useProjectsList({ projects, rail, recent })
  const touch = useMediaQuery('(pointer: coarse)')
  const keptLabel = t('phoneNav.projects.kept')

  return (
    <>
      <Sheet.Header title={<>{t('shell.projects.heading')} <span className="text-xs font-normal text-ink-faint tabular-nums">{projects.length + remote.projects.length}</span></>} hint={t('phoneNav.projects.hint')}>
        <Button size="sm" icon={<Plus size={15} />} onClick={onCreate}>{t('projects.create.title')}</Button>
      </Sheet.Header>
      <div className="flex shrink-0 flex-wrap items-center gap-2 px-5 py-3 max-md:px-4">
        <div className="flex min-w-48 flex-1 items-center gap-2 rounded-md border border-line bg-sunken px-3 focus-within:border-accent">
          <Search size={15} className="shrink-0 text-ink-faint" />
          <input {...fieldAttributes('search')} enterKeyHint="go" autoFocus={!touch} value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t('shell.switcher.search')} aria-label={t('shell.switcher.search')}
            className="h-9 min-w-0 flex-1 bg-transparent text-sm outline-none pointer-coarse:h-11 pointer-coarse:text-base"
            onKeyDown={searchKeys} />
        </div>
        <Segmented label={t('shell.projects.filter')} value={filter} onChange={setFilter} options={[
          { value: 'all', label: t('shell.projects.filter.all'), text: t('shell.projects.filter.all') },
          { value: 'kept', label: keptLabel, text: keptLabel },
          { value: 'others', label: t('shell.projects.filter.others'), text: t('shell.projects.filter.others') },
        ]} />
      </div>
      <ul ref={list} className="sg-sheet-body border-t border-line p-2" onKeyDown={listKeys}>
        {shown.map((project) => {
          const counts = countsOf(project.id)
          const tone = activityTone(counts)
          const sessions = t(project.conversationCount === 1 ? 'shell.projects.sessions.one' : 'shell.projects.sessions', { count: project.conversationCount })
          return (
            <li key={project.id} className="flex items-center gap-1 rounded-lg pr-1.5 transition-colors focus-within:bg-surface-high hover:bg-surface-high">
              <button type="button" data-project-choice aria-current={project.id === currentId ? true : undefined} onClick={() => onOpenProject(project)}
                className="flex min-h-14 min-w-0 flex-1 items-center gap-3 rounded-lg px-2.5 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-accent">
                <ProjectMark project={project} size={36} />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5 text-sm font-medium">
                    <span className="truncate">{project.name}</span>
                    {/* Mark only shared projects: private is normal and a lock on every project adds no information. */}
                    {project.visibility === 'shared' ? <Users size={12} className="shrink-0 text-ink-faint" aria-label={t('shell.project.shared')} /> : null}
                    {project.id === currentId ? <span className="shrink-0 rounded bg-accent-wash px-1.5 text-[0.625rem] leading-4 font-medium text-accent">{t('shell.projects.current')}</span> : null}
                  </span>
                  <span className="mt-0.5 flex items-center gap-1.5 text-xs text-ink-faint">
                    <span className="truncate font-mono text-[0.6875rem]" title={project.workspacePath}>{project.workspacePath}</span>
                    {project.git ? <span className="flex shrink-0 items-center gap-1 max-sm:hidden"><GitBranch size={11} /><span className="max-w-32 truncate">{project.git.branch}</span></span> : null}
                    <span className="shrink-0 tabular-nums max-sm:hidden">· {sessions}</span>
                  </span>
                </span>
                {tone ? <span className="flex shrink-0 items-center gap-1.5 text-xs text-ink-soft"><span aria-hidden className={cx('nav-inline-dot', `nav-tone-${tone}`)} /><span className="max-sm:sr-only">{countsLabel(counts, t)}</span></span> : null}
              </button>
              <RailToggle project={project} rail={rail} />
              <IconButton size="sm" label={t('shell.project.settings')} onClick={() => onSettings(project)}><SlidersHorizontal size={15} /></IconButton>
            </li>
          )
        })}
        {remote.matches.map(project => <li key={project.root} data-project-line={project.space}>
          <RemoteProjectChoice project={project} open={onOpenRemote} />
        </li>)}
        {remote.pending || remote.failures.length || remote.pinError || remote.error ? <li><RemoteChoiceStatus /></li> : null}
        {shown.length === 0 && remote.empty && <li role="status" className="px-2 py-10 text-center text-sm text-ink-faint">
          {t(projects.length + remote.projects.length === 0 ? 'shell.projects.empty' : !needle && filter === 'others' ? 'phoneNav.projects.allKept' : 'shell.switcher.empty')}
        </li>}
      </ul>
    </>
  )
}
