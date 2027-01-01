import { useTranslate } from './lib/i18n'
import { Suspense, useEffect, useState } from 'react'
import { lazyWithReload } from './lib/lazy-reload'
import { BrowserRouter, Navigate, Route, Routes, useLocation, useParams } from 'react-router-dom'
import { AppRouter } from './components/AppRouter'
import { AppShell } from './components/AppShell'
import { lazyPage, Nothing, PageRoutes, usePagesAtRest } from './components/LazyPage'
import { PageNotFound, StripPageFrame } from './components/PageLoading'
import { DiscussionsScreen } from './components/phone/DiscussionsScreen'
import { PhoneList } from './components/phone/PhoneList'
import { ProjectsScreen } from './components/phone/ProjectsScreen'
import { dismissBootMark } from './lib/boot-mark'
import { ServerUnreachable } from './components/ServerUnreachable'
import { useInstance } from './lib/instance'
import { HOME_PATH } from './lib/nav-space'
import { openAccount } from './lib/persisted-map'
import { queryKeys } from './lib/query-keys'
import { useCurrentUser } from './lib/session'
import { useAnswered } from './lib/use-answered'
import { useDateFormat, useRecordInterfaceLanguage, useUserSettings } from './lib/user-settings'
import { useProjects } from './lib/projects'
import { ConversationPage } from './routes/ConversationPage'
import { DraftConversationPage } from './routes/DraftConversationPage'
import { HomePage } from './routes/HomePage'
import { StartPage } from './routes/StartPage'
import { LoginPage } from './routes/LoginPage'
import { MCP_CONSENT_PATH, builtinAgentSchema, isAcpAgent, newConversationPath, USER_BROWSER_LINK_BROWSER_PATH, type AgentKind } from '@sillage/protocol'
import { LegacyCliSettingsRedirect, SettingsLayout, SettingsSectionLoading } from './routes/SettingsPage'

/** Settings sections: only the layout and its section list stay in the main bundle. */
const settingsPage: typeof lazyPage = (fetch, options) => lazyPage(fetch, { frame: SettingsSectionLoading, ...options })

const BoardPage = lazyPage(() => import('./routes/BoardPage').then((module) => ({ default: module.BoardPage })), { frame: StripPageFrame, ready: true })
const WorktreesPage = lazyPage(() => import('./routes/WorktreesPage').then((module) => ({ default: module.WorktreesPage })), { ready: true })
const ProjectPage = lazyPage(() => import('./routes/ProjectPage').then((module) => ({ default: module.ProjectPage })), { ready: true })
// Beside the page, the panel shows them.
const ProjectFilesScreen = lazyPage(() => import('./components/phone/ProjectFilesScreen').then((module) => ({ default: module.ProjectFilesScreen })))
/** As the starting pages it belongs with: the ground alone, no bar to outline. */
const NewProjectPage = lazyPage(() => import('./routes/NewProjectPage').then((module) => ({ default: module.NewProjectPage })), { frame: Nothing, ready: true })
const McpConsentPage = lazyPage(() => import('./routes/McpConsentPage').then((module) => ({ default: module.McpConsentPage })))
const LinkBrowserPage = lazyPage(() => import('./routes/LinkBrowserPage').then((module) => ({ default: module.LinkBrowserPage })))
// Load on demand: explorer and script editor are used only here and the main bundle has no precache headroom.
const AutomationPage = lazyPage(() => import('./routes/AutomationPage').then((module) => ({ default: module.AutomationPage })))
// The wall pulls its own styles and query tooling: keep them out of the main bundle, close to the precache limit.
const ConsumptionPage = lazyPage(() => import('./routes/ConsumptionPage').then((module) => ({ default: module.ConsumptionPage })), { frame: StripPageFrame, ready: true })
const WallPage = lazyPage(() => import('./routes/WallPage').then((module) => ({ default: module.WallPage })), { ready: true })
// Onboarding runs once per account: its code, including QR generation, does not belong in the main bundle.
const OnboardingPage = lazyWithReload(() => import('./routes/OnboardingPage').then((module) => ({ default: module.OnboardingPage })))
// The benchmark form carries the lineup editor and presets: only people creating a benchmark load them.
const NewBenchmarkPage = lazyPage(() => import('./routes/NewBenchmarkPage').then((module) => ({ default: module.NewBenchmarkPage })))
// Same for a benchmark's page, with its tables, comparison and outputs viewer.
const BenchmarkPage = lazyPage(() => import('./routes/BenchmarkPage').then((module) => ({ default: module.BenchmarkPage })), { frame: StripPageFrame })
// Rarely opened, and the main bundle sits at the PWA precache limit: kept out of it.
const SkillEditorPage = lazyPage(() => import('./routes/SkillEditorPage').then((module) => ({ default: module.SkillEditorPage })))
const DesignPage = lazyPage(() => import('./routes/DesignPage').then((module) => ({ default: module.DesignPage })))
// The main bundle sits near the 3 MiB precache cap: a page few people open loads on demand.
const ReleaseNotesSection = settingsPage(() => import('./routes/ReleaseNotesSection').then((module) => ({ default: module.ReleaseNotesSection })))
// Screens opened now and then, off the main path of projects and conversations: the main bundle
// must stay under the PWA precache limit, and every lazy chunk is precached all the same.
const DiscussionFilesPage = lazyPage(() => import('./routes/DiscussionFilesPage').then((module) => ({ default: module.DiscussionFilesPage })))
const PersonalMemoryPage = lazyPage(() => import('./routes/PersonalMemoryPage').then((module) => ({ default: module.PersonalMemoryPage })), { frame: StripPageFrame })
const PullRequestsPage = lazyPage(() => import('./routes/PullRequestsPage').then((module) => ({ default: module.PullRequestsPage })), { frame: StripPageFrame, ready: true })
const PullRequestPage = lazyPage(() => import('./routes/PullRequestsPage').then((module) => ({ default: module.PullRequestPage })), { ready: true })
const BenchmarksPage = lazyPage(() => import('./routes/BenchmarksPage').then((module) => ({ default: module.BenchmarksPage })), { frame: StripPageFrame, ready: true })
const ResourcesPage = lazyPage(() => import('./routes/ResourcesPage').then((module) => ({ default: module.ResourcesPage })), { frame: StripPageFrame, ready: true })
const ServicesPage = lazyPage(() => import('./routes/ServicesPage').then((module) => ({ default: module.ServicesPage })), { frame: StripPageFrame, ready: true })
const BrowserProfilePage = lazyPage(() => import('./routes/BrowserProfilePage').then((module) => ({ default: module.BrowserProfilePage })))
const SchedulePage = lazyPage(() => import('./routes/SchedulePage').then((module) => ({ default: module.SchedulePage })), { ready: true })
const DecisionsPage = lazyPage(() => import('./routes/DecisionsPage').then((module) => ({ default: module.DecisionsPage })), { ready: true })
const NotificationsPage = lazyPage(() => import('./routes/NotificationsPage').then((module) => ({ default: module.NotificationsPage })), { ready: true })
const AboutSection = settingsPage(() => import('./routes/AboutSection').then((module) => ({ default: module.AboutSection })), { ready: true })
const AccountSection = settingsPage(() => import('./routes/AccountSection').then((module) => ({ default: module.AccountSection })), { ready: true })
const StorageSettingsPage = settingsPage(() => import('./routes/StorageSettingsPage').then((module) => ({ default: module.StorageSettingsPage })))
const ArchivingSettingsPage = settingsPage(() => import('./routes/ArchivingSettingsPage').then((module) => ({ default: module.ArchivingSettingsPage })))
const RemoteProjectPage = lazyPage(() => import('./routes/RemoteProjectPage').then(module => ({ default: module.RemoteProjectPage })))
const MachinesSettingsPage = settingsPage(() => import('./routes/MachinesSettingsPage').then((module) => ({ default: module.MachinesSettingsPage })))
const RemoteAccessSettingsPage = settingsPage(() => import('./routes/RemoteAccessSettingsPage').then((module) => ({ default: module.RemoteAccessSettingsPage })))
const GeneralSection = settingsPage(() => import('./routes/GeneralSection').then((module) => ({ default: module.GeneralSection })), { ready: true })
const AppearanceSection = settingsPage(() => import('./routes/AppearanceSection').then((module) => ({ default: module.AppearanceSection })), { ready: true })
const CliSettingsPage = settingsPage(() => import('./routes/CliSettingsPage').then((module) => ({ default: module.CliSettingsPage })), { ready: true })
const OtherAgentsPage = settingsPage(() => import('./routes/OtherAgentsPage').then((module) => ({ default: module.OtherAgentsPage })))
const VoiceSettingsPage = settingsPage(() => import('./routes/VoiceSettingsPage').then((module) => ({ default: module.VoiceSettingsPage })))
const McpSettingsPage = settingsPage(() => import('./routes/McpSettingsPage').then((module) => ({ default: module.McpSettingsPage })))
const InstructionsSettingsPage = settingsPage(() => import('./routes/InstructionsSettingsPage').then((module) => ({ default: module.InstructionsSettingsPage })))
const SkillLibrarySettingsPage = settingsPage(() => import('./routes/SkillLibrarySettingsPage').then((module) => ({ default: module.SkillLibrarySettingsPage })))
const NotificationsSection = settingsPage(() => import('./routes/NotificationsSection').then((module) => ({ default: module.NotificationsSection })), { ready: true })
const ApiTokensSettingsPage = settingsPage(() => import('./routes/ApiTokensSettingsPage').then((module) => ({ default: module.ApiTokensSettingsPage })))
const GitCredentialsSettingsPage = settingsPage(() => import('./routes/GitCredentialsSettingsPage').then((module) => ({ default: module.GitCredentialsSettingsPage })))
const SecretsSettingsPage = settingsPage(() => import('./routes/SecretsSettingsPage').then((module) => ({ default: module.SecretsSettingsPage })))
const FilesSettingsPage = settingsPage(() => import('./routes/FilesSettingsPage').then((module) => ({ default: module.FilesSettingsPage })))
const SessionsSettingsPage = settingsPage(() => import('./routes/SessionsSettingsPage').then((module) => ({ default: module.SessionsSettingsPage })))
const PreviewSettingsPage = settingsPage(() => import('./routes/PreviewSettingsPage').then((module) => ({ default: module.PreviewSettingsPage })))
const UsageLimitsSettingsPage = settingsPage(() => import('./routes/UsageLimitsSettingsPage').then((module) => ({ default: module.UsageLimitsSettingsPage })))
const UsersSettingsPage = settingsPage(() => import('./routes/UsersSettingsPage').then((module) => ({ default: module.UsersSettingsPage })))
const NewsSettingsPage = settingsPage(() => import('./routes/NewsSettingsPage').then((module) => ({ default: module.NewsSettingsPage })))
const SoundsSettingsPage = settingsPage(() => import('./routes/SoundsSettingsPage').then((module) => ({ default: module.SoundsSettingsPage })))
const RadioSettingsPage = settingsPage(() => import('./routes/RadioSettingsPage').then((module) => ({ default: module.RadioSettingsPage })))
const UserBrowserSettingsPage = settingsPage(() => import('./routes/UserBrowserSettingsPage').then((module) => ({ default: module.UserBrowserSettingsPage })))
const FeaturesSettingsPage = settingsPage(() => import('./routes/FeaturesSettingsPage').then((module) => ({ default: module.FeaturesSettingsPage })))
const BrowserProfilesSettingsPage = settingsPage(() => import('./routes/BrowserProfilesSettingsPage').then((module) => ({ default: module.BrowserProfilesSettingsPage })))
const AgentToolsSettingsPage = settingsPage(() => import('./components/agent-tools/AgentTools').then((module) => ({ default: module.AgentToolsSettingsPage })))

/** Where each CLI's accounts lived before it had a page of its own; a CLI added since never had one. */
const LEGACY_ACCOUNT_PAGES: readonly (readonly [path: string, agent: AgentKind])[] = [
  ['comptes-claude', 'claude'],
  ['comptes-codex', 'codex'],
  ['comptes-grok', 'grok'],
  ['comptes-copilot', 'copilot'],
  ['fournisseurs-opencode', 'opencode'],
  ['comptes-antigravity', 'antigravity'],
]

/**
 * After a first run that opened no welcome conversation, no CLI being installed yet: create the
 * first project if none exists, otherwise show home.
 */
function OnboardingExit() {
  const { data: projects } = useProjects()
  if (!projects) return null
  return <Navigate to={projects.length > 0 ? '/' : '/projects/new'} replace />
}

/** An address the router does not know, shown in the shell with a way back. */
function NotFoundRoute() {
  const t = useTranslate()
  return <PageNotFound title={t('notFound.page')} />
}

/** The page of an agent an administrator added: which ones exist is known by the server alone, so no route names them. */
function AddedAgentRoute() {
  const { agent = '' } = useParams()
  return isAcpAgent(agent) ? <CliSettingsPage key={agent} agent={agent} /> : <NotFoundRoute />
}

/** To the sign-in page, which must lead back here: the address may come from a notification. */
function SignInFirst() {
  const { pathname, search, hash } = useLocation()
  return <Navigate to="/login" replace state={{ from: pathname + search + hash }} />
}

function SignedIn() {
  const { from } = (useLocation().state as { from?: string } | null) ?? {}
  return <Navigate to={from ?? '/'} replace />
}

/** Home only picks where to go: the startup mark stays over it, until a page to look at. */
function BootMarkOnArrival() {
  const { pathname } = useLocation()
  useEffect(() => { if (pathname !== '/') dismissBootMark() }, [pathname])
  return null
}

function PagesAtRest() {
  usePagesAtRest()
  return null
}

/** Inside the boundary of a lazy first screen: takes the startup mark away once it is there. */
function BootMarkEnd() {
  useEffect(dismissBootMark, [])
  return null
}

/**
 * The first run's routers carry their own key: when it ends, the application's router mounts anew
 * and reads the address the first run left (the welcome conversation's, see `useStartWelcome`).
 * Kept as the same element, React would hand it the first run's location, `/bienvenue`.
 */
const FIRST_RUN_ROUTER = 'first-run'

/** How long the startup mark covers a server that does not answer before the page says so. */
const SILENT_SERVER_MS = 3_000

export function App() {
  const { data: user, isPending, isError, isFetching, refetch } = useCurrentUser()
  // Await with the session so screens read capabilities without an intermediate state.
  const { data: instance, isPending: instancePending } = useInstance()
  // Account settings determine whether onboarding is due: await them too to avoid briefly rendering
  // the app before opening it.
  const { data: settings, isPending: settingsPending } = useUserSettings(Boolean(user))
  // What the device kept may predate the end of the onboarding: only the server can open it again.
  const settingsAnswered = useAnswered(queryKeys.userSettings.root())
  const onboardingUnsure = Boolean(settings?.onboarding.pending && !settingsAnswered)
  useRecordInterfaceLanguage(user ? settings : undefined)
  useDateFormat(user ? settings : undefined)

  // Nothing of our own while the session is checked: the startup mark of index.html covers this
  // wait, and holds back in browsers, where a spinner flashing by distracts more than nothing.
  const waiting = isPending || instancePending || Boolean(user && (settingsPending || onboardingUnsure))
  const [silent, setSilent] = useState(false)
  useEffect(() => {
    if (!waiting) return
    const timer = setTimeout(() => setSilent(true), SILENT_SERVER_MS)
    return () => { clearTimeout(timer); setSilent(false) }
  }, [waiting])
  // Neither signed in nor signed out: the server has not answered, and the device kept nothing.
  const unreachable = user === undefined && (isError || silent)
  const booting = waiting && !unreachable && !(silent && user !== undefined)
  // Onboarding is due: this account's own, or the first account of a database without one.
  const welcome = Boolean(user ? settings?.onboarding.pending && !onboardingUnsure : instance?.needsSetup && instance.capabilities.passwordAuth)
  useEffect(() => {
    // The onboarding is a chunk of its own: the mark stays until it has loaded (BootMarkEnd).
    if (!booting && (unreachable || !user) && !welcome) dismissBootMark()
  }, [booting, welcome, unreachable, user])
  if (booting) return null
  if (unreachable) return <ServerUnreachable trying={isFetching} retry={() => void refetch()} />
  // Before anything reads a draft or a place kept on the device: they are this account's.
  if (user) openAccount(user.id)

  const onboarding = (
    <Suspense fallback={null}>
      <BootMarkEnd />
      <OnboardingPage />
    </Suspense>
  )

  if (!user) {
    // A database with no account has no login page to offer: onboarding starts by creating the
    // first account at any address.
    if (welcome) {
      return (
        <BrowserRouter key={FIRST_RUN_ROUTER}>
          <Routes>
            <Route path="*" element={onboarding} />
          </Routes>
        </BrowserRouter>
      )
    }
    return (
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path={USER_BROWSER_LINK_BROWSER_PATH} element={<LinkBrowserPage />} />
          <Route path="*" element={<SignInFirst />} />
        </Routes>
      </BrowserRouter>
    )
  }

  // Due onboarding occupies the entire screen until finished or skipped and resumes at its saved
  // step on any device.
  if (welcome) {
    return (
      <BrowserRouter key={FIRST_RUN_ROUTER}>
        <Routes>
          <Route path="/bienvenue" element={onboarding} />
          <Route path={MCP_CONSENT_PATH} element={<McpConsentPage />} />
          <Route path={USER_BROWSER_LINK_BROWSER_PATH} element={<LinkBrowserPage />} />
          <Route path="*" element={<Navigate to="/bienvenue" replace />} />
        </Routes>
      </BrowserRouter>
    )
  }

  return (
    // Another account signed in from another tab: nothing of the previous one may stay mounted.
    <AppRouter key={user.id}>
      <BootMarkOnArrival />
      <PagesAtRest />
      <PageRoutes>
        <Route path="/login" element={<SignedIn />} />
        <Route path={MCP_CONSENT_PATH} element={<McpConsentPage />} />
        <Route path="/bienvenue" element={<OnboardingExit />} />
        {/* Outside the shell: the Desktop app opens it in the user's own browser, signed in or not. */}
        <Route path={USER_BROWSER_LINK_BROWSER_PATH} element={<LinkBrowserPage />} />
        <Route element={<AppShell />}>
          <Route path="/" element={<HomePage />} />
          <Route path={HOME_PATH} element={<StartPage />} />
          {/* The lists of a phone: they stand beside the page on a larger screen, which goes on from there. */}
          <Route path="/machines/:linkId/p/:projectId/*" element={<RemoteProjectPage />} />
          <Route path="/machines/:linkId/discussions/*" element={<RemoteProjectPage />} />
          <Route path="/projects" element={<PhoneList><ProjectsScreen /></PhoneList>} />
          <Route path="/p/:projectId/sessions" element={<PhoneList><ProjectsScreen /></PhoneList>} />
          <Route path="/p/:projectId/files" element={<PhoneList><ProjectFilesScreen /></PhoneList>} />
          <Route path="/discussions" element={<PhoneList otherwise={newConversationPath(null)}><DiscussionsScreen /></PhoneList>} />
          <Route path="/discussions/new" element={<DraftConversationPage key="personal" />} />
          <Route path="/discussions/files" element={<Suspense fallback={null}><DiscussionFilesPage /></Suspense>} />
          <Route path="/discussions/files/:folderId" element={<Suspense fallback={null}><DiscussionFilesPage /></Suspense>} />
          <Route path="/discussions/memory" element={<Suspense fallback={null}><PersonalMemoryPage /></Suspense>} />
          <Route path="/discussions/:conversationId" element={<ConversationPage key="personal" />} />
          <Route path="/pulls" element={<Suspense fallback={null}><PullRequestsPage /></Suspense>} />
          <Route path="/pulls/:owner/:name/:number" element={<Suspense fallback={null}><PullRequestPage /></Suspense>} />
          <Route path="/benchmarks" element={<Suspense fallback={null}><BenchmarksPage /></Suspense>} />
          <Route path="/benchmarks/new" element={<Suspense fallback={null}><NewBenchmarkPage /></Suspense>} />
          <Route path="/benchmarks/:id" element={<Suspense fallback={null}><BenchmarkPage /></Suspense>} />
          <Route path="/automations" element={<Suspense fallback={null}><SchedulePage /></Suspense>} />
          <Route path="/automations/:taskId" element={<Suspense fallback={null}><AutomationPage /></Suspense>} />
          <Route path="/projects/new" element={<NewProjectPage />} />
          <Route path="/services" element={<Suspense fallback={null}><ServicesPage /></Suspense>} />
          <Route path="/browser-profiles/:profileId" element={<Suspense fallback={null}><BrowserProfilePage /></Suspense>} />
          <Route path="/resources" element={<Suspense fallback={null}><ResourcesPage /></Suspense>} />
          <Route path="/consumption" element={<Suspense fallback={null}><ConsumptionPage /></Suspense>} />
          <Route path="/decisions" element={<Suspense fallback={null}><DecisionsPage /></Suspense>} />
          <Route path="/notifications" element={<Suspense fallback={null}><NotificationsPage /></Suspense>} />
          {/* The same page: the list stays where it is when a message opens beside it. */}
          <Route path="/notifications/:id" element={<Suspense fallback={null}><NotificationsPage /></Suspense>} />
          <Route path="/wall" element={<Suspense fallback={null}><WallPage /></Suspense>} />
          <Route path="/p/:projectId" element={<ProjectPage />} />
          <Route path="/p/:projectId/board" element={<BoardPage />} />
          <Route path="/p/:projectId/worktrees" element={<WorktreesPage />} />
          <Route path="/p/:projectId/pulls" element={<Suspense fallback={null}><PullRequestsPage /></Suspense>} />
          <Route path="/p/:projectId/pulls/:number" element={<Suspense fallback={null}><PullRequestPage /></Suspense>} />
          <Route path="/p/:projectId/schedules" element={<Suspense fallback={null}><SchedulePage /></Suspense>} />
          <Route path="/p/:projectId/schedules/:taskId" element={<Suspense fallback={null}><AutomationPage /></Suspense>} />
          {/* Before ID routes so new is not mistaken for a conversation. */}
          <Route path="/p/:projectId/c/new" element={<DraftConversationPage />} />
          <Route path="/p/:projectId/c/:conversationId" element={<ConversationPage />} />
          <Route path="/settings" element={<SettingsLayout />}>
            <Route path="compte" element={<Suspense fallback={null}><AccountSection /></Suspense>} />
            <Route path="general" element={<Suspense fallback={null}><GeneralSection /></Suspense>} />
            <Route path="apparence" element={<Suspense fallback={null}><AppearanceSection /></Suspense>} />
            <Route path="fonctionnalites" element={<Suspense fallback={null}><FeaturesSettingsPage /></Suspense>} />
            <Route path="veille" element={<Suspense fallback={null}><NewsSettingsPage /></Suspense>} />
            <Route path="sons" element={<Suspense fallback={null}><SoundsSettingsPage /></Suspense>} />
            <Route path="radio" element={<Suspense fallback={null}><RadioSettingsPage /></Suspense>} />
            <Route path="navigateur" element={<Suspense fallback={null}><UserBrowserSettingsPage /></Suspense>} />
            <Route path="navigateurs-sillage" element={<Suspense fallback={null}><BrowserProfilesSettingsPage /></Suspense>} />
            <Route path="notifications" element={<Suspense fallback={null}><NotificationsSection /></Suspense>} />
            {/* One page per CLI, keyed so a dialog or a pending choice never carries over to another CLI. */}
            {builtinAgentSchema.options.map((agent) => (
              <Route key={agent} path={agent} element={<Suspense fallback={null}><CliSettingsPage key={agent} agent={agent} /></Suspense>} />
            ))}
            <Route path="other-agents" element={<Suspense fallback={null}><OtherAgentsPage /></Suspense>} />
            <Route path=":agent" element={<AddedAgentRoute />} />
            {/* Where CLI settings lived before each CLI had its page: links in notifications, guides and bookmarks. */}
            <Route path="cli" element={<LegacyCliSettingsRedirect tab="defaults" />} />
            <Route path="cli-versions" element={<LegacyCliSettingsRedirect tab="general" />} />
            <Route path="limites" element={<Suspense fallback={null}><UsageLimitsSettingsPage /></Suspense>} />
            <Route path="projets" element={<Navigate to="/projects/new" replace />} />
            <Route path="mcp" element={<Suspense fallback={null}><McpSettingsPage /></Suspense>} />
            <Route path="consignes" element={<Suspense fallback={null}><InstructionsSettingsPage /></Suspense>} />
            <Route path="skills" element={<Suspense fallback={null}><SkillLibrarySettingsPage /></Suspense>} />
            <Route path="api" element={<Suspense fallback={null}><ApiTokensSettingsPage /></Suspense>} />
            <Route path="git" element={<Suspense fallback={null}><GitCredentialsSettingsPage /></Suspense>} />
            {LEGACY_ACCOUNT_PAGES.map(([path, agent]) => (
              <Route key={path} path={path} element={<LegacyCliSettingsRedirect agent={agent} tab="accounts" />} />
            ))}
            <Route path="secrets" element={<Suspense fallback={null}><SecretsSettingsPage /></Suspense>} />
            <Route path="voix" element={<Suspense fallback={null}><VoiceSettingsPage /></Suspense>} />
            {/* Where dictation lived before voice had a page of its own. */}
            <Route path="dictee" element={<Navigate to="/settings/voix?section=providers" replace />} />
            <Route path="archivage" element={<Suspense fallback={null}><ArchivingSettingsPage /></Suspense>} />
            <Route path="stockage" element={<Suspense fallback={null}><StorageSettingsPage /></Suspense>} />
            <Route path="machines" element={<Suspense fallback={null}><MachinesSettingsPage /></Suspense>} />
            <Route path="acces-distant" element={<Suspense fallback={null}><RemoteAccessSettingsPage /></Suspense>} />
            <Route path="sessions" element={<Suspense fallback={null}><SessionsSettingsPage /></Suspense>} />
            <Route path="fichiers" element={<Suspense fallback={null}><FilesSettingsPage /></Suspense>} />
            <Route path="apercus" element={<Suspense fallback={null}><PreviewSettingsPage /></Suspense>} />
            <Route path="outils-agents" element={<AgentToolsSettingsPage />} />
            <Route path="comptes" element={<Suspense fallback={null}><UsersSettingsPage /></Suspense>} />
            <Route path="a-propos" element={<Suspense fallback={null}><AboutSection /></Suspense>} />
            <Route path="notes-de-version" element={<Suspense fallback={null}><ReleaseNotesSection /></Suspense>} />
          </Route>
          <Route path="/skills/:skillId" element={<Suspense fallback={null}><SkillEditorPage /></Suspense>} />
          <Route path="/design" element={<Suspense fallback={null}><DesignPage /></Suspense>} />
          {/* Inside the shell: an unknown address says so instead of silently landing on home. */}
          <Route path="*" element={<NotFoundRoute />} />
        </Route>
      </PageRoutes>
    </AppRouter>
  )
}
