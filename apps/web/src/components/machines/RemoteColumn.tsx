import { MACHINE_LIMIT, type MachineActivity } from '@sillage/protocol'
import { Archive, FolderInput, Pencil, CheckCheck, ChevronLeft, ChevronRight, Monitor, MoreHorizontal, Plus, RefreshCw, Star } from 'lucide-react'
import { useState } from 'react'
import { Link, NavLink, useLocation } from 'react-router-dom'
import { ApiRequestError, outOfReach } from '../../lib/api'
import { opensHere } from '../../lib/activity'
import type { RemoteSession } from '../../lib/machine-activity'
import { canStartRemote } from '../../lib/machine-draft'
import { useMachineMark } from '../../lib/machine-follow'
import { SessionOriginBadge } from '../SessionOriginBadge'
import { SessionTime } from '../phone/SessionTime'
import { useFeature } from '../../lib/features'
import { useTranslate } from '../../lib/i18n'
import { namedLink, useMachineActivity, useMachines } from '../../lib/machines'
import { remoteLocation, type RemoteLocation } from '../../lib/remote-path'
import { type RemoteAgentNames, RemoteAgentIcon } from './RemoteAgent'
import { TopicLabel } from '../TopicMark'
import { WorktreeStateIcon } from '../WorktreeTag'
import { ColumnHeading, FoldKey, useColumnScroll } from '../nav/chrome'
import { SearchButton } from '../phone/BarSearch'
import { PhoneScreen } from '../phone/PhoneScreen'
import { ProjectStrip } from '../phone/ProjectStrip'
import { Banner, Button, ContextMenu, ContextMenuItem, Menu, MenuItem, IconButton, InfoHint, SideDot, SideList, SideRow, Tag, buttonClass } from '../ui'
import { RemoteArchives, RemoteSessionEdit, type SessionEdit } from './RemoteSessionActions'
import { RemoteProjectMark } from './RemoteProjectMark'

type Row = MachineActivity['sessions'][number]
const statuses = {
  awaiting_input: 'signal.awaiting', running: 'signal.running', error: 'signal.error', interrupted: 'signal.interrupted', idle: 'machines.idle',
} as const

export function useRemoteList(location: RemoteLocation, offset = 0) {
  const t = useTranslate()
  const machines = useMachines()
  const source = machines.data?.links.find(entry => entry.id === location.linkId)
  const link = source && namedLink(source, machines.data!.links)
  const query = useMachineActivity(location.linkId, location.projectId, offset, !!link)
  // A missed list refresh should not unmount a live conversation with an answer in progress.
  // Never reuse a snapshot after a refusal, a missing project or a disconnected link.
  const failed = machines.error ?? query.error
  const temporary = failed && (outOfReach(failed) || (failed instanceof ApiRequestError && failed.code === 'machine_offline'))
  const outdated = (query.data?.accessVersion ?? 0) < (link?.accessVersion ?? 0)
  const last = link && !outdated && (!failed || temporary) ? query.data : undefined
  const project = last?.projects.find(p => p.id === location.projectId)
  const unavailable = last && (location.projectId ? !project : !last.personal)
  const liveList = unavailable ? undefined : last
  const error = machines.error?.message ?? (machines.data && !link ? t('error.machine_missing') : query.error?.message)
    ?? (unavailable ? t('error.machine_denied') : null)
  return {
    link, data: failed ? undefined : liveList, liveList, project, error,
    title: location.projectId ? project?.name ?? t('machines.remoteProjects') : t('machines.personal'),
    refresh: () => !link || machines.error ? machines.refetch() : query.refetch(),
    refreshing: machines.isFetching || query.isFetching,
  }
}

function TreeHint({ tree }: { tree?: Row['tree'] }) {
  const t = useTranslate()
  if (!tree) return null
  const label = t(`worktrees.state.${tree.state}`)
  return <InfoHint label={label} glyph={<WorktreeStateIcon state={tree.state} size={16} />}>
    {[label, tree.branch].filter(Boolean).join(' · ')}
  </InfoHint>
}

export function RemotePlace({ session }: { session: RemoteSession }) {
  const t = useTranslate()
  const name = session.project?.name ?? t('machines.personal')
  return <>
    <Monitor aria-hidden size={12} className="shrink-0" />
    <bdi className="max-w-[68%] truncate" data-remote-host="">{session.device}</bdi>
    <bdi className="truncate">· {name}</bdi>
  </>
}

/** One row for a project's session and for the same session across projects. */
export function RemoteRow({ row, names, root, device, current, phone, session, to, onOpen, marked = true }: {
  row: Row; device?: string; names: RemoteAgentNames; root: string; current?: boolean; phone?: boolean
  session?: RemoteSession; to?: string; onOpen?: () => void; marked?: boolean
}) {
  const t = useTranslate()
  const mark = useMachineMark()
  const [edit, setEdit] = useState<SessionEdit>()
  const dialog = edit && row.organize ? <RemoteSessionEdit edit={edit} close={() => setEdit(undefined)} /> : null
  const tree = useFeature('worktrees') && row.tree ? <TreeHint tree={row.tree} /> : null
  const path = session?.path ?? root + '/c/' + row.id
  const status = session?.background && row.status !== 'awaiting_input' ? 'running' : row.status
  const label = t(statuses[status])
  const color = status === 'awaiting_input' ? 'var(--sg-caution)' : status === 'running' ? 'var(--sg-accent)' : 'var(--sg-critical)'
  const title = row.title || row.agent
  const origin = row.origin ? <SessionOriginBadge origin={row.origin} /> : null
  const star = row.marks?.favorite ? <Star size={12} role="img" aria-label={t('shell.favorites.heading')} className="shrink-0" /> : null
  const menu = (Item: typeof ContextMenuItem | typeof MenuItem) => {
    const location = remoteLocation(path)
    if (!row.marks || !location?.sessionId) return null
    const { unreadAt, favorite } = row.marks
    const choose = (kind: SessionEdit['kind']) => setEdit({ kind, location, session: row, device: session?.device ?? device ?? '' })
    return <>
      {unreadAt > 0 && <Item icon={<CheckCheck size={14} />} disabled={mark.isPending}
        onSelect={() => mark.mutate({ location, change: { read: unreadAt } })}>{t('activityList.markRead')}</Item>}
      <Item icon={<Star size={14} />} disabled={mark.isPending}
        onSelect={() => mark.mutate({ location, change: { favorite: !favorite } })}>
        {t(favorite ? 'shell.conversation.unfavorite' : 'shell.conversation.favorite')}
      </Item>
      {row.organize ? <>
        {row.topic !== undefined && location.projectId && <Item icon={<FolderInput size={14} />} onSelect={() => choose('topic')}>
          {t('shell.topics.moveTo')}
        </Item>}
        <Item icon={<Pencil size={14} />} opensField onSelect={() => choose('rename')}>{t('shell.rename')}</Item>
        <Item icon={<Archive size={14} />} disabled={row.organize.archiveSeq === null} onSelect={() => choose('archive')}>
          {t('shell.conversation.archive')}
        </Item>
      </> : null}
    </>
  }
  const key = session?.remote.sessionId ?? row.id
  const detail = session ? <RemotePlace session={session} /> : row.topic ? <TopicLabel topic={row.topic} /> : undefined
  if (phone) {
    const unread = marked && !!row.marks?.unreadAt
    const working = status === 'running'
    const line = <li data-remote-session={key} data-phone-session={session?.id} className="flex items-center pr-3">
      <Link to={path} className="list-line min-w-0 flex-1" data-unread={status === 'awaiting_input' || unread || (working && !!session) || undefined} data-current={current || undefined}>
        <RemoteAgentIcon agent={row.agent} names={names} size={24} />
        <span className="list-line-text">
          <span className="flex min-w-0 items-center gap-1.5"><span className="list-line-title">{title}</span>{star}</span>
          <span className="list-line-detail">{detail ?? label}</span>
        </span>
        <SessionTime updatedAt={row.updatedAt} working={working ? label : undefined}
          since={session ? session.statusChangedAt ?? row.updatedAt : undefined} waiting={status === 'awaiting_input'}
          unread={unread} problem={status === 'error' || status === 'interrupted' ? label : undefined} />
        {origin}
      </Link>
      {tree}
    </li>
    return row.marks ? <><ContextMenu title={title} trigger={line}>{menu(ContextMenuItem)}</ContextMenu>{dialog}</> : line
  }
  return <><SideRow data-remote-session={key} data-sidebar-session={session?.id ?? path} icon={<RemoteAgentIcon agent={row.agent} names={names} size={16} />}
    title={title} to={to ?? path} current={current} age={row.updatedAt} tree={tree} star={star} tail={origin} unread={!!row.marks?.unreadAt}
    detail={detail}
    onClick={event => {
      if (!onOpen || !opensHere(event)) return
      event.preventDefault()
      onOpen()
    }}
    menu={menu(ContextMenuItem)}
    actions={row.marks ? <Menu trigger={<IconButton size="sm" label={t('shell.conversation.actions')} data-session-menu=""><MoreHorizontal size={16} /></IconButton>}>{menu(MenuItem)}</Menu> : undefined}
    state={status === 'idle' ? null : <SideDot label={label} color={color} />} />{dialog}</>
}

export function RemoteColumn({ location, phone = false }: { location: RemoteLocation; phone?: boolean }) {
  const t = useTranslate()
  const [offset, setOffset] = useState(0)
  const [archives, showArchives] = useState(false)
  const { link, title, project, data, error, refresh, refreshing } = useRemoteList(location, offset)
  const list = useColumnScroll(location.space + ':' + offset)
  const active = remoteLocation(useLocation().pathname)
  const rows = data?.sessions.map(row => (
    <RemoteRow key={row.id} row={row} device={link?.name} names={data.customAgents} root={location.root} phone={phone}
      current={active?.root === location.root && active.sessionId === row.id} />
  ))
  const step = (value: number) => {
    setOffset(value)
    if (list.current) list.current.scrollTop = 0
  }
  const pages = offset || data?.more ? <div className="flex justify-between gap-2 p-2">
    {offset ? <Button variant="ghost" size="sm" icon={<ChevronLeft size={14} />} onClick={() => step(offset - MACHINE_LIMIT)}>{t('machines.previous')}</Button> : null}
    {data?.more ? <Button className="ml-auto" variant="ghost" size="sm" onClick={() => step(offset + MACHINE_LIMIT)}>{t('machines.next')}<ChevronRight size={14} /></Button> : null}
  </div> : null
  const state = error ? <div className="space-y-2 p-3"><Banner tone="caution">{error}</Banner>
    <Button size="sm" variant="secondary" onClick={() => void refresh()}>{t('machines.retry')}</Button></div>
    : !data || !rows?.length ? <p className="px-4 py-5 text-sm text-ink-soft" role="status">{t(!data ? 'machines.loading' : location.projectId ? 'machines.empty' : 'discussions.empty')}</p> : null
  const machine = link?.name ?? t('features.machines')
  const canOrganize = data?.writable && data.access?.includes('organize')
  const archiveButton = canOrganize && <IconButton size={phone ? 'md' : 'sm'} label={t('machines.archives')} onClick={() => showArchives(true)}>
    <Archive size={phone ? 18 : 14} />
  </IconButton>
  const dialog = canOrganize && archives && <RemoteArchives location={location} close={() => showArchives(false)} device={machine} />
  const access = data?.writable === false ? <Tag>{t('machines.authorized')}</Tag> : null
  const start = canStartRemote(data, location.projectId)
  // Personal lists sit one level below Discussions, without the bottom bar's New button.
  const newDiscussion = !location.projectId && start && (
    <Link className="screen-bar-button" to={location.root + '/new'} aria-label={t('discussions.new')} data-new-conversation="">
      <Plus aria-hidden />
    </Link>
  )
  if (phone) return (
    <PhoneScreen title={title} actions={<>{archiveButton}<SearchButton />{newDiscussion}</>} row={<span data-remote-host="" className="flex min-w-0 items-center gap-1.5 px-4 text-13 text-ink-soft"><Monitor size={14} aria-hidden />
      <span className="truncate">{machine}</span>{access}</span>} info={t('machines.openHint')}
      memory={location.space + ':' + offset} restore="always" onRefresh={refresh} refreshing={refreshing}>
      {location.projectId ? <ProjectStrip current={undefined} /> : null}
      {state}
      <ul>{rows}</ul>
      {dialog}
      {pages}
    </PhoneScreen>
  )
  return (
    <>
      <div className="project-banner">
        <div className="nav-column-head">
          <span className="nav-column-mark">{project ? <RemoteProjectMark project={project} size={34} /> : <Monitor aria-hidden size={20} />}</span>
          <h2>
            <span className="block truncate" title={title}>{title}</span>
            <span className="project-banner-path" title={machine}><span>{machine}</span></span>
          </h2>
          <span className="nav-column-actions"><FoldKey /></span>
        </div>
      </div>
      {start ?
        <NavLink to={location.root + '/new'} className={buttonClass({ size: 'sm', className: 'nav-new-conversation' })}>
          <Plus size={16} aria-hidden />{t(location.projectId ? 'machines.new' : 'discussions.new')}
        </NavLink> : null}
      <ColumnHeading label={t('shell.project.sessions')} count={data && !offset && !data.more ? rows?.length : undefined}>
        {access}{archiveButton}
        <IconButton size="sm" label={t('machines.refresh')} onClick={() => void refresh()} disabled={refreshing}><RefreshCw size={14} /></IconButton>
      </ColumnHeading>
      {dialog}
      <div ref={list} className="nav-column-scroll">
        {state}
        <SideList>{rows}</SideList>
        {pages}
      </div>
    </>
  )
}
