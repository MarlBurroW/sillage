import { ShowOnDiskButton } from '../components/NativeFiles'
import { PageLoading, PageLoadError, PageNotFound } from '../components/PageLoading'
import {
  BookOpen,
  Brain,
  FileText,
  FolderOpen,
  FolderSearch,
  GitBranch,
  GitPullRequest,
  ImagePlus,
  Globe,
  PlugZap,
  Lock,
  Save,
  SlidersHorizontal,
  SquareKanban,
  Trash2,
  TriangleAlert,
} from 'lucide-react'
import { NavColumnUnfoldButton } from '../components/NavColumnUnfoldButton'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  defaultConfigFor,
  type AgentConfig,
  type AgentKind,
  type ProjectAgentDefaults,
  type ProjectDto,
  type ProjectVisibility,
} from '@sillage/protocol'
import { AgentIcon } from '../components/AgentIcon'
import { useAgentSettings } from '../components/chat/agent-settings'
import { GroupField } from '../components/schedule/GroupField'
import { ProjectSkills } from '../components/skills/ProjectSkills'
import { ProjectInstructions } from '../components/instructions/Instructions'
import { InstructionsSummary, ProjectInstructionsIcon } from '../components/instructions/InstructionsPlace'
import { ProjectMemory } from '../components/instructions/ProjectMemory'
import { agentLabel, agentMeta, useAgentList } from '../lib/agent-identities'
import { useConversationAgent } from '../lib/agents'
import { useUserSettings } from '../lib/user-settings'
import { CopyButton } from '../components/chat/CopyButton'
import { DirectoryPicker } from '../components/DirectoryPicker'
import { PathField } from '../components/PathField'
import { PhoneScreen } from '../components/phone/PhoneScreen'
import { ProjectFolderSettings } from '../components/ProjectFolders'
import { PullRequestSettings } from '../components/pull-requests/PullRequestSettings'
import { useFeature } from '../lib/features'
import { usePullRequestProject } from '../lib/pull-requests'
import { ProjectAvatar } from '../components/ProjectAvatar'
import { ProjectMark } from '../components/ProjectMark'
import { WorktreeBoard } from '../components/WorktreeBoard'
import { ProjectMcpServers } from '../components/mcp/ProjectMcpServers'
import { ProjectBrowserProfiles } from '../components/browser/ProjectBrowserProfiles'
import { ProjectAgentTools } from '../components/agent-tools/AgentTools'
import {
  Badge,
  Banner,
  Button,
  Card,
  CardBody,
  CardHeader,
  ChoiceList,
  Field,
  InfoHint,
  ListGroup,
  ListRow,
  ScreenButton,
  ScrollArea,
  Select,
  Switch,
  TabStrip,
  type Choice,
  type SelectOption,
} from '../components/ui'
import { useKeptContent } from '../components/ui/KeptContent'
import { TooltipButton } from '../components/ui/Tooltip'
import { ask } from '../lib/ask'
import { ApiRequestError } from '../lib/api'
import { useAllConversations } from '../lib/conversations'
import { translate, useTranslate } from '../lib/i18n'
import { useCapability } from '../lib/instance'
import { usePhoneLayout } from '../lib/viewport'
import {
  useDeleteProject,
  useProjects,
  useRemoveProjectImage,
  useSetProjectImage,
  useUpdateProject,
} from '../lib/projects'

/**
 * Recomputed on every render rather than frozen at module load; otherwise changing language
 * would leave these two options in the old one.
 */
function visibilityOptions(): SelectOption<ProjectVisibility>[] {
  return [
    {
      value: 'private',
      label: translate('project.visibility.private'),
      icon: <Lock size={15} />,
      hint: translate('project.visibility.private.hint'),
    },
    {
      value: 'shared',
      label: translate('project.visibility.shared'),
      icon: <Globe size={15} />,
      hint: translate('project.visibility.shared.hint'),
    },
  ]
}

export function ProjectPage() {
  const { projectId } = useParams()
  const { data: projects, isPending, refetch } = useProjects()
  const { data: conversations } = useAllConversations()
  const t = useTranslate()
  const project = projects?.find((p) => p.id === projectId)
  if (isPending) return <PageLoading />
  if (!projects) return <PageLoadError retry={() => refetch()} />
  if (!project) return <PageNotFound title={t('project.notFound')} />

  return <ProjectWorkspace key={project.id} project={project} hasConversations={Boolean(conversations?.some((c) => c.projectId === project.id))} />
}

const PROJECT_SECTIONS = [
  { key: 'general', icon: FolderOpen },
  { key: 'agents', icon: SlidersHorizontal },
  { key: 'instructions', icon: FileText },
  { key: 'memory', icon: Brain },
  { key: 'skills', icon: BookOpen },
  { key: 'mcp', icon: PlugZap },
  { key: 'browsers', icon: Globe },
  { key: 'worktrees', icon: GitBranch },
  { key: 'pullRequests', icon: GitPullRequest },
] as const

function ProjectWorkspace({ project, hasConversations }: { project: ProjectDto; hasConversations: boolean }) {
  const t = useTranslate()
  const navigate = useNavigate()
  const location = useLocation()
  const [params] = useSearchParams()
  const sharedProjects = useCapability('sharedProjects')
  const pullRequests = useFeature('pullRequestWatch')
  const phone = usePhoneLayout()
  const policy = usePullRequestProject(project.id, project.git !== null)
  const sections = PROJECT_SECTIONS.filter((section) =>
    (section.key !== 'pullRequests' || (pullRequests && !!policy.data?.repo)) &&
    (section.key !== 'agents' || project.isOwner) && (section.key !== 'worktrees' || project.git !== null))
  // Existing sidebar links use #worktrees; new links carry a shareable category.
  const requested = params.get('section') ?? (location.hash === '#worktrees' ? 'worktrees' : 'general')
  const active = sections.find((section) => section.key === requested)?.key ?? 'general'
  const [visited, setVisited] = useState<Set<string>>(() => new Set([active]))
  useEffect(() => {
    setVisited((previous) => previous.has(active) ? previous : new Set([...previous, active]))
  }, [active])

  const choose = (section: string) => {
    const search = new URLSearchParams(params)
    search.set('section', section)
    return `?${search}`
  }
  const visibility = t(project.visibility === 'shared' ? 'project.visibility.shared' : 'project.visibility.private')
  // Mount on first visit, then keep drafts across categories; the page remembers where each was left.
  const content = sections.map(({ key }) => visited.has(key) || active === key ? (
    <section key={key} aria-label={t(`project.section.${key}`)} hidden={active !== key}>
      <div className={phone ? 'flex flex-col gap-5 px-4 pt-3 pb-4' : 'mx-auto flex max-w-3xl flex-col gap-5 p-4 md:p-6'}>
        {key === 'general' ? project.isOwner ? <>
          <ProjectSettings projectId={project.id} initialName={project.name} initialPath={project.workspacePath}
            initialVisibility={project.visibility} turnCheckpoints={project.turnCheckpoints}
            hasConversations={hasConversations} onDeleted={() => navigate('/')}>
            <ProjectImage project={project} />
          </ProjectSettings>
        </> : <Card><CardBody className="flex flex-col gap-3 text-sm text-ink-faint">
          <p>{t('project.shared.readonly', { name: project.ownerName })}</p>
          {phone ? <PathLine path={project.workspacePath} /> : <p className="flex items-center gap-1 break-all font-mono">{project.workspacePath}<ShowOnDiskButton path={project.workspacePath} /></p>}
          <ProjectFolderSettings projectId={project.id} workspacePath={project.workspacePath} isOwner={false} />
        </CardBody></Card> : null}
        {key === 'agents' ? <>
          <ProjectDefaults projectId={project.id} defaults={project.defaultConfig} />
          <ProjectAgentTools projectId={project.id} overrides={project.agentTools} crossProjects={project.crossProjects} isOwner={project.isOwner} />
        </> : null}
        {key === 'instructions' ? <Card>
          <CardHeader title={t('instructions.project.title')} description={t('instructions.project.description')} icon={<ProjectInstructionsIcon projectId={project.id} size={16} />} />
          <CardBody className="flex flex-col gap-4"><InstructionsSummary projectId={project.id} selected="project" /><ProjectInstructions projectId={project.id} /></CardBody>
        </Card> : null}
        {key === 'memory' ? <ProjectMemory projectId={project.id} /> : null}
        {key === 'skills' ? <ProjectSkills projectId={project.id} isOwner={project.isOwner} /> : null}
        {key === 'mcp' ? <ProjectMcpServers projectId={project.id} isOwner={project.isOwner} /> : null}
        {key === 'browsers' ? <ProjectBrowserProfiles projectId={project.id} isOwner={project.isOwner} /> : null}
        {key === 'pullRequests' && policy.data ? <PullRequestSettings projectId={project.id} data={policy.data} isOwner={project.isOwner} /> : null}
        {key === 'worktrees' ? <WorktreeBoard projectId={project.id} isRepository={project.git !== null} canClean={project.isOwner} showEmpty /> : null}
      </div>
    </section>
  ) : null)
  const { place, keep } = useKeptContent()

  // On a phone the sections are chips of its bar, and going between them adds nothing to go back through.
  if (phone) return <>
    <PhoneScreen title={project.name} mark={<ProjectMark project={project} size={26} />} memory={`project:${project.id}:${active}`} restore="always"
      detail={<>
        {sharedProjects ? <><span>{visibility}</span><span aria-hidden>·</span></> : null}
        {project.git ? <>
          <span className="truncate">{project.git.branch}</span>
          <span aria-hidden>·</span>
          <span>{t(project.git.isDirty ? 'project.git.dirty' : 'project.git.clean')}</span>
        </> : <span>{t('project.git.none')}</span>}
      </>}
      actions={<ScreenButton label={t('project.board.open')} onClick={() => navigate(`/p/${project.id}/board`)}><SquareKanban aria-hidden /></ScreenButton>}
      row={<TabStrip look="chips" label={t('project.navigation')} value={active}
        items={sections.map(({ key }) => ({ value: key, label: t(`project.section.${key}`), to: { pathname: location.pathname, search: choose(key) } }))} />}
    >
      {place}
    </PhoneScreen>
    {keep(content)}
  </>

  return <>
    <div className="flex h-full min-h-0 flex-col">
      <div className="shrink-0 border-b border-line bg-surface px-4 pt-4 md:px-8 md:pt-6">
        <header className="mx-auto grid w-full max-w-4xl grid-cols-[minmax(0,1fr)_auto] items-center gap-2 pb-3">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <NavColumnUnfoldButton />
            <h1 className="flex min-w-0 items-center gap-2.5 text-lg font-semibold tracking-tight">
              <ProjectAvatar project={project} className="size-7 shrink-0" />
              <span className="truncate">{project.name}</span>
            </h1>
          </div>
          <Button variant="ghost" size="sm" icon={<SquareKanban size={15} />} onClick={() => navigate(`/p/${project.id}/board`)}>
            {t('project.board.open')}
          </Button>
          <div className="col-span-2 flex flex-wrap items-center gap-2">
            {sharedProjects ? <Badge tone={project.visibility === 'shared' ? 'accent' : 'neutral'}>{visibility}</Badge> : null}
            {project.git ? <>
              <Badge icon={<GitBranch size={11} />}>{project.git.branch}</Badge>
              <Badge tone={project.git.isDirty ? 'caution' : 'positive'}>{t(project.git.isDirty ? 'project.git.dirty' : 'project.git.clean')}</Badge>
            </> : <Badge>{t('project.git.none')}</Badge>}
          </div>
        </header>
        <TabStrip label={t('project.navigation')} value={active} fill dense className="mx-auto max-w-4xl"
          items={sections.map(({ key, icon: Icon }) => ({
            value: key,
            label: t(`project.section.${key}`),
            icon: key === 'instructions' ? <ProjectInstructionsIcon projectId={project.id} size={15} /> : <Icon size={15} />,
            to: { pathname: location.pathname, search: choose(key) },
          }))} />
      </div>
      <ScrollArea memory={`project:${project.id}:${active}`} restore="always" className="min-h-0 flex-1">{place}</ScrollArea>
    </div>
    {keep(content)}
  </>
}

/** Where the project lives, whole: read on a phone rather than typed, so it wraps, and it can be copied. */
function PathLine({ path, children }: { path: string; children?: ReactNode }) {
  const t = useTranslate()
  return (
    <div className="flex min-h-11 items-center gap-1 rounded-xl bg-sunken py-2 pr-1 pl-3">
      <code className="type-13 min-w-0 flex-1 font-mono break-all text-ink">{path}</code>
      <ShowOnDiskButton path={path} />
      <CopyButton bare text={path} label={t('filetree.entry.copyPath')} />
      {children}
    </div>
  )
}

/**
 * Project image: upload, replace or remove.
 *
 * Agents supply one when missing; this card lets users choose their own or correct the agent's
 * choice.
 */
function ProjectImage({ project }: { project: ProjectDto }) {
  const t = useTranslate()
  const input = useRef<HTMLInputElement>(null)
  const setImage = useSetProjectImage()
  const removeImage = useRemoveProjectImage()
  const failure = setImage.error ?? removeImage.error
  const error = failure instanceof ApiRequestError ? failure.message : null

  return (
    <Card>
      <CardHeader
        title={t('project.image.title')}
        description={t('project.image.description')}
        icon={<ImagePlus size={16} />}
      />
      <CardBody className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <ProjectAvatar project={project} className="size-14" />
          <input
            ref={input}
            type="file"
            accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0]
              // Clear so choosing the same file twice triggers another upload.
              event.target.value = ''
              if (!file) return
              removeImage.reset()
              setImage.mutate({ id: project.id, file })
            }}
          />
          <Button
            variant="secondary"
            size="sm"
            disabled={setImage.isPending}
            onClick={() => input.current?.click()}
          >
            {project.image ? t('project.image.replace') : t('project.image.choose')}
          </Button>
          {project.image ? (
            <Button
              variant="ghost"
              size="sm"
              disabled={removeImage.isPending}
              onClick={() => {
                setImage.reset()
                removeImage.mutate(project.id)
              }}
            >
              {t('project.image.remove')}
            </Button>
          ) : null}
        </div>
        {project.image?.provisional ? (
          <p className="text-xs text-ink-faint">{t('project.image.provisional')}</p>
        ) : null}
        {error ? <Banner>{error}</Banner> : null}
      </CardBody>
    </Card>
  )
}

/**
 * Project presets: baseline for conversations opened here.
 *
 * Shared, unlike account defaults, and specific to the project: repository-useful MCP servers
 * benefit everyone, and extra directories have no meaning elsewhere. Hence owner-only writes,
 * like other project settings.
 *
 * Each CLI is independent and may specify nothing: “account defaults” is an absence, not an
 * empty preset, letting everyone start with their own. Existing conversations retain their own
 * configurations.
 */
function ProjectDefaults({
  projectId,
  defaults,
}: {
  projectId: string
  defaults: ProjectAgentDefaults
}) {
  const t = useTranslate()
  const update = useUpdateProject()
  const { data: settings } = useUserSettings()
  const phone = usePhoneLayout()

  const [agent, setAgent] = useState<AgentKind>('claude')
  /**
   * Pending choice until the project list is reread. Otherwise settings would revert during the
   * round trip, and disabling a preset would make it reappear under the pointer.
   */
  const [pending, setPending] = useState<{ [K in AgentKind]?: AgentConfig | null }>({})

  const stored = agent in pending ? (pending[agent] ?? null) : defaults[agent]
  // The selected value's CLI is authoritative: Claude configuration cannot configure
  // Codex, and the screen would display incorrect options.
  const preset = stored?.agent === agent ? stored : null
  const account = settings?.agentDefaults[agent] ?? defaultConfigFor(agent)

  const write = (config: AgentConfig | null) => {
    setPending((current) => ({ ...current, [agent]: config }))
    update.mutate({ id: projectId, defaultConfig: { agent, config } })
  }

  const { refusal, usable } = useConversationAgent(agent)
  const { groups, mcp, catalogError } = useAgentSettings({
    config: preset ?? account,
    onConfigChange: write,
    probeModels: usable,
    // The project's own servers appear too, always on: the defaults only choose among global ones.
    projectId,
  })

  const agents: Choice<AgentKind>[] = useAgentList().map((value) => ({
    value,
    label: agentLabel(value),
    hint: agentMeta(value).vendor,
    icon: <AgentIcon agent={value} size={16} />,
  }))

  const sources: Choice<'account' | 'project'>[] = [
    {
      value: 'account',
      label: t('project.defaults.source.account'),
      hint: t('project.defaults.source.account.hint'),
    },
    {
      value: 'project',
      label: t('project.defaults.source.project'),
      hint: t('project.defaults.source.project.hint'),
    },
  ]

  return (
    <Card>
      <CardHeader
        title={t('project.defaults.title')}
        description={phone ? `${t('project.defaults.description')} ${t('project.defaults.applies')}` : t('project.defaults.description')}
        icon={<SlidersHorizontal size={16} />}
      />
      <CardBody className="flex flex-col gap-4">
        <ChoiceList label={t('draft.cli.legend')} value={agent} options={agents} onChange={setAgent} />
        {refusal ? <Banner tone="caution">{refusal}</Banner> : null}

        <ChoiceList
          label={t('project.defaults.source')}
          value={preset ? 'project' : 'account'}
          options={sources}
          // Start presets from displayed account defaults: accepting the proposed baseline
          // must not require re-entering it.
          onChange={(source) => write(source === 'project' ? (preset ?? account) : null)}
        />

        {catalogError ? <Banner tone="caution">{t('composer.catalog.unavailable')}</Banner> : null}
        {update.isError ? <Banner>{t('project.defaults.save.error')}</Banner> : null}

        {/*
         * Nothing to expand while the project specifies nothing for this CLI: displayed account
         * defaults would become shared settings on click without anyone requesting it.
         */}
        {preset ? (
          <>
            {groups.map((group) => (
              <GroupField key={group.key} group={group} />
            ))}

            <div className="flex flex-col gap-1.5">
              <span className="flex items-center text-sm font-medium text-ink-soft">
                {t('project.defaults.mcp.label')}
                {phone ? <InfoHint label={t('project.defaults.mcp.label')}>{t('project.defaults.mcp.hint')}</InfoHint> : null}
              </span>
              {/*
               * The control already includes its icon and count; another marker would create
               * two handles for one setting.
               */}
              <div className="flex">{mcp}</div>
              {phone ? null : <p className="text-xs text-ink-faint">{t('project.defaults.mcp.hint')}</p>}
            </div>

            {phone ? null : <p className="text-xs text-ink-faint">{t('project.defaults.applies')}</p>}
          </>
        ) : null}
      </CardBody>
    </Card>
  )
}

function ProjectSettings({
  projectId,
  initialName,
  initialPath,
  initialVisibility,
  turnCheckpoints,
  hasConversations,
  onDeleted,
  children,
}: {
  projectId: string
  initialName: string
  turnCheckpoints: boolean
  initialPath: string
  initialVisibility: ProjectVisibility
  hasConversations: boolean
  onDeleted: () => void
  /** The rest of the page, before the removal where that one has a place of its own. */
  children: ReactNode
}) {
  const phone = usePhoneLayout()
  const [picking, setPicking] = useState(false)
  const updateProject = useUpdateProject()
  const deleteProject = useDeleteProject()
  const t = useTranslate()
  const sharedProjects = useCapability('sharedProjects')

  const [name, setName] = useState(initialName)
  const [workspacePath, setWorkspacePath] = useState(initialPath)
  const [visibility, setVisibility] = useState(initialVisibility)

  // Server values are authoritative on project changes or after saving.
  useEffect(() => {
    setName(initialName)
    setWorkspacePath(initialPath)
    setVisibility(initialVisibility)
  }, [projectId, initialName, initialPath, initialVisibility])

  const dirty =
    name !== initialName || workspacePath !== initialPath || visibility !== initialVisibility
  const pathChanged = workspacePath !== initialPath

  const error = updateProject.error instanceof ApiRequestError ? updateProject.error.message : null

  const remove = async () => {
    if (!await ask({ title: translate('project.settings.remove.confirm', { name: initialName }), body: translate('project.settings.remove.confirm.body'), confirmLabel: translate('project.settings.remove') })) return
    deleteProject.mutate(projectId, { onSuccess: onDeleted })
  }

  const fields = <>
    <Field
      label={t('project.settings.name')}
      value={name}
      onChange={(event) => setName(event.target.value)}
      autoCorrect="off"
    />

    {phone ? (
      <div className="flex flex-col gap-1.5">
        <span className="flex items-center text-sm font-medium text-ink-soft">
          {t('project.settings.workspacePath')}
          <InfoHint label={t('project.settings.workspacePath')}>{t('project.settings.workspacePath.hint')}</InfoHint>
        </span>
        <PathLine path={workspacePath}>
          <TooltipButton type="button" aria-label={t('pathField.browse')} onClick={() => setPicking(true)} className="hit flex h-9 w-10 items-center justify-center text-ink-faint"><FolderSearch aria-hidden size={18} /></TooltipButton>
        </PathLine>
        <DirectoryPicker open={picking} onOpenChange={setPicking} initialPath={workspacePath} onConfirm={setWorkspacePath} />
      </div>
    ) : (
      <PathField
        label={t('project.settings.workspacePath')}
        existingFolder={initialPath}
        value={workspacePath}
        onChange={setWorkspacePath}
        hint={t('project.settings.workspacePath.hint')}
      />
    )}

    <ProjectFolderSettings projectId={projectId} workspacePath={initialPath} isOwner />

    {pathChanged && hasConversations ? (
      <Banner tone="caution">{t('project.settings.pathChanged.warning')}</Banner>
    ) : null}

    {sharedProjects ? (
      <Select
        label={t('project.settings.visibility')}
        value={visibility}
        onChange={setVisibility}
        options={visibilityOptions()}
      />
    ) : null}

    {/* Applied on click outside the form: a switch, not a checkbox to save. */}
    <div className="flex items-center gap-3">
      <div className="flex min-w-0 flex-1 items-center gap-1">
        <p className="text-sm">{t('project.settings.checkpoints')}</p>
        <InfoHint label={t('common.about', { name: t('project.settings.checkpoints') })}>{t('project.settings.checkpoints.hint')}</InfoHint>
      </div>
      <Switch
        checked={turnCheckpoints}
        label={t('project.settings.checkpoints')}
        disabled={updateProject.isPending}
        onCheckedChange={(checked) => updateProject.mutate({ id: projectId, turnCheckpoints: checked })}
      />
    </div>

    {error ? <Banner>{error}</Banner> : null}

    <div className="flex flex-wrap items-center gap-2">
      <Button
        disabled={!dirty || !name.trim() || updateProject.isPending}
        icon={<Save size={15} />}
        onClick={() =>
          updateProject.mutate({ id: projectId, name: name.trim(), workspacePath, visibility })
        }
      >
        {t('project.settings.save')}
      </Button>
      {dirty ? (
        <Button
          variant="ghost"
          onClick={() => {
            setName(initialName)
            setWorkspacePath(initialPath)
            setVisibility(initialVisibility)
          }}
        >
          {t('project.settings.cancel')}
        </Button>
      ) : null}
    </div>
  </>

  if (phone) return <>
    <Card><CardBody className="flex flex-col gap-4">{fields}</CardBody></Card>
    {children}
    {/* What it destroys is said where it is confirmed, not under the eyes of whoever came to rename. */}
    <ListGroup><ListRow critical icon={<Trash2 />} title={t('project.settings.remove.project')} onClick={() => void remove()} /></ListGroup>
  </>
  return <>
    <Card>
      <CardHeader title={t('project.settings.title')} icon={<FolderOpen size={16} />} />
      <CardBody className="flex flex-col gap-4">{fields}</CardBody>
      <div className="flex flex-wrap items-center gap-3 border-t border-line px-5 py-4">
        <TriangleAlert size={16} className="shrink-0 text-caution" />
        <p className="min-w-0 flex-1 text-sm text-ink-faint">{t('project.settings.remove.notice')}</p>
        <Button variant="danger" size="sm" icon={<Trash2 size={15} />} onClick={() => void remove()}>
          {t('project.settings.remove')}
        </Button>
      </div>
    </Card>
    {children}
  </>
}
