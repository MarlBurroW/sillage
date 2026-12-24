import { benchmarkPath, conversationPath, type BenchmarkDto } from '@sillage/protocol'
import type { ConversationDto, DecisionDto, ProjectDto } from '@sillage/protocol'
import { CircleHelp, FlaskConical, LayoutGrid, RotateCcw } from 'lucide-react'
import { NavLink, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { activitySectionOf, activityWallPath, openOverWall, wallSessionPath, type ActivityEntry, type ActivitySection } from '../../lib/activity'
import type { WaitingRun } from '../../lib/benchmarks'
import { openDecision } from '../../lib/decisions'
import { openRestartResumes } from '../../lib/restart-resume'
import { useTranslate } from '../../lib/i18n'
import { shadowedBySection, useSessionViews, viewName } from '../../lib/session-views'
import { decisionQuestion } from '../decisions/decision-text'
import { Tooltip } from '../ui/Tooltip'
import { cx } from '../ui'
import { ColumnHead, ColumnHeading, useNavChrome } from './chrome'
import { SessionRow, type FavoriteMutation } from './SessionRow'

/**
 * The sessions across projects and what they ask, in one list: what waits on the user's answer,
 * what works, what changed unseen, and the sessions kept at hand. A new kind of question becomes a
 * row here, never another counter elsewhere in the navigation; a message that waits on nobody goes
 * to Notifications instead.
 *
 * Beside the page, the list drives the wall: a heading fills it with its section, a row opens its
 * session over it. In a phone drawer the wall cannot stand beside the list, so rows open their
 * conversation and headings lead to the wall.
 */
export function ActivityColumn({ awaiting, running, runningBenchmarks, waitingRuns, unread, decisions, cutSessions, favorites, projects, toggleFavorite }: {
  awaiting: ActivityEntry[]
  running: ActivityEntry[]
  runningBenchmarks: BenchmarkDto[]
  /** Benchmark runs blocked on a request: they open on the conversation that holds it. */
  waitingRuns: WaitingRun[]
  unread: ActivityEntry[]
  decisions: DecisionDto[]
  /** Sessions a restart cut that wait to be resumed: one row for all, answered in a dialog. */
  cutSessions: number
  /** Account bookmarks across projects, archived threads included: archiving must not hide them. */
  favorites: ConversationDto[]
  projects: ProjectDto[]
  toggleFavorite: FavoriteMutation
}) {
  const t = useTranslate()
  const { wide, onNavigate } = useNavChrome()
  const location = useLocation()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const { views } = useSessionViews()
  const savedViews = views.filter((view) => !shadowedBySection(view))
  const onWall = location.pathname === '/wall'
  const shownView = onWall ? params.get('view') : null
  const shownSection = onWall && !shownView ? activitySectionOf(params) : null
  const opened = onWall ? params.get('tile') : null

  // A project the account can no longer read leaves the row without a second line.
  const projectOf = (conversation: ConversationDto) => conversation.projectId === null ? null : projects.find((project) => project.id === conversation.projectId)
  const rows = (entries: ConversationDto[]) => entries.map((conversation) => (
    <SessionRow key={conversation.id} conversation={conversation} project={projectOf(conversation)} toggleFavorite={toggleFavorite} draggable={false} onNavigate={onNavigate}
      to={wide ? wallSessionPath(conversation.id, location) : undefined} onOpen={wide ? () => openOverWall(conversation.id, navigate) : undefined}
      current={wide ? opened === conversation.id : undefined} />
  ))
  // Pressing the section already shown returns to the live wall.
  const heading = (section: ActivitySection) => ({
    to: activityWallPath({ section: shownSection === section ? null : section }),
    current: shownSection === section,
    onClick: onNavigate,
  })
  const blocked = awaiting.length + decisions.length + waitingRuns.length + (cutSessions ? 1 : 0)
  const runningCount = running.length + runningBenchmarks.length
  const quiet = blocked === 0 && runningCount === 0 && unread.length === 0

  return (
    <>
      <ColumnHead title={t('shell.overview.heading')} actions={<>
        {/* Beside the page the wall is already there; a drawer covers it. */}
        {wide ? null : <Tooltip label={t('shell.activity.wall')} side="bottom">
          <NavLink to="/wall" end onClick={onNavigate} aria-label={t('shell.activity.wall')} className="sidebar-add-session"><LayoutGrid size={15} /></NavLink>
        </Tooltip>}
        {/* Answered and expired decisions: the questions' own history, the way Notifications keeps messages. */}
        <Tooltip label={t('decision.sidebar.history')} side="bottom">
          <NavLink to="/decisions" onClick={onNavigate} aria-label={t('decision.sidebar.history')} className="sidebar-add-session"><CircleHelp size={15} /></NavLink>
        </Tooltip>
      </>} />
      <div className="nav-column-scroll nav-column-sections" data-nav-activity>
        {quiet ? <p role="status" className="px-3 py-3 text-xs text-ink-faint">{t('shell.activity.quiet')}</p> : null}
        {blocked > 0 ? <section aria-label={t('shell.activity.awaiting')} data-activity-section="awaiting">
          <ColumnHeading label={t('shell.activity.awaiting')} count={blocked} tone="caution" link={heading('awaiting')} />
          <ul className="flex flex-col gap-px">
            {cutSessions > 0 ? <li className="sidebar-session sidebar-session-wide" data-activity-cut-sessions>
              <button type="button" className="sidebar-session-link" onClick={() => { openRestartResumes(true); onNavigate() }}>
                <RotateCcw size={16} className="text-caution" />
                <span className="sidebar-session-text">
                  <span className="sidebar-session-title">{t(cutSessions === 1 ? 'restartResume.activity.one' : 'restartResume.activity.many', { count: cutSessions })}</span>
                  <span className="sidebar-session-project"><span>{t('restartResume.activity.cause')}</span></span>
                </span>
              </button>
            </li> : null}
            {decisions.map((decision) => (
              <li key={decision.id} className="sidebar-session sidebar-session-wide">
                <button type="button" className="sidebar-session-link" onClick={() => { openDecision(decision.id); onNavigate() }}>
                  <CircleHelp size={16} className="text-caution" />
                  <span className="sidebar-session-text">
                    <span className="sidebar-session-title">{decisionQuestion(decision, t)}</span>
                    <span className="sidebar-session-project"><span>{[t('decision.sidebar.heading'), decision.projectName].filter(Boolean).join(' · ')}</span></span>
                  </span>
                </button>
              </li>
            ))}
            {waitingRuns.map(({ benchmark, run }) => {
              const variant = benchmark.variants.find((entry) => entry.id === run.variantId)?.label ?? run.variantId
              return (
                <li key={run.id} className="sidebar-session sidebar-session-wide" data-activity-benchmark-run>
                  <NavLink to={conversationPath({ id: run.conversationId, projectId: null })} className="sidebar-session-link" onClick={onNavigate}>
                    <FlaskConical size={16} className="text-caution" />
                    <span className="sidebar-session-text">
                      <span className="sidebar-session-title">{benchmark.repetitions > 1 ? `${variant} · ${run.repetition}` : variant}</span>
                      <span className="sidebar-session-project"><span>{[t('benchmark.title'), benchmark.name].join(' · ')}</span></span>
                    </span>
                  </NavLink>
                </li>
              )
            })}
            {rows(awaiting.map((entry) => entry.conversation))}
          </ul>
        </section> : null}
        {runningCount > 0 ? <section aria-label={t('shell.activity.running')} data-activity-section="running">
          <ColumnHeading label={t('shell.activity.running')} count={runningCount} link={running.length ? heading('running') : undefined} />
          <ul className="flex flex-col gap-px">
            {runningBenchmarks.map((benchmark) => (
              <li key={benchmark.id} className="sidebar-session sidebar-session-wide">
                <NavLink to={benchmarkPath(benchmark.id)} className="sidebar-session-link" onClick={onNavigate}>
                  <FlaskConical size={16} className="text-accent" />
                  <span className="sidebar-session-text">
                    <span className="sidebar-session-title">{benchmark.name}</span>
                    <span className="sidebar-session-project">{t('benchmark.title')}</span>
                  </span>
                </NavLink>
              </li>
            ))}
            {rows(running.map((entry) => entry.conversation))}
          </ul>
        </section> : null}
        {unread.length > 0 ? <section aria-label={t('shell.activity.unread')} data-activity-section="unread">
          <ColumnHeading label={t('shell.activity.unread')} count={unread.length} link={heading('unread')} />
          <ul className="flex flex-col gap-px">{rows(unread.map((entry) => entry.conversation))}</ul>
        </section> : null}
        <section aria-label={t('shell.favorites.heading')} id="sidebar-favorites" className="sidebar-favorites" data-activity-section="favorites">
          <ColumnHeading label={t('shell.favorites.heading')} count={favorites.length} link={favorites.length ? heading('favorites') : undefined} />
          <ul className="flex flex-col gap-px">
            {rows(favorites)}
            {!favorites.length && <li className="px-3 py-3 text-xs text-ink-faint">{t('shell.favorites.empty')}</li>}
          </ul>
        </section>
        {savedViews.length > 0 ? <section aria-label={t('shell.activity.views')} data-activity-views>
          <ColumnHeading label={t('shell.activity.views')} />
          <ul className="sidebar-project-links">
            {savedViews.map((view) => (
              <li key={view.id}>
                <NavLink to={activityWallPath({ view: view.id })} onClick={onNavigate} className={cx('sidebar-project-link', shownView === view.id && 'sidebar-current')} aria-current={shownView === view.id ? 'page' : undefined}>
                  <LayoutGrid size={14} /><span className="flex-1 truncate">{viewName(view, t)}</span>
                </NavLink>
              </li>
            ))}
          </ul>
        </section> : null}
      </div>
    </>
  )
}
