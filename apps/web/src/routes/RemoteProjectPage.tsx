import { ChevronLeft, ChevronRight, Monitor, PanelRight } from 'lucide-react'
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router-dom'
import { remoteAgentLabel, RemoteAgentIcon } from '../components/machines/RemoteAgent'
import { PageNotFound } from '../components/PageLoading'
import { TurnActivity } from '../components/chat/TurnActivity'
import { WallKeys } from '../components/wall/WallKeys'
import { RemoteConversation, type ReadingActions } from '../components/machines/RemoteConversation'
import { RemoteReferences } from '../lib/machine-follow'
import { setPanelOpen } from '../lib/panel'
import { RemoteWorkspace } from '../components/machines/RemoteWorkspace'
import { RemoteComposer } from '../components/machines/RemoteComposer'
import { RemoteColumn, useRemoteList } from '../components/machines/RemoteColumn'
import { BarInfo } from '../components/phone/PhoneScreen'
import { Banner, BarPiece, Button, Page, PageBar, PageBody, Screen, ScreenHeader, Tag, cx } from '../components/ui'
import type { RemoteTab } from '../lib/remote-file-space'
import { useFeatures } from '../lib/features'
import { useTranslate } from '../lib/i18n'
import { canStartRemote } from '../lib/machine-draft'
import { useMachineThread, useMachineTimeline } from '../lib/machines'
import { usePhoneBack, useWaitingElsewhere } from '../lib/phone-nav'
import { remoteLocation, type RemoteLocation } from '../lib/remote-path'
import { useViewMemory } from '../lib/view-memory'
import { usePhoneLayout } from '../lib/viewport'

export function RemoteProjectPage() {
  const t = useTranslate()
  const { pathname } = useLocation()
  const location = remoteLocation(pathname)
  const phone = usePhoneLayout()
  if (!location) return <PageNotFound title={t('project.notFound')} />
  if (phone && !location.sessionId && !location.draft) return <RemoteColumn key={location.root} location={location} phone />
  return <RemoteThread key={pathname} location={location} phone={phone} />
}

export function RemoteThread({ location, phone, onClose, onPlaced }: {
  location: RemoteLocation; phone: boolean; onClose?: () => void; onPlaced?: () => void
}) {
  const { projectId, sessionId: id, root } = location
  const t = useTranslate()
  const navigate = useNavigate()
  const back = usePhoneBack()
  const waiting = useWaitingElsewhere()
  const enabled = useFeatures()
  const { link, title: project, data, liveList, error, refresh } = useRemoteList(location)
  const [visit, remember] = useViewMemory(location.space, { last: '' })
  const [pages, setPages] = useState<number[]>([])
  const before = pages.at(-1)
  const live = useMachineTimeline(location, liveList?.timeline === 1)
  const timeline = !live.denied && liveList?.timeline === 1 ? live.read.data : undefined
  const legacy = data && (data.timeline !== 1 || timeline?.unavailable)
  const thread = useMachineThread(location.linkId, projectId, legacy ? id : undefined, before)
  const current = legacy && !thread.error && !error ? thread.data : undefined
  const body = useRef<HTMLElement>(null)
  const following = useRef(true)
  const device = link?.name ?? t('features.machines')
  const supportsReferences = liveList?.references === 1 && !live.denied
  const references = useMemo(() => projectId && supportsReferences ? {
    projectId, linkId: location.linkId, sessionId: id, project, device, root,
  } : null, [projectId, supportsReferences, location.linkId, id, project, device, root])
  const session = timeline?.session ?? current?.session
  const title = session?.title || (location.draft ? t(projectId ? 'machines.new' : 'discussions.new') : project)
  const running = session?.status === 'running'
  const awaiting = session?.status === 'awaiting_input'
  const activity = running && !before ? t('machines.working', { name: device }) : null
  const canStart = canStartRemote(data, projectId)
  const canWrite = id ? data?.writable && current?.writable && !before : canStart && location.draft
  const denied = location.draft && data && !canStart
  const failed = error ?? live.read.error?.message ?? thread.error?.message ?? (denied ? t('error.machine_denied') : null)
  const last = current?.messages.at(-1)?.seq

  useLayoutEffect(() => {
    if (session && visit.last !== session.id) remember({ last: session.id })
  }, [remember, session, visit.last])

  useLayoutEffect(() => {
    const node = body.current
    if (node && following.current) node.scrollTop = node.scrollHeight
  }, [last, before, current?.pending, activity, awaiting])

  if (!id && !location.draft && data) {
    const first = data.sessions.find(row => row.id === visit.last) ?? data.sessions[0]
    if (first) return <Navigate to={root + '/c/' + first.id} replace />
    if (canStart) return <Navigate to={root + '/new'} replace />
  }

  const context = t('machines.projectOn', { name: project, machine: device })
  // A long project name must never hide where the next message will run.
  const destination = id ? <><bdi>{device}</bdi> · <bdi>{project}</bdi></> : context
  const screen = id ? <Monitor aria-hidden size={12} className="shrink-0" /> : null
  const access = (timeline?.writable ?? current?.writable ?? data?.writable) === false ? <Tag>{t('machines.authorized')}</Tag> : null
  const mark = session ? <RemoteAgentIcon names={liveList?.customAgents} agent={session.agent} size={phone ? 24 : 20} /> : <Monitor aria-hidden size={20} />
  const writable = !!(liveList?.writable && (id ? timeline?.writable : location.draft))
  const tabs: RemoteTab[] = []
  if (liveList && !live.denied && (id ? !!timeline?.page : !!projectId)) {
    const rights = liveList.access ?? []
    if (liveList.files === 1) tabs.push('files')
    if (projectId && rights.includes('git') && enabled('git')) tabs.push('git')
    if (projectId && writable && rights.includes('terminal') && enabled('terminals')) tabs.push('terminals')
    if (projectId && writable && rights.includes('actions') && enabled('terminals')) tabs.push('actions')
    if (id && writable && timeline?.page?.subagents === 1) tabs.push('agents')
    if (id && writable && rights.includes('preview') && enabled('previews')) tabs.push('preview')
  }
  // A new discussion can stage attachments before it has a directory.
  const canAttach = writable && !live.denied && liveList?.files === 1 && (location.draft || !!timeline?.page)
  const workspace = (content: ReactNode) => <RemoteReferences.Provider value={references}>{tabs.length > 0 || canAttach
    ? <RemoteWorkspace location={location} canAttach={canAttach} agentNames={liveList?.customAgents} agentLive={tabs.includes('agents') ? live : undefined} device={device} running={running} tabs={tabs} writable={writable}
        manage={writable && !!liveList?.access?.includes('entries')}>
        {content}
      </RemoteWorkspace> : content}</RemoteReferences.Provider>
  const header = (actions?: ReadingActions) => phone
    ? <ScreenHeader lined={location.draft} title={title} mark={mark} back={onClose ? { label: t('wall.session.back'), go: onClose } : back} waiting={waiting}
        detail={<>{screen}<span className="truncate" title={context}>{destination}</span>{access}</>}
        actions={<><BarInfo label={t('features.machines')}>{t('machines.openHint')}</BarInfo>{actions?.phone}
          {tabs.length > 0 && <button type="button" className="screen-bar-button" data-panel-toggle="" aria-label={t(tabs.length === 1 && tabs[0] === 'files' ? 'panel.tab.files' : 'conversation.panel.open')}
            onClick={() => setPanelOpen(true)}><PanelRight aria-hidden /></button>}</>} />
    : <PageBar within={!!onClose} panel={tabs.length > 0} {...actions?.desktop} data-conversation-toolbar={actions ? '' : undefined} mark={mark} context={<BarPiece icon={screen}>{destination}</BarPiece>} belongs={context} title={title} badge={access} hint={t('machines.openHint')}>
        {onClose && id ? <WallKeys path={root + '/c/' + id} close={onClose} /> : null}
      </PageBar>
  if (timeline?.page && liveList && id) return workspace(<RemoteConversation
    inForeground={!!onClose} onPlaced={onPlaced} live={live} data={timeline} page={timeline.page} list={liveList} {...{ header, project, device, location }} />)
  const Frame = phone ? Screen : Page
  const composer = canWrite && !failed && data ? (
    <RemoteComposer location={location} project={project} list={data} thread={current} threadReadAt={thread.dataUpdatedAt} device={device} activity={activity}
      onSubmitted={result => {
        following.current = true
        setPages([])
        if (!id) void navigate(root + '/c/' + result.id, { replace: true })
      }} />
  ) : null
  if (location.draft && composer) return workspace(<Frame data-remote-thread={root} data-draft-screen={phone ? '' : undefined}
    className={phone ? 'min-w-0 flex-1' : '@container/thread relative min-w-0 flex-1 pb-safe'}>
    {header()}
    {composer}
  </Frame>)
  return workspace(<Frame data-remote-thread={root} className="min-w-0 flex-1">
    {header()}
    <PageBody width="read" ref={body} contentClassName="flex flex-col gap-5 phone:px-4 phone:py-4"
      onScroll={event => {
        const node = event.currentTarget
        following.current = node.scrollHeight - node.clientHeight - node.scrollTop < 50
      }}>
        {failed ? <><Banner tone="caution">{failed}</Banner>
          <Button className="self-start" size="sm" variant="secondary" onClick={() => void (error ? refresh() : live.read.error ? live.read.refetch() : thread.refetch())}>{t('machines.retry')}</Button></>
          : current ? <>
            {timeline?.unavailable && <Banner tone="caution">{t('machines.historyUnavailable')}</Banner>}
            {current.before ? <Button className="self-center" variant="ghost" size="sm" icon={<ChevronLeft size={14} />} onClick={() => {
              following.current = true
              setPages([...pages, current.before!])
            }}>{t('machines.older')}</Button> : null}
            {current.messages.map(message => <article key={message.seq} data-remote-message={message.role}
              className={cx('min-w-0 text-sm phone:text-base', message.role === 'user' && 'sg-bubble sg-user-bubble max-w-[85%] self-end rounded-lg rounded-br-sm border px-3.5 py-2.5 shadow-card')}>
              {message.role === 'user' ? <h2 className="sr-only">{t('machines.you')}</h2>
                : <h2 className="mb-1.5 flex items-center gap-1.5 text-13 font-semibold text-ink-soft">
                    <RemoteAgentIcon names={data?.customAgents} agent={current.session.agent} size={16} />{remoteAgentLabel(current.session.agent, data?.customAgents)}
                  </h2>}
              <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{message.text}</p>
            </article>)}
            {!current.messages.length && !activity ? <p className="text-sm text-ink-soft">{t('machines.noMessages')}</p> : null}
            {before ? <Button className="self-center" variant="ghost" size="sm" icon={<ChevronRight size={14} />} onClick={() => {
              following.current = true
              setPages(pages.slice(0, -1))
            }}>{t('machines.newer')}</Button> : null}
            {activity ? <TurnActivity label={activity} /> : null}
            {!before && awaiting ? <Banner tone="caution">{t('machines.answerThere')}</Banner> : null}
            {!before && current.pending ? <p role="status" className="text-sm text-ink-soft">{t('machines.queued', { name: device })}</p> : null}
          </> : !data || id ? <p role="status" className="text-sm text-ink-soft">{t('machines.loading')}</p>
            : !location.draft ? <p className="text-sm text-ink-soft">{t(projectId ? 'machines.empty' : 'discussions.empty')}</p> : null}
    </PageBody>
    {composer}
  </Frame>)
}
