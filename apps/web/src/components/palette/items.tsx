import { conversationPath, newConversationPath, schedulePath } from '@sillage/protocol'
import {
  Activity,
  Archive,
  ArchiveRestore,
  Monitor,
  Bell,
  BookOpen,
  Bot,
  CalendarClock,
  CircleHelp,
  Contrast,
  FolderGit2,
  FolderInput,
  FolderPlus,
  FolderTree,
  GitPullRequest,
  GitPullRequestArrow,
  Keyboard,
  LayoutGrid,
  Link2,
  MessageSquare,
  MessageSquarePlus,
  Moon,
  Pencil,
  Plug,
  ExternalLink,
  Play,
  Plus,
  Star,
  StarOff,
  TicketPlus,
  Unlink,
  RotateCw,
  Settings,
  ShieldQuestion,
  Square,
  SquareTerminal,
  ChartColumn,
  Gauge,
  Server,
  SlidersHorizontal,
  SquareKanban,
  Sun,
  Ticket,
} from 'lucide-react'
import type { ReactNode } from 'react'
import type {
  ConversationDto,
  McpServer,
  DecisionDto,
  PaletteCatalogDto,
  PaletteFilesDto,
  ProjectActionDto,
  ProjectDto,
  ScheduledTaskDto,
  SearchMessageDto,
  TopicDto,
} from '@sillage/protocol'
import { actionView, describeActionState } from '../../lib/actions'
import { relativeDate } from '../../lib/dates'
import { PANEL_TAB_FEATURES, type FeatureCheck } from '../../lib/features'
import type { MessageKey, MessageParams } from '../../lib/i18n'
import { describeTransport } from '../../lib/mcp'
import {
  ATTENTION_GROUP,
  CONVERSATIONS_GROUP,
  MESSAGES_GROUP,
  CREATE_GROUP,
  SESSION_GROUP,
  WEIGHT,
  field,
  kindField,
  projectField,
  type PaletteItem,
  type PaletteNotice,
} from '../../lib/palette'
import type { PanelTab } from '../../lib/panel'
import type { SessionCommand } from '../../lib/session-commands'
import { projectViewOf, projectViewPath } from '../../lib/project-view'
import { setShortcutHelpOpen, shortcutKeys } from '../../lib/shortcuts'
import { THEMES, THEME_LABELS, type Theme } from '../../lib/theme'
import { AgentIcon } from '../AgentIcon'
import type { RemoteSession } from '../../lib/machine-activity'
import type { MessageMatch } from '../../lib/machine-search'
import { RemoteAgentIcon } from '../machines/RemoteAgent'
import type { RemoteProject } from '../../lib/machines'
import { ProjectAvatar } from '../ProjectAvatar'
import { columnLabel } from '../board/columns'
import { decisionQuestion } from '../decisions/decision-text'
import { sectionIcon } from '../settings/sections'
import { FileIcon } from './FileIcon'
import { TopicMark } from '../TopicMark'
import { SessionState } from './SessionState'

/**
 * Build palette results entity type by type. Each supplies searchable fields and destination; all
 * share ranking in lib/palette.
 */

type Translate = (key: MessageKey, params?: MessageParams) => string

/** As on a phone, where every line stands closer, and as in the column of a computer. */
export const ICON = { size: 15, className: 'roomy:size-4' }
/** A shape that fills its box looks larger than a drawn line. */
const ICON_FULL = { size: 13, className: 'roomy:size-3.5' }

/** Descriptions and instructions are prose where scattered matches are noise: require contiguous matches. */
function prose(text: string) {
  return field(text, 'detail', WEIGHT.detail, { mode: 'strict' })
}

/** Sentence-like titles allow substrings and initials, not scattered letters. */
function sentence(text: string) {
  return field(text, 'title', WEIGHT.title, { mode: 'words' })
}

/**
 * What people call a place when they do not know its name: « paramètres » for the settings, « tâches »
 * for the automations. Enough by itself to list it.
 */
function words(t: Translate, key: MessageKey | undefined) {
  return key ? [field(t(key), 'context', WEIGHT.context, { mode: 'strict', browse: true })] : []
}

const SETTINGS_WORDS: Record<string, MessageKey> = {
  apparence: 'search.words.appearance',
  notifications: 'search.words.notifications',
  skills: 'search.words.skills',
  'navigateurs-sillage': 'search.words.browsers',
  consignes: 'search.words.instructions',
  comptes: 'search.words.accounts',
}

/** Settings category as declared by the settings page: a translated label, or a CLI's name. */
interface SettingsEntry {
  to: string
  labelKey?: MessageKey
  label?: string
  descriptionKey: MessageKey
  keywords?: (t: Translate) => string
  icon: ReactNode
  deskIcon?: ReactNode
}

interface PaletteSources {
  t: Translate
  remote?: readonly RemoteProject[]
  projects: readonly ProjectDto[]
  currentProjectId: string | null
  conversations: readonly ConversationDto[]
  catalog: PaletteCatalogDto | undefined
  schedules: readonly ScheduledTaskDto[]
  actions: readonly ProjectActionDto[]
  runAction: (action: ProjectActionDto, op: PaletteActionOp) => void
  mcpServers: readonly McpServer[]
  settings: readonly SettingsEntry[]
  theme: Theme
  applyTheme: (theme: Theme) => void
  /** Saved wall views, reachable by name like settings sections. */
  wallViews: readonly { id: string; name: string }[]
  /** What the account shows: a feature switched off leaves the search too. */
  features: FeatureCheck
  /** A computer's list also knows its places by everyday words, and those a phone reaches from its bar. */
  desk: boolean
  /** What happens in a project, in words, for its line on a computer. */
  stateOf: (projectId: string) => string
}

function projectItems({ t, features, desk, stateOf }: PaletteSources, project: ProjectDto, current: boolean): PaletteItem[] {
  // Other-project shortcuts appear only when the query names their project (nimbus board), or board
  // would list every project's board.
  const context = projectField(project.name, { required: !current })
  const action = (key: string, title: string, to: string, icon: ReactNode, called?: MessageKey): PaletteItem => ({
    key: `action:${key}:${project.id}`,
    kind: 'action',
    projectId: project.id,
    title,
    icon,
    fields: [sentence(title), context, ...words(t, desk ? called : undefined)],
    target: { type: 'navigate', to },
  })

  return [
    {
      key: `project:${project.id}`,
      kind: 'project',
      projectId: project.id,
      title: project.name,
      detail: project.workspacePath,
      icon: <ProjectAvatar project={project} className="size-[15px] roomy:size-4.5" />,
      aside: t('search.kind.project'),
      note: (desk && stateOf(project.id)) || t('search.kind.project'),
      fields: [
        field(project.name, 'title', WEIGHT.title),
        field(project.workspacePath, 'detail', WEIGHT.detail, { mode: 'strict' }),
        kindField(t('search.kind.project')),
      ],
      target: { type: 'navigate', to: projectViewPath(project.id, projectViewOf(project.id)) },
    },
    { ...action('new', t('board.newConversation'), newConversationPath(project.id), <Plus {...ICON} />), shortcut: current ? shortcutKeys('newConversation') : undefined },
    ...(features('board') ? [action('board', t('shell.project.board'), `/p/${project.id}/board`, <SquareKanban {...ICON} />, 'search.words.board')] : []),
    // On a phone it is a section of the project's own page.
    ...(desk && project.git ? [action('worktrees', t('shell.project.worktrees'), `/p/${project.id}/worktrees`, <FolderGit2 {...ICON} />, 'search.words.worktrees')] : []),
    ...(features('pullRequests') ? [action('pulls', t('pulls.title'), `/p/${project.id}/pulls`, <GitPullRequestArrow {...ICON} />, 'search.words.pulls')] : []),
    ...(features('schedules') ? [action('schedules', t('schedule.title'), `/p/${project.id}/schedules`, <CalendarClock {...ICON} />, 'search.words.schedules')] : []),
    action('settings', t('shell.project.settings'), `/p/${project.id}`, <SlidersHorizontal {...ICON} />, 'search.words.settings'),
  ]
}

function conversationItem(t: Translate, conversation: ConversationDto, project?: ProjectDto): PaletteItem {
  const card = conversation.card ? `#${conversation.card.number} ${conversation.card.title}` : undefined
  return {
    key: `conversation:${conversation.id}`,
    kind: 'conversation',
    projectId: conversation.projectId,
    title: conversation.title,
    detail: card,
    icon: <AgentIcon agent={conversation.agent} size={ICON.size} />,
    aside: conversation.archivedAt === null ? undefined : t('search.archived'),
    // Working, waiting or failed: what tells two sessions with close titles apart.
    badge: <SessionState conversation={conversation} />,
    at: conversation.updatedAt,
    session: conversation,
    fields: [
      sentence(conversation.title),
      ...(card ? [prose(card)] : []),
      // Project-name queries list its conversations newest first.
      projectField(project?.name ?? t('discussions.title'), { browse: true }),
      kindField(t('search.kind.conversation')),
    ],
    target: { type: 'navigate', to: conversationPath(conversation) },
    // Favorites are usually intended; archived or scheduled threads rarely are.
    boost: (conversation.favorite ? 1.5 : 0) - (conversation.archivedAt !== null ? 3 : 0) - (conversation.scheduleId ? 1 : 0),
  }
}

// No local session pointer or project token: an identical id on this instance
// must never supply a badge, a worktree, a command or a scope.
export function linkedItem(t: Translate, session: RemoteSession, match?: MessageMatch): PaletteItem {
  const project = session.project?.name ?? t('discussions.title')
  const place = session.device + ' · ' + project
  const base = {
    projectId: null, title: session.title, aside: place, note: place,
    icon: <RemoteAgentIcon agent={session.agent} names={session.names} size={ICON.size} />,
    transient: true,
  }
  if (match) return {
    ...base, key: session.id + '?seq=' + match.seq, kind: 'message', group: MESSAGES_GROUP,
    excerpt: match.excerpt, fields: [], fixedScore: MESSAGE_SCORE,
    target: { type: 'navigate', to: session.path + '?seq=' + match.seq },
  }
  return {
    ...base, key: session.id, kind: 'conversation', group: CONVERSATIONS_GROUP, at: session.updatedAt,
    fields: [sentence(session.title), projectField(project, { browse: true }),
      projectField(session.device, { browse: true }), kindField(t('search.kind.conversation'))],
    target: { type: 'navigate', to: session.path }, boost: session.favorite ? 1.5 : 0,
  }
}

function cardItems({ t, desk, catalog }: PaletteSources, names: Map<string, string>): PaletteItem[] {
  return (catalog?.cards ?? []).flatMap((card): PaletteItem[] => {
    const project = names.get(card.projectId)
    if (project === undefined) return []
    const title = `#${card.number} ${card.title}`
    const closed = card.column === 'done' || card.column === 'abandoned'
    return [{
      key: `card:${card.id}`,
      kind: 'card',
      projectId: card.projectId,
      title,
      detail: columnLabel(card.column),
      icon: desk ? <SquareKanban {...ICON} /> : <Ticket {...ICON} />,
      aside: t('search.kind.card'),
      note: columnLabel(card.column),
      fields: [sentence(title), projectField(project), kindField(t('search.kind.card'))],
      target: { type: 'navigate', to: `/p/${card.projectId}/board?carte=${card.number}` },
      boost: closed ? -1.5 : 0,
      rank: card.number,
    }]
  })
}

function scheduleItems(t: Translate, schedules: readonly ScheduledTaskDto[], names: Map<string, string>): PaletteItem[] {
  return schedules.flatMap((task): PaletteItem[] => {
    // A personal task is listed with the personal discussions, as it belongs to no project.
    const project = task.projectId === null ? t('discussions.title') : names.get(task.projectId)
    if (project === undefined) return []
    const prompt = task.prompt.split('\n', 1)[0] ?? ''
    return [{
      key: `schedule:${task.id}`,
      kind: 'schedule',
      projectId: task.projectId,
      title: task.name,
      detail: prompt,
      icon: <CalendarClock {...ICON} />,
      aside: task.enabled ? t('search.kind.schedule') : `${t('search.kind.schedule')} · ${t('search.paused')}`,
      // Its column says the same: what comes next, not how often.
      note: !task.enabled ? t('search.desk.paused') : task.webhook ? t('schedule.cadence.webhook') : task.nextRunAt === null ? undefined : relativeDate(task.nextRunAt),
      fields: [
        sentence(task.name),
        prose(prompt),
        projectField(project),
        kindField(t('search.kind.schedule')),
      ],
      // The task itself, in its project or for a personal one in the Automations space: its page
      // carries the controls and the runs.
      target: { type: 'navigate', to: schedulePath(task) },
      boost: task.enabled ? 0 : -1,
    }]
  })
}

/** Action performed by a palette result. */
export type PaletteActionOp = 'run' | 'stop' | 'restart' | 'open' | 'output' | 'review'

const ACTION_OPS: Record<PaletteActionOp, { title: MessageKey; icon: ReactNode }> = {
  run: { title: 'search.command.runAction', icon: <Play {...ICON} /> },
  stop: { title: 'search.command.stopAction', icon: <Square {...ICON_FULL} /> },
  restart: { title: 'search.command.restartAction', icon: <RotateCw {...ICON} /> },
  open: { title: 'search.command.openAction', icon: <ExternalLink {...ICON} /> },
  output: { title: 'search.command.outputAction', icon: <SquareTerminal {...ICON} /> },
  review: { title: 'search.command.reviewAction', icon: <ShieldQuestion {...ICON} /> },
}

/**
 * Project actions with state-appropriate gestures: running services stop, restart, or open rather
 * than start twice. Other-project actions require naming their project, like project shortcuts.
 */
function runItems(sources: PaletteSources, names: Map<string, string>): PaletteItem[] {
  const { t } = sources
  // A computer shows a few before anything is typed: what runs, to open or stop, stands before what could.
  const running = (action: ProjectActionDto) => Number(sources.desk && actionView(action).primary === 'stop')
  return [...sources.actions].sort((a, b) => running(b) - running(a)).flatMap((action): PaletteItem[] => {
    const project = names.get(action.projectId)
    if (project === undefined) return []
    const view = actionView(action)
    const ops: PaletteActionOp[] =
      view.primary === 'review' ? ['review']
        : view.primary === 'stop' ? [...(view.href ? ['open' as const] : []), 'stop', 'restart', ...(action.service ? [] : ['output' as const])]
          : view.primary === 'output' ? ['output']
            : ['run']
    const state = describeActionState(action, t)
    return ops.map((op): PaletteItem => {
      const title = t(ACTION_OPS[op].title, { label: action.label })
      return {
        key: `run:${action.id}:${op}`,
        kind: 'action',
        projectId: action.projectId,
        title,
        detail: state,
        icon: ACTION_OPS[op].icon,
        aside: t('search.kind.runAction'),
        note: state,
        fields: [
          // Include verbs in matching: stop finds running services, launch finds waiting ones.
          sentence(title),
          prose(action.command),
          projectField(project, { required: action.projectId !== sources.currentProjectId }),
          kindField(t('search.kind.runAction')),
        ],
        target: { type: 'run', run: () => sources.runAction(action, op) },
      }
    })
  })
}

function skillItems(t: Translate, catalog: PaletteCatalogDto | undefined, names: Map<string, string>): PaletteItem[] {
  return (catalog?.skills ?? []).flatMap((skill): PaletteItem[] => {
    const project = skill.projectId === null ? null : names.get(skill.projectId)
    if (project === undefined) return []
    return [{
      key: `skill:${skill.id}`,
      kind: 'skill',
      projectId: skill.projectId,
      title: skill.name,
      detail: skill.description,
      icon: <BookOpen {...ICON} />,
      aside: skill.enabled ? t('search.kind.skill') : `${t('search.kind.skill')} · ${t('search.disabled')}`,
      note: t(!skill.enabled ? 'search.desk.skill.off' : project === null ? 'search.desk.skill.all' : 'search.desk.skill.project'),
      fields: [
        field(skill.name, 'title', WEIGHT.title),
        prose(skill.description),
        ...(project === null ? [] : [projectField(project)]),
        kindField(t('search.kind.skill')),
      ],
      target: { type: 'navigate', to: `/skills/${skill.id}` },
      boost: skill.enabled ? 0 : -1,
    }]
  })
}

function generalItems(sources: PaletteSources): PaletteItem[] {
  const { t, desk } = sources
  const settingsContext = [kindField(t('settings.title')), kindField(t('shell.settings.label'))]

  const settings = sources.settings.map((section): PaletteItem => {
    const title = section.label ?? (section.labelKey ? t(section.labelKey) : section.to)
    const detail = t(section.descriptionKey)
    return {
      key: `setting:${section.to}`,
      kind: 'setting',
      projectId: null,
      title,
      detail,
      icon: sectionIcon(section, !desk),
      aside: t('settings.title'),
      family: t('settings.title'),
      fields: [sentence(title), prose(detail), ...(section.keywords ? [kindField(section.keywords(t))] : []), ...words(t, desk ? SETTINGS_WORDS[section.to] : undefined), ...settingsContext],
      target: { type: 'navigate', to: `/settings/${section.to}` },
    }
  })

  const mcp = (sources.features('mcp') ? sources.mcpServers : []).map((server): PaletteItem => {
    const detail = describeTransport(server.transport)
    return {
      key: `mcp:${server.id}`,
      kind: 'mcp',
      projectId: null,
      title: server.name,
      detail,
      icon: <Plug {...ICON} />,
      aside: server.enabled ? t('search.kind.mcp') : `${t('search.kind.mcp')} · ${t('search.disabled')}`,
      note: t(server.enabled ? 'search.kind.mcp' : 'search.desk.mcp.off'),
      fields: [field(server.name, 'title', WEIGHT.title), prose(detail), kindField(t('search.kind.mcp'))],
      target: { type: 'navigate', to: '/settings/mcp' },
      boost: server.enabled ? 0 : -1,
    }
  })

  const command = (key: string, title: string, icon: ReactNode, target: PaletteItem['target'], called?: MessageKey): PaletteItem => ({
    key: `command:${key}`,
    kind: 'command',
    projectId: null,
    title,
    icon,
    aside: t('search.kind.command'),
    fields: [sentence(title), kindField(t('search.kind.command')), ...words(t, desk ? called : undefined)],
    target,
  })
  /** The three pages of one place: « Supervision » lists them. */
  const supervision = (item: PaletteItem): PaletteItem => ({ ...item, family: t('supervision.title'), fields: [...item.fields, ...(desk ? [kindField(t('supervision.title'))] : [])] })
  const themeIcons: Record<Theme, ReactNode> = {
    light: <Sun {...ICON} />,
    dark: <Moon {...ICON} />,
    'dark-contrast': <Contrast {...ICON} />,
  }
  const commands = [
    // The spaces of the rail first, on a computer: before anything is typed, they are what this group is about.
    ...(desk ? [
      command('wall', t('shell.overview.heading'), <Activity {...ICON} />, { type: 'navigate', to: '/wall' }, 'search.words.activity'),
      command('notifications', t('notifications.page.title'), <Bell {...ICON} />, { type: 'navigate', to: '/notifications' }, 'search.words.messages'),
      command('discussions', t('discussions.title'), <MessageSquare {...ICON} />, { type: 'navigate', to: newConversationPath(null) }, 'search.words.discussions'),
      command('decisions', t('decision.sidebar.history'), <CircleHelp {...ICON} />, { type: 'navigate', to: '/decisions?show=all' }, 'search.words.decisions'),
      { ...command('settings', t('settings.title'), <Settings {...ICON} />, { type: 'navigate', to: '/settings' }, 'search.words.settings'), shortcut: shortcutKeys('settings'), boost: 0.5 },
    ] : []),
    command('new-project', t('shell.projects.add'), <FolderPlus {...ICON} />, { type: 'navigate', to: '/projects/new' }, 'search.words.newProject'),
    {
      ...command('shortcuts', t('shortcuts.title'), <Keyboard {...ICON} />, { type: 'run', run: () => setShortcutHelpOpen(true) }, 'search.words.shortcuts'),
      shortcut: shortcutKeys('help'),
    },
    ...(sources.features('services') ? [supervision(command('services', t('services.title'), <Server {...ICON} />, { type: 'navigate', to: '/services' }, 'search.words.services'))] : []),
    ...(sources.features('resources') ? [supervision(command('resources', t('resources.title'), <Gauge {...ICON} />, { type: 'navigate', to: '/resources' }, 'search.words.resources'))] : []),
    ...(sources.features('consumption') ? [supervision(command('consumption', t('consumption.title'), <ChartColumn {...ICON} />, { type: 'navigate', to: '/consumption' }, 'search.words.consumption'))] : []),
    ...(sources.features('pullRequests') ? [command('pulls', t(desk ? 'search.desk.pulls' : 'pulls.title'), <GitPullRequestArrow {...ICON} />, { type: 'navigate', to: '/pulls' }, 'search.words.pulls')] : []),
    ...(sources.features('pullRequestWatch') ? [command('pr-watches', t('pr.title'), <GitPullRequest {...ICON} />, { type: 'navigate', to: '/automations?tab=pulls' }, 'search.words.watches')] : []),
    ...(sources.features('schedules') ? [command('automations', t('schedule.all'), <CalendarClock {...ICON} />, { type: 'navigate', to: '/automations' }, 'search.words.schedules')] : []),
    ...(desk ? [] : [
      command('wall', t('wall.title'), <LayoutGrid {...ICON} />, { type: 'navigate', to: '/wall' }),
      command('notifications', t('notifications.page.title'), <Bell {...ICON} />, { type: 'navigate', to: '/notifications' }),
      command('decisions', t('decision.sidebar.history'), <CircleHelp {...ICON} />, { type: 'navigate', to: '/decisions' }),
    ]),
    ...sources.wallViews.map((view) => command(`wall:${view.id}`, t('wall.palette.view', { name: view.name }), <LayoutGrid {...ICON} />, {
      type: 'navigate',
      to: `/wall?view=${encodeURIComponent(view.id)}`,
    })),
    // Omit the applied theme because selecting it would do nothing.
    ...THEMES.filter((theme) => theme !== sources.theme).map((theme) =>
      command(`theme:${theme}`, t('search.command.theme', { name: t(THEME_LABELS[theme]) }), themeIcons[theme], {
        type: 'run',
        run: () => sources.applyTheme(theme),
      }, 'search.words.theme'),
    ),
  ]

  return desk ? [...commands, ...settings, ...mcp] : [...settings, ...mcp, ...commands]
}

/**
 * Everything known without per-keystroke server queries. Exclude archived projects and their
 * contents so palette visibility matches navigation.
 */
export function buildPaletteItems(sources: PaletteSources): PaletteItem[] {
  const { t } = sources
  const byId = new Map(sources.projects.map((project) => [project.id, project]))
  const names = new Map(sources.projects.map((project) => [project.id, project.name]))

  const conversations = sources.conversations.flatMap((conversation) => {
    const project = byId.get(conversation.projectId ?? '')
    return project || conversation.projectId === null ? [conversationItem(t, conversation, project)] : []
  })

  /** Listed without a word, a computer's lines keep the order they are written in rather than the alphabet's. */
  const inOrder = (items: PaletteItem[]) => (sources.desk ? items.map((item, index) => ({ ...item, rank: items.length - index })) : items)

  return [
    ...inOrder(sources.projects.flatMap((project) => projectItems(sources, project, project.id === sources.currentProjectId))),
    // No local project scope: Tab must never offer actions on a namesake from this Sillage.
    ...(sources.remote ?? []).map((p): PaletteItem => ({
      key: p.space, kind: 'project', projectId: null, title: p.name, detail: p.link.name,
      icon: <Monitor size={16} />, aside: p.link.name, note: p.link.name,
      fields: [field(p.name, 'title', WEIGHT.title), field(p.link.name, 'detail', WEIGHT.detail), kindField(t('machines.remoteProjects'))],
      target: { type: 'navigate', to: p.root },
    })),
    ...conversations,
    ...(sources.features('board') ? cardItems(sources, names) : []),
    ...(sources.features('schedules') ? scheduleItems(t, sources.schedules, names) : []),
    // Project actions run in terminals and live in their tab: they go with them.
    ...(sources.features('terminals') ? inOrder(runItems(sources, names)) : []),
    ...(sources.features('skills') ? skillItems(t, sources.catalog, names) : []),
    ...inOrder(generalItems(sources)),
  ]
}

/** Server-found files reranked alongside other results. */
export function buildFileItems(t: Translate, files: PaletteFilesDto | undefined, projects: readonly ProjectDto[]): PaletteItem[] {
  const names = new Map(projects.map((project) => [project.id, project.name]))
  return (files?.projects ?? []).flatMap((group) => {
    const project = names.get(group.projectId)
    if (project === undefined) return []
    return group.paths.map((path): PaletteItem => {
      const slash = path.lastIndexOf('/')
      const name = path.slice(slash + 1)
      const dir = slash === -1 ? '' : path.slice(0, slash)
      return {
        key: `file:${group.projectId}:${path}`,
        kind: 'file',
        projectId: group.projectId,
        title: name,
        detail: dir || undefined,
        icon: <FileIcon name={name} />,
        aside: t('search.kind.file'),
        note: dir || undefined,
        // Same fields as server preselection; see search/search-files.ts.
        fields: [
          field(name, 'title', WEIGHT.title),
          field(dir, 'detail', WEIGHT.dir, { mode: 'strict' }),
          projectField(project),
        ],
        target: { type: 'file', projectId: group.projectId, path },
      }
    })
  })
}

/** Message excerpt scores rank below named matches because excerpts may share only incidental query words. */
const MESSAGE_SCORE = 0.5

/** One excerpt per conversation: ten from one thread would bury other results. */
export function buildMessageItems(
  t: Translate,
  messages: readonly SearchMessageDto[] | undefined,
  projects: readonly ProjectDto[],
  conversations: readonly ConversationDto[],
): PaletteItem[] {
  const visible = new Set(projects.map((project) => project.id))
  const known = new Map(conversations.map((conversation) => [conversation.id, conversation]))
  const seen = new Set<string>()
  return (messages ?? []).flatMap((message): PaletteItem[] => {
    if ((message.projectId !== null && !visible.has(message.projectId)) || seen.has(message.conversationId)) return []
    seen.add(message.conversationId)
    return [{
      key: `message:${message.conversationId}:${message.seq}`,
      kind: 'message',
      projectId: message.projectId,
      title: known.get(message.conversationId)?.title ?? message.conversationTitle,
      excerpt: message.excerpt,
      icon: <MessageSquare {...ICON} />,
      aside: message.role === 'user' ? t('search.role.user') : t('search.role.agent'),
      note: message.role === 'user' ? t('search.role.user') : undefined,
      session: known.get(message.conversationId),
      fields: [],
      target: { type: 'navigate', to: `${conversationPath({ projectId: message.projectId, id: message.conversationId })}?seq=${message.seq}` },
      fixedScore: MESSAGE_SCORE,
    }]
  })
}

/** What the open session's commands need from the shell: they act on it without leaving the palette's caller. */
interface SessionSources {
  t: Translate
  conversation: ConversationDto
  /** Actions that need the conversation page, published by it. */
  commands: readonly SessionCommand[]
  cards: PaletteCatalogDto['cards']
  rename: (title: string) => void
  toggleFavorite: () => void
  toggleArchived: () => void
  setCard: (cardId: string | null) => void
  /** The open session's project topics, to file it under one from the palette. */
  topics: readonly TopicDto[]
  setTopic: (topicId: string | null) => void
  copyReference: () => Promise<PaletteNotice>
  openPanel: (tab: PanelTab) => void
  features: FeatureCheck
  desk: boolean
}

const SESSION_WORDS: Record<string, MessageKey> = {
  rename: 'search.words.rename',
  favorite: 'search.words.favorite',
  reference: 'search.words.reference',
  archive: 'search.words.archive',
  card: 'search.words.board',
  topic: 'search.words.topic',
  export: 'search.words.export',
  compact: 'search.words.compact',
  interrupt: 'search.words.interrupt',
  handoff: 'search.words.handoff',
  usage: 'search.words.consumption',
  'panel:git': 'search.words.git',
  'panel:terminals': 'search.words.terminals',
}

const PANEL_TABS: { tab: PanelTab; label: MessageKey; icon: ReactNode }[] = [
  { tab: 'files', label: 'panel.tab.files', icon: <FolderTree {...ICON} /> },
  { tab: 'git', label: 'panel.tab.git', icon: <FolderGit2 {...ICON} /> },
  { tab: 'terminals', label: 'panel.tab.terminals', icon: <SquareTerminal {...ICON} /> },
  { tab: 'agents', label: 'panel.tab.agents', icon: <Bot {...ICON} /> },
]

/**
 * Commands on the open session, under their own group. Keys do not carry the session: the habit
 * ranking learns that this account archives or renames often, whichever session is open.
 */
export function buildSessionItems(sources: SessionSources): PaletteItem[] {
  const { t, conversation, desk } = sources
  const command = (key: string, title: string, icon: ReactNode, target: PaletteItem['target']): PaletteItem => ({
    key: `session:${key}`,
    kind: 'command',
    projectId: null,
    group: SESSION_GROUP,
    title,
    icon,
    fields: [sentence(title), kindField(t('search.kind.command')), ...words(t, desk ? SESSION_WORDS[key] : undefined)],
    target,
  })
  const run = (action: () => void): PaletteItem['target'] => ({ type: 'run', run: action })

  const items: PaletteItem[] = []
  if (conversation.isOwner) {
    items.push(command('rename', t('search.session.rename'), <Pencil {...ICON} />, {
      type: 'step',
      step: {
        type: 'input',
        key: 'rename',
        title: t('shell.rename'),
        placeholder: t('search.session.rename.placeholder'),
        initial: conversation.title,
        action: (text) => t('search.session.rename.action', { title: text }),
        submit: sources.rename,
      },
    }))
  }
  items.push(
    command(
      'favorite',
      t(conversation.favorite ? 'shell.conversation.unfavorite' : 'shell.conversation.favorite'),
      conversation.favorite ? <StarOff {...ICON} /> : <Star {...ICON} />,
      run(sources.toggleFavorite),
    ),
    command('reference', t('sessionRef.copy'), <Link2 {...ICON} />, { type: 'stay', run: sources.copyReference }),
  )
  if (conversation.isOwner) {
    const archived = conversation.archivedAt !== null
    items.push(command(
      'archive',
      t(archived ? 'shell.conversation.unarchive' : 'shell.conversation.archive'),
      archived ? <ArchiveRestore {...ICON} /> : <Archive {...ICON} />,
      run(sources.toggleArchived),
    ))
  }
  if (conversation.isOwner && conversation.projectId && sources.features('board')) {
    const { projectId, card } = conversation
    items.push(command('card', t(card ? 'search.session.card.change' : 'conversation.card.link'), desk ? <SquareKanban {...ICON} /> : <Ticket {...ICON} />, {
      type: 'step',
      step: {
        type: 'pick',
        key: 'card',
        title: t('conversation.card.link'),
        placeholder: t('conversation.card.link.search'),
        items: () =>
          sources.cards
            .filter((entry) => entry.projectId === projectId && entry.id !== card?.id)
            .map((entry): PaletteItem => {
              const title = `#${entry.number} ${entry.title}`
              return {
                key: `link:${entry.id}`,
                kind: 'card',
                projectId: null,
                title,
                detail: columnLabel(entry.column),
                note: columnLabel(entry.column),
                icon: desk ? <SquareKanban {...ICON} /> : <Ticket {...ICON} />,
                fields: [sentence(title)],
                target: run(() => sources.setCard(entry.id)),
                // Sessions attach to work in progress far more often than to closed tickets.
                boost: entry.column === 'done' || entry.column === 'abandoned' ? -1.5 : 0,
                rank: entry.number,
                transient: true,
              }
            }),
      },
    }))
    if (card) {
      items.push(command('card-detach', t('search.session.card.detach', { number: card.number }), <Unlink {...ICON} />, run(() => sources.setCard(null))))
    }
  }
  // Any reader of the project files its sessions, as in the session list: not only the author.
  if (conversation.projectId && sources.topics.length > 0) {
    const current = conversation.topicId
    items.push(command('topic', t('search.session.topic'), <FolderInput {...ICON} />, {
      type: 'step',
      step: {
        type: 'pick',
        key: 'topic',
        title: t('shell.topics.moveTo'),
        placeholder: t('search.session.topic.search'),
        items: () => [
          ...sources.topics.filter((topic) => topic.id !== current).map((topic): PaletteItem => ({
            key: `topic:${topic.id}`,
            kind: 'command',
            projectId: null,
            title: topic.name,
            icon: <span className="grid size-[15px] place-items-center roomy:size-4"><TopicMark topic={topic} /></span>,
            fields: [sentence(topic.name)],
            target: run(() => sources.setTopic(topic.id)),
            rank: topic.position,
            transient: true,
          })),
          ...(current ? [{
            key: 'topic:none',
            kind: 'command' as const,
            projectId: null,
            title: t('shell.topics.none'),
            icon: <FolderInput {...ICON} />,
            fields: [sentence(t('shell.topics.none'))],
            target: run(() => sources.setTopic(null)),
            transient: true,
          }] : []),
        ],
      },
    }))
  }
  for (const entry of sources.commands) items.push(command(entry.key, entry.label, entry.icon, run(entry.run)))
  for (const { tab, label, icon } of PANEL_TABS) {
    const feature = PANEL_TAB_FEATURES[tab]
    if (feature && !sources.features(feature)) continue
    items.push(command(`panel:${tab}`, t('search.session.panel', { tab: t(label) }), icon, run(() => sources.openPanel(tab))))
  }
  // Listed without a query, they keep this order rather than the alphabet's.
  return items.map((item, index) => ({ ...item, rank: items.length - index }))
}

/**
 * Rows made from the typed text, after the results: the query that found nothing is often the
 * name of the thing to start. Their keys change with every letter, so habit ranking skips them.
 */
export function buildCreateItems(
  t: Translate,
  text: string,
  project: ProjectDto,
  create: { session: () => void; card: () => Promise<PaletteNotice> },
): PaletteItem[] {
  const item = (key: string, title: string, icon: ReactNode, target: PaletteItem['target']): PaletteItem => ({
    key: `create:${key}`,
    kind: 'command',
    projectId: null,
    group: CREATE_GROUP,
    title,
    detail: text,
    icon,
    aside: project.name,
    fields: [],
    target,
    transient: true,
  })
  return [
    item('session', t('search.create.session'), <MessageSquarePlus {...ICON} />, { type: 'run', run: create.session }),
    item('card', t('search.create.card'), <TicketPlus {...ICON} />, { type: 'stay', run: create.card }),
  ]
}

/**
 * What waits on the user, for the palette's first rows: pending decisions, then sessions blocked on
 * an answer or stopped on an error. The same conversation items as elsewhere, under their own group.
 */
export function buildAttentionItems(
  t: Translate,
  items: ReadonlyMap<string, PaletteItem>,
  waiting: { decisions: readonly DecisionDto[]; sessions: readonly string[]; /** Turns a restart cut, on a computer. */ cut?: readonly string[] },
  openDecision: (id: string) => void,
): PaletteItem[] {
  const decisions = waiting.decisions.map((decision): PaletteItem => ({
    key: `decision:${decision.id}`,
    kind: 'command',
    projectId: decision.projectId,
    group: ATTENTION_GROUP,
    title: decisionQuestion(decision, t),
    detail: decision.conversationTitle ?? undefined,
    icon: <CircleHelp {...ICON} />,
    aside: t('search.attention.decision'),
    note: t('search.desk.decision'),
    fields: [],
    target: { type: 'run', run: () => openDecision(decision.id) },
    transient: true,
  }))
  // The row's live state already says why it is here.
  const sessions = waiting.sessions.flatMap((id): PaletteItem[] => {
    const item = items.get(`conversation:${id}`)
    return item ? [{ ...item, group: ATTENTION_GROUP }] : []
  })
  const cut = (waiting.cut ?? []).flatMap((id): PaletteItem[] => {
    const item = items.get(`conversation:${id}`)
    return item && !waiting.sessions.includes(id) ? [{ ...item, group: ATTENTION_GROUP, note: t('search.desk.cut') }] : []
  })
  return [...decisions, ...sessions, ...cut]
}
