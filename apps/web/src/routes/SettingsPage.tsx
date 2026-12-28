import { AppWindow, Archive, AudioLines, Bell, BookOpen, Bot, Boxes, ChevronLeft, ChevronRight, Cpu, Database, FileText, FolderTree, GitBranch, Globe, Info, KeyRound, MonitorPlay, Palette, Plug, Radio, Rss, ScrollText, Search, Settings, Shield, Terminal, TimerReset, ToggleRight, UserRound, Users, Volume2, Wrench, X } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { NavLink, Navigate, Outlet, useLocation, useSearchParams } from 'react-router-dom'
import { agentLabel, agentMeta } from '../lib/agent-identities'
import { formatDateTime } from '../lib/dates'
import { useTranslate, type MessageKey } from '../lib/i18n'
import { builtinAgentSchema, cliSettingsPath, foldForMatch, VOICE_PROVIDER_IDS, VOICE_PROVIDERS, type AgentKind, type CliSettingsTab, type InstanceCapabilities } from '@sillage/protocol'
import { useInstance } from '../lib/instance'
import { useCurrentUser } from '../lib/session'
import { availabilityOf, cliNeedsUpdate, useAgentAvailability } from '../lib/agents'
import { CLI_PAGE_LAYOUT, addedAgentPages } from '../lib/cli-settings'
import { queryKeys } from '../lib/query-keys'
import { useVersionInfo } from '../lib/system'
import { useAnswered } from '../lib/use-answered'
import { UpdateDot } from '../components/UpdateDot'
import { AgentIcon } from '../components/AgentIcon'
import { useMediaQuery, usePhoneLayout } from '../lib/viewport'
import { PhoneSettings } from '../components/phone/PhoneSettings'
import { SettingsBarContext, SettingsHeader, SettingsPlaceContext } from '../components/settings/SettingsKit'
import { BarPiece, Field, IconButton, ListBones, Page, PageBody, PageContext, Screen, ScrollArea, cx, usePageFrame } from '../components/ui'
import { useKeptContent } from '../components/ui/KeptContent'
import { PageTabsContext } from '../components/ui/page-tabs'
import { LoadingStatus, Skeleton } from '../components/ui/Loading'

/**
 * Settings grouped by category.
 *
 * A single page stacked unrelated cards, lengthening with each setting. Categories are routes:
 * shareable, bookmarkable, and navigable with the phone back button.
 *
 * Two layouts share one route tree. On large screens the list occupies a left column beside the
 * section. On touch screens the list is the page: `/settings` shows it alone; opening a
 * category replaces it, with a way back. This familiar list-detail pattern avoids squeezing a
 * navigation column into insufficient width. A phone draws both as screens of its own
 * (`PhoneSettings`, `PhoneSection`).
 *
 * Groups are headings, not disclosure buttons: the list is short enough to scroll, and folding
 * hid where a category lived behind a click, which is what the user came to find out.
 */
export type Section = SectionName & {
  to: string
  group: 'personal' | 'agents' | 'workspace' | 'administration' | 'about'
  /** The CLI a per-CLI page belongs to: its entry carries that CLI's update dot. */
  agent?: AgentKind
  descriptionKey: MessageKey
  keywords?: (t: ReturnType<typeof useTranslate>) => string
  icon: ReactNode
  adminOnly?: boolean
  /** Instance capability required for this category to make sense. */
  requires?: keyof InstanceCapabilities
}

/** A category's name: a translated label, or a proper name that is not translated (a CLI's). */
type SectionName = { labelKey: MessageKey; label?: never } | { label: string; labelKey?: never }

export function sectionLabel(section: SectionName, t: ReturnType<typeof useTranslate>): string {
  return section.label ?? t(section.labelKey)
}

/** Where an administrator adds agents. Those of the server are listed just before it, for everyone. */
const OTHER_AGENTS = 'other-agents'

const addedAgentSection = (agent: AgentKind): Section => ({
  to: agent,
  group: 'agents',
  label: agentLabel(agent),
  descriptionKey: 'acp.settings.page',
  keywords: (t) => [agentMeta(agent).vendor, t('settings.section.cliPage.keywords')].join(' '),
  icon: <AgentIcon agent={agent} size={16} />,
})

/**
 * Categories visible to this user on this instance, `added` being the agents an administrator added
 * to it. Shared with search, which must not suggest categories hidden by the page.
 */
export function visibleSections(isAdmin: boolean, capabilities: InstanceCapabilities | undefined, added: readonly AgentKind[] = []): Section[] {
  return SECTIONS.flatMap((section) => (section.to === OTHER_AGENTS ? [...added.map(addedAgentSection), section] : [section])).filter(
    (section) =>
      (!section.adminOnly || isAdmin) && (!section.requires || (capabilities?.[section.requires] ?? true)),
  )
}

/** Read through `visibleSections`, which enforces permissions and capabilities. */
const SECTIONS: Section[] = [
  {
    to: 'compte',
    group: 'personal',
    labelKey: 'settings.section.account',
    descriptionKey: 'settings.section.account.description',
    icon: <UserRound size={16} />,
    requires: 'passwordAuth',
  },
  {
    to: 'general',
    group: 'personal',
    labelKey: 'settings.section.general',
    descriptionKey: 'settings.section.general.description',
    icon: <Settings size={16} />,
  },
  {
    to: 'apparence',
    group: 'personal',
    labelKey: 'settings.section.appearance',
    descriptionKey: 'settings.section.appearance.description',
    icon: <Palette size={16} />,
  },
  {
    to: 'fonctionnalites',
    group: 'personal',
    labelKey: 'features.title',
    descriptionKey: 'features.description',
    keywords: (t) => t('settings.section.features.keywords'),
    icon: <ToggleRight size={16} />,
  },
  {
    to: 'notifications',
    group: 'personal',
    labelKey: 'settings.section.notifications',
    descriptionKey: 'settings.section.notifications.description',
    icon: <Bell size={16} />,
  },
  {
    to: 'voix',
    group: 'personal',
    labelKey: 'settings.section.voice',
    descriptionKey: 'settings.section.voice.description',
    keywords: (t) => [t('settings.section.voice.keywords'), ...VOICE_PROVIDER_IDS.map((id) => VOICE_PROVIDERS[id].name)].join(' '),
    icon: <AudioLines size={16} />,
  },
  {
    to: 'sons',
    group: 'personal',
    labelKey: 'sounds.title',
    descriptionKey: 'sounds.nav.description',
    icon: <Volume2 size={16} />,
  },
  {
    to: 'veille',
    group: 'personal',
    labelKey: 'news.title',
    descriptionKey: 'news.description',
    icon: <Rss size={16} />,
  },
  {
    to: 'radio',
    group: 'personal',
    labelKey: 'radio.settings.title',
    descriptionKey: 'radio.settings.description',
    icon: <Radio size={16} />,
  },
  {
    to: 'navigateur',
    group: 'personal',
    labelKey: 'userBrowser.settings.title',
    descriptionKey: 'userBrowser.settings.nav',
    icon: <AppWindow size={16} />,
  },
  {
    to: 'navigateurs-sillage',
    group: 'personal',
    labelKey: 'browserProfiles.settings.title',
    descriptionKey: 'browserProfiles.settings.nav',
    icon: <Globe size={16} />,
  },
  /*
   * One entry per CLI, with everything that belongs to it in tabs (version, defaults, accounts):
   * entries by kind of setting made the same CLI's settings three entries apart.
   */
  ...builtinAgentSchema.options.map((agent): Section => ({
    to: agent,
    group: 'agents',
    label: agentLabel(agent),
    descriptionKey: CLI_PAGE_LAYOUT[agent].description,
    keywords: (t) => [agentMeta(agent).vendor, t('settings.section.cliPage.keywords'), t(CLI_PAGE_LAYOUT[agent].keywords)].join(' '),
    icon: <AgentIcon agent={agent} size={16} />,
    agent,
  })),
  {
    to: OTHER_AGENTS,
    group: 'agents',
    labelKey: 'acp.settings.title',
    descriptionKey: 'acp.settings.description',
    keywords: (t) => t('acp.settings.keywords'),
    icon: <Boxes size={16} />,
    adminOnly: true,
  },
  {
    to: 'limites',
    group: 'agents',
    labelKey: 'settings.section.usageLimits',
    descriptionKey: 'settings.section.usageLimits.description',
    icon: <TimerReset size={16} />,
  },
  {
    to: 'mcp',
    group: 'workspace',
    labelKey: 'settings.section.mcp',
    descriptionKey: 'settings.section.mcp.description',
    icon: <Plug size={16} />,
  },
  {
    to: 'consignes',
    group: 'workspace',
    labelKey: 'settings.section.instructions',
    descriptionKey: 'settings.section.instructions.description',
    icon: <FileText size={16} />,
  },
  {
    to: 'skills',
    group: 'workspace',
    labelKey: 'settings.section.skills',
    descriptionKey: 'settings.section.skills.description',
    icon: <BookOpen size={16} />,
  },
  {
    to: 'api',
    group: 'workspace',
    labelKey: 'settings.section.api',
    descriptionKey: 'settings.section.api.description',
    icon: <Terminal size={16} />,
  },
  {
    to: 'git',
    group: 'workspace',
    labelKey: 'settings.section.git',
    descriptionKey: 'settings.section.git.description',
    icon: <GitBranch size={16} />,
  },
  {
    to: 'outils-agents',
    group: 'agents',
    labelKey: 'settings.section.agentTools',
    descriptionKey: 'settings.section.agentTools.description',
    icon: <Wrench size={16} />,
    adminOnly: true,
  },
  {
    to: 'secrets',
    group: 'administration',
    labelKey: 'settings.section.secrets',
    descriptionKey: 'settings.section.secrets.description',
    icon: <KeyRound size={16} />,
    adminOnly: true,
  },
  {
    to: 'archivage',
    group: 'administration',
    labelKey: 'settings.section.archiving',
    descriptionKey: 'settings.section.archiving.description',
    icon: <Archive size={16} />,
    adminOnly: true,
  },
  {
    to: 'stockage',
    group: 'administration',
    labelKey: 'settings.section.storage',
    descriptionKey: 'settings.section.storage.description',
    icon: <Database size={16} />,
    adminOnly: true,
  },
  {
    to: 'acces-distant',
    group: 'administration',
    labelKey: 'settings.section.remoteAccess',
    descriptionKey: 'settings.section.remoteAccess.description',
    icon: <Radio size={16} />,
    adminOnly: true,
    requires: 'remoteAccess',
  },
  {
    to: 'apercus',
    group: 'administration',
    labelKey: 'settings.section.previews',
    descriptionKey: 'settings.section.previews.description',
    icon: <MonitorPlay size={16} />,
    adminOnly: true,
    requires: 'previewProxy',
  },
  {
    to: 'sessions',
    group: 'administration',
    labelKey: 'settings.section.sessions',
    descriptionKey: 'settings.section.sessions.description',
    icon: <Cpu size={16} />,
    adminOnly: true,
  },
  {
    to: 'fichiers',
    group: 'administration',
    labelKey: 'settings.section.files',
    descriptionKey: 'settings.section.files.description',
    icon: <FolderTree size={16} />,
    adminOnly: true,
  },
  {
    to: 'comptes',
    group: 'administration',
    labelKey: 'settings.section.accounts',
    descriptionKey: 'settings.section.accounts.description',
    icon: <Users size={16} />,
    adminOnly: true,
    requires: 'passwordAuth',
  },
  {
    to: 'a-propos',
    group: 'about',
    labelKey: 'settings.section.about',
    descriptionKey: 'settings.section.about.description',
    icon: <Info size={16} />,
  },
  {
    to: 'notes-de-version',
    group: 'about',
    labelKey: 'settings.section.releaseNotes',
    descriptionKey: 'settings.section.releaseNotes.description',
    icon: <ScrollText size={16} />,
  },
]

const GROUPS = ['personal', 'agents', 'workspace', 'administration', 'about'] as const
const GROUP_ICONS: Record<Section['group'], ReactNode> = {
  personal: <UserRound size={13} />,
  agents: <Bot size={13} />,
  workspace: <Globe size={13} />,
  administration: <Shield size={13} />,
  about: null,
}

/** A section whose code is on its way: its title is known already, the rest shows only if it takes time. */
export function SettingsSectionLoading() {
  const t = useTranslate()
  const { pathname } = useLocation()
  const phone = usePhoneLayout()
  const page = pathname.slice(pathname.lastIndexOf('/') + 1)
  // The agents an administrator added are in no table: the list of the server's is what names them.
  const { data: availability } = useAgentAvailability()
  const section = [...SECTIONS, ...addedAgentPages(availability?.agents).map(addedAgentSection)].find((entry) => entry.to === page)
  return (
    <div className="flex flex-col gap-4" data-page-loading>
      <SettingsHeader title={section ? sectionLabel(section, t) : t('settings.title')} />
      {phone ? (
        <LoadingStatus label={t('project.loading')} className="sg-late">
          <Skeleton className="h-32 w-full rounded-xl" />
          <Skeleton className="mt-4 h-20 w-full rounded-xl" />
        </LoadingStatus>
      ) : <ListBones />}
    </div>
  )
}

export function SettingsLayout() {
  const t = useTranslate()
  const { data: user } = useCurrentUser()
  const { data: versionInfo } = useVersionInfo()
  // Same rule as the rail's notice (`useCliUpdateNotice`), per CLI: the dot sits on the CLI to update.
  const { data: availability } = useAgentAvailability()
  const cliToUpdate = (agent: AgentKind | undefined) => {
    const entry = user?.isAdmin === true ? availabilityOf(availability?.agents, agent) : undefined
    return entry !== undefined && cliNeedsUpdate(entry)
  }
  const { pathname } = useLocation()
  const [params] = useSearchParams()
  const { data: instance } = useInstance()
  const sections = visibleSections(Boolean(user?.isAdmin), instance?.capabilities, addedAgentPages(availability?.agents))
  const [query, setQuery] = useState('')
  const terms = foldForMatch(query).trim().split(/\s+/).filter(Boolean)
  const filtered = sections.filter((entry) => {
    const text = foldForMatch([sectionLabel(entry, t), t(entry.descriptionKey), entry.keywords?.(t), entry.group === 'about' ? '' : t(`settings.group.${entry.group}`)].join(' '))
    return terms.every((term) => text.includes(term))
  })
  const onIndex = pathname === '/settings' || pathname === '/settings/'
  // Keep list/detail until the app sidebar leaves enough room for a second navigation column.
  // Must match Tailwind `lg:`, which controls both layouts.
  const wide = useMediaQuery('(min-width: 64rem)')
  const phone = usePhoneLayout()
  const updates = (section: Section) => (section.to === 'a-propos' && versionInfo?.updateAvailable === true) || cliToUpdate(section.agent)
  const { place, keep } = useKeptContent()
  const [bar, setBar] = useState<HTMLElement | null>(null)
  const [tabs, setTabs] = useState<HTMLElement | null>(null)
  const header = useMemo(() => ({ bar, tabs: setTabs }), [bar])
  const row = useMemo(() => ({ node: tabs }), [tabs])
  const page = usePageFrame()
  // Also one the list leaves out on this instance: its address still opens it.
  const shown = [...sections, ...SECTIONS].find((entry) => entry.to === pathname.split('/')[2])
  // The list is not beside the section on a tablet held upright: its name is then the way back to it.
  const placed = useMemo(() => ({
    mark: shown?.icon,
    context: wide ? <BarPiece>{t('settings.title')}</BarPiece> : <BarPiece to="/settings" icon={<ChevronLeft size={14} />}>{t('settings.title')}</BarPiece>,
  }), [shown?.icon, wide, t])
  // The section is the same one in both layouts: what it holds survives going from one to the other.
  const framed = (frame: ReactNode) => (
    <>
      {frame}
      {onIndex ? null : (
        <SettingsBarContext value={header}>
          <PageTabsContext value={row}>
            <SettingsPlaceContext value={placed}>
              <PageContext value={phone ? null : page.place}>{keep(<Outlet />, pathname)}</PageContext>
            </SettingsPlaceContext>
          </PageTabsContext>
        </SettingsBarContext>
      )}
    </>
  )
  if (phone) return framed(onIndex
    ? <PhoneSettings query={query} onQuery={setQuery} updates={updates}
        groups={GROUPS.map((group) => ({ title: group === 'about' ? undefined : t(`settings.group.${group}`), sections: filtered.filter((section) => section.group === group) })).filter((group) => group.sections.length > 0)} />
    : <PhoneSection key={pathname} bar={setBar}>{place}</PhoneSection>)

  // The page's own title once the list is all there is to it.
  const Title = onIndex ? 'h1' : 'h2'
  return framed(
    <div className="flex h-full min-h-0 w-full flex-col lg:flex-row">
      {/*
       * Scroll the menu independently so short pages stay short and long pages retain navigation.
       * On phones, show either the menu or its detail, as both cannot fit side by side.
       */}
      {/* On large screens the list reads as the app's navigation column: same width, surface and edge. */}
      <nav aria-label={t('settings.title')} className={cx('settings-nav flex min-h-0 flex-1 flex-col lg:flex-none', !onIndex && 'hidden lg:flex')}>
        <div data-scroll-top className="shrink-0 px-4 pt-4 lg:px-0 lg:pt-0">
          <Title className="mb-3 px-1 text-lg font-semibold tracking-tight lg:-mx-2 lg:flex lg:min-h-(--sg-bar) lg:items-center lg:border-b lg:border-line lg:px-5 lg:text-sm lg:tracking-normal">{t('settings.title')}</Title>
        </div>
        <div className="mb-3 flex shrink-0 items-end gap-1 px-4 lg:px-0">
          <div className="min-w-0 flex-1">
            <Field type="search" label={t('settings.search')} icon={<Search size={14} />} value={query}
              onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === 'Escape') setQuery('') }} />
          </div>
          {query ? <IconButton label={t('settings.search.clear')} onClick={() => setQuery('')}><X size={15} /></IconButton> : null}
        </div>
        <ScrollArea memory="settings" contentClassName="px-4 pb-4 lg:p-0" data-settings-list>
        {filtered.length === 0 ? <p role="status" className="px-2 py-3 text-sm text-ink-faint">{t('settings.search.empty')}</p> : null}
        {GROUPS.map((group) => {
          const entries = filtered.filter((section) => section.group === group)
          if (entries.length === 0) return null
          return (
            <div key={group} className="mb-5">
              {group !== 'about' ? (
                <h2 id={`settings-group-${group}`}
                  className="flex items-center gap-1.5 px-2.5 pb-1.5 pt-1 text-[0.6875rem] font-semibold uppercase tracking-wider text-ink-soft">
                  {GROUP_ICONS[group]}
                  <span>{t(`settings.group.${group}`)}</span>
                </h2>
              ) : null}
              {/* Entries sit one icon width under their heading: the indent is what reads as hierarchy. */}
              <ul aria-labelledby={group !== 'about' ? `settings-group-${group}` : undefined}
                className={cx('flex flex-col gap-0.5', group !== 'about' && 'pl-5')}>
                {entries.map((section) => (
                  <li key={section.to}>
                    <NavLink
                      to={section.to}
                      className={({ isActive }) =>
                        cx(
                          'flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm transition-colors',
                          isActive
                            ? 'bg-accent-wash font-medium text-ink'
                            : 'text-ink-soft hover:bg-surface-high hover:text-ink',
                        )
                      }
                    >
                      <span aria-hidden className="relative shrink-0 text-ink-faint">
                        {section.icon}
                        {(section.to === 'a-propos' && versionInfo?.updateAvailable) || cliToUpdate(section.agent) ? <UpdateDot /> : null}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate">{sectionLabel(section, t)}</span>
                        {/*
                         * Descriptions help only on touch screens, where the list fills the
                         * page and nothing else explains category contents.
                         */}
                        <span className="block text-xs text-ink-faint lg:hidden">
                          {t(section.descriptionKey)}
                        </span>
                      </span>
                      <ChevronRight size={14} className="shrink-0 text-ink-faint lg:hidden" />
                    </NavLink>
                  </li>
                ))}
              </ul>
            </div>
          )
        })}

        {/*
         * Without a version indicator, “I cannot see the fix” is impossible to resolve: nothing
         * shows the actual running version.
         */}
        <p className="mt-4 px-2.5 text-[0.6875rem] text-ink-faint">
          {t('settings.buildInfo', { version: __APP_VERSION__ })}{' '}
          <time dateTime={__BUILD_TIME__}>{formatDateTime(__BUILD_TIME__)}</time>
        </p>
        </ScrollArea>
      </nav>

      {/*
       * On large screens, `/settings` without a section would show an empty column: select
       * the first. Redirect based on actual width, not CSS `hidden`: hidden elements stay
       * mounted and would redirect the phone list too.
       */}
      {onIndex ? wide ? <Navigate to={sections[0]?.to ?? 'a-propos'} replace /> : null : (
        <Page key={pathname} frame={page} className="flex-1">
          {/* The bar is the section's own to fill (`SettingsHeader`), above what scrolls. */}
          <div ref={setBar} className="contents" />
          <PageBody memory={`${pathname}?${params.get('section') ?? ''}`} data-settings-page>{place}</PageBody>
        </Page>
      )}
    </div>,
  )
}

/**
 * One section on a phone, from edge to edge under the bar its own header fills (`SettingsHeader`):
 * the frame holds that place, since a bar lies over the list instead of being part of it.
 */
function PhoneSection({ bar, children }: { bar: (node: HTMLElement | null) => void; children: ReactNode }) {
  const { pathname } = useLocation()
  const [params] = useSearchParams()
  return (
    <Screen data-settings-page>
      <div ref={bar} className="contents" />
      <ScrollArea memory={`${pathname}?${params.get('section') ?? ''}`} className="phone-section" contentClassName="px-4 pb-4">{children}</ScrollArea>
    </Screen>
  )
}

/**
 * The addresses CLI settings had before each CLI got its page: one accounts page per CLI, the
 * defaults with their CLI picker, the versions of every CLI. Notifications, the guide, older
 * builds' links and bookmarks still lead there. The query string carries over (`?reconnect=1`
 * starts the Claude sign-in).
 *
 * The versions page listed every CLI: an administrator lands on the first one to update, anyone
 * else on the first CLI, like the defaults page's picker did.
 */
export function LegacyCliSettingsRedirect({ agent, tab }: { agent?: AgentKind; tab: CliSettingsTab }) {
  const { search } = useLocation()
  const me = useCurrentUser()
  const pickOutdated = agent === undefined && tab === 'general' && me.data?.isAdmin === true
  const availability = useAgentAvailability(pickOutdated)
  const known = [useAnswered(queryKeys.auth.me()), useAnswered(queryKeys.agents.availability())]
  // Chosen once, so not from what the last visit left on the device (lib/local-store.ts).
  if (pickOutdated && [me, availability].some((query, index) => query.isFetching && !known[index])) return null
  const outdated = pickOutdated ? availability.data?.agents.find(cliNeedsUpdate)?.agent : undefined
  const target = agent ?? outdated ?? builtinAgentSchema.options[0]
  return <Navigate to={cliSettingsPath(target, tab, Object.fromEntries(new URLSearchParams(search)))} replace />
}
