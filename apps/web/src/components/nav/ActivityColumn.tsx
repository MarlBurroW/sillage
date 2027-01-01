import { benchmarkPath, type BenchmarkDto, type ConversationDto, type DecisionDto, type ProjectDto } from '@sillage/protocol'
import { CircleHelp, FlaskConical, LayoutGrid, RotateCcw } from 'lucide-react'
import type { MouseEvent } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { activitySectionOf, activityWallPath, opensHere, showOverWall, useWallFront, wallSessionPath, type FollowedEntry, type ActivitySession, type ActivitySection } from '../../lib/activity'
import { runLabel, type WaitingRun } from '../../lib/benchmarks'
import { useAllConversations } from '../../lib/conversations'
import { openDecision } from '../../lib/decisions'
import { useTranslate } from '../../lib/i18n'
import { useNow } from '../../lib/now'
import { queryKeys } from '../../lib/query-keys'
import { openRestartResumes } from '../../lib/restart-resume'
import { shadowedBySection, useSessionViews, viewName } from '../../lib/session-views'
import { useAnswered } from '../../lib/use-answered'
import { decisionQuestion } from '../decisions/decision-text'
import { decisionLeft } from '../decisions/DecisionSource'
import { RemoteRow } from '../machines/RemoteColumn'
import { ProjectAvatar } from '../ProjectAvatar'
import { IconLink, SideDot, SideLink, SideList, SideRow, Tooltip } from '../ui'
import { LoadError } from '../ui/Loading'
import { ColumnHead, ColumnHeading, useColumnScroll } from './chrome'
import { SessionListLoading } from './ProjectLoading'
import { SessionRow, type FavoriteMutation } from './SessionRow'

/**
 * The sessions across projects and what they ask, in one list: what waits on the user's answer,
 * what works, what changed unseen, and the sessions kept at hand. A new kind of question becomes a
 * row here, never another counter elsewhere in the navigation; a message that waits on nobody goes
 * to Notifications instead.
 *
 * The list drives the wall beside it: a heading fills it with its section, a row opens its session
 * over it.
 */
export function ActivityColumn({ awaiting, running, runningBenchmarks, waitingRuns, unread, decisions, cutSessions, favorites, projects, toggleFavorite }: {
  awaiting: FollowedEntry[]
  running: FollowedEntry[]
  runningBenchmarks: BenchmarkDto[]
  /** Benchmark runs blocked on a request: they open on the conversation that holds it. */
  waitingRuns: WaitingRun[]
  unread: FollowedEntry[]
  decisions: DecisionDto[]
  /** Sessions a restart cut that wait to be resumed: one row for all, answered in a dialog. */
  cutSessions: number
  /** Account bookmarks across projects, archived threads included: archiving must not hide them. */
  favorites: ActivitySession[]
  projects: ProjectDto[]
  toggleFavorite: FavoriteMutation
}) {
  const t = useTranslate()
  const list = useColumnScroll('activity')
  const location = useLocation()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const { views } = useSessionViews()
  const savedViews = views.filter((view) => !shadowedBySection(view))
  const onWall = location.pathname === '/wall'
  const shownView = onWall ? params.get('view') : null
  const shownSection = onWall && !shownView ? activitySectionOf(params) : null
  // Lit from the click: the address only says it once the window is on its way.
  const front = useWallFront()
  const opened = front === undefined ? onWall ? params.get('tile') : null : front

  const { isPending, refetch } = useAllConversations()
  // Decisions say how long they have been waiting, and how long is left.
  useNow(60_000)

  const byId = new Map(projects.map((project) => [project.id, project]))
  // A project the account can no longer read leaves the row without a second line.
  const projectOf = (conversation: ConversationDto) => conversation.projectId === null ? null : byId.get(conversation.projectId)
  const over = (id: string) => ({ to: wallSessionPath(id, location), current: opened === id })
  const rows = (entries: ActivitySession[]) => entries.map((conversation) => 'remote' in conversation ? (
    <RemoteRow key={conversation.id} row={conversation} session={conversation} names={conversation.names} root={conversation.remote.root}
      {...over(conversation.id)} onOpen={() => showOverWall(conversation.id, navigate)} />
  ) : (
    <SessionRow key={conversation.id} conversation={conversation} project={projectOf(conversation)} toggleFavorite={toggleFavorite} draggable={false}
      {...over(conversation.id)} onOpen={() => showOverWall(conversation.id, navigate)} />
  ))
  // Pressing the section already shown returns to the live wall.
  const heading = (section: ActivitySection) => {
    const current = shownSection === section
    return { to: activityWallPath({ section: current ? null : section }), current, hint: t(current ? 'shell.activity.section.back' : 'shell.activity.section.open') }
  }
  const blocked = awaiting.length + decisions.length + waitingRuns.length + (cutSessions ? 1 : 0)
  // Only the server knows that nothing goes on: a list kept on the device (lib/local-store.ts) has no session at work.
  const known = useAnswered(queryKeys.conversations.visible())
  const quiet = known && blocked === 0 && running.length + runningBenchmarks.length === 0 && unread.length === 0
  const nothing = !known && blocked + running.length + runningBenchmarks.length + unread.length + favorites.length === 0

  return (
    <>
      <ColumnHead title={t('shell.overview.heading')} actions={
        // Answered and expired decisions: the questions' own history, the way Notifications keeps messages.
        <IconLink size="sm" to="/decisions?show=all" label={t('decision.sidebar.history')} aria-current={location.pathname === '/decisions' ? 'page' : undefined}><CircleHelp size={16} /></IconLink>
      } />
      <div ref={list} className="nav-column-scroll nav-column-sections" data-nav-activity>
        {quiet ? <p role="status" className="nav-column-none">{t('shell.activity.quiet')}</p> : null}
        {blocked > 0 ? <section aria-label={t('shell.activity.awaiting')} data-activity-section="awaiting">
          <ColumnHeading label={t('shell.activity.awaiting')} count={blocked} tone="caution" link={heading('awaiting')} />
          <SideList>
            {cutSessions > 0 ? (
              <SideRow data-activity-cut-sessions="" icon={<RotateCcw size={16} className="text-caution" />} onClick={() => openRestartResumes(true)}
                title={t(cutSessions === 1 ? 'restartResume.activity.one' : 'restartResume.activity.many', { count: cutSessions })}
                detail={<span className="truncate">{t('restartResume.activity.cause')}</span>} />
            ) : null}
            {decisions.map((decision) => {
              const project = byId.get(decision.projectId)
              return (
                <SideRow key={decision.id} data-activity-decision={decision.id} icon={<CircleHelp size={16} className="text-caution" />} onClick={() => openDecision(decision.id)}
                  title={decisionQuestion(decision, t)} age={decision.createdAt}
                  around={(line) => <Tooltip label={`${t('decision.sidebar.heading')} · ${decisionLeft(decision, t)}`} side="right">{line}</Tooltip>}
                  detail={<>{project ? <ProjectAvatar project={project} className="size-3" /> : null}<span className="truncate">{decision.projectName}</span></>} />
              )
            })}
            {waitingRuns.map((waiting) => (
              <SideRow key={waiting.run.id} data-activity-benchmark-run="" icon={<FlaskConical size={16} className="text-caution" />} {...over(waiting.run.conversationId)}
                onClick={(event: MouseEvent<HTMLElement>) => {
                  if (!opensHere(event)) return
                  event.preventDefault()
                  showOverWall(waiting.run.conversationId, navigate)
                }}
                title={runLabel(waiting)} state={<SideDot label={t('shell.activity.awaiting')} color="var(--sg-caution)" />}
                detail={<span className="truncate">{[t('benchmark.title'), waiting.benchmark.name].join(' · ')}</span>} />
            ))}
            {rows(awaiting.map((entry) => entry.conversation))}
          </SideList>
        </section> : null}
        {running.length > 0 ? <section aria-label={t('shell.activity.running')} data-activity-section="running">
          <ColumnHeading label={t('shell.activity.running')} count={running.length} link={heading('running')} />
          <SideList>{rows(running.map((entry) => entry.conversation))}</SideList>
        </section> : null}
        {/* Not among the sessions: the wall beside has no tile for one, and its « En cours » would count another number. */}
        {runningBenchmarks.length > 0 ? <section aria-label={t('benchmark.title')} data-activity-section="benchmarks">
          <ColumnHeading label={t('benchmark.title')} count={runningBenchmarks.length} link={{ to: '/benchmarks', current: false }} />
          <SideList>
            {runningBenchmarks.map((benchmark) => (
              <SideRow key={benchmark.id} to={benchmarkPath(benchmark.id)} icon={<FlaskConical size={16} className="text-accent" />} title={benchmark.name}
                detail={<span className="truncate">{t('shell.activity.running')}</span>} />
            ))}
          </SideList>
        </section> : null}
        {unread.length > 0 ? <section aria-label={t('shell.activity.unread')} data-activity-section="unread">
          <ColumnHeading label={t('shell.activity.unread')} count={unread.length} link={heading('unread')} />
          <SideList>{rows(unread.map((entry) => entry.conversation))}</SideList>
        </section> : null}
        {/* Nothing came yet, kept nor asked: « no favourite » would be a guess. */}
        {nothing ? isPending ? <SessionListLoading /> : <LoadError retry={() => refetch()} />
          : <section aria-label={t('shell.favorites.heading')} id="sidebar-favorites" className="sidebar-favorites" data-activity-section="favorites">
            <ColumnHeading label={t('shell.favorites.heading')} count={favorites.length} link={heading('favorites')} />
            {favorites.length > 0 ? <SideList>{rows(favorites)}</SideList> : <p className="nav-column-none">{t('shell.favorites.empty')}</p>}
          </section>}
        {savedViews.length > 0 ? <section aria-label={t('shell.activity.views')} data-activity-views>
          <ColumnHeading label={t('shell.activity.views')} count={savedViews.length} />
          <SideList>
            {savedViews.map((view) => (
              <SideLink key={view.id} to={activityWallPath({ view: view.id })} icon={<LayoutGrid size={16} />} aria-current={shownView === view.id ? 'page' : 'false'}>{viewName(view, t)}</SideLink>
            ))}
          </SideList>
        </section> : null}
      </div>
    </>
  )
}
