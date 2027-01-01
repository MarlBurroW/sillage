import { AppWindow, Archive, AudioLines, Bell, BookOpen, Boxes, Cpu, Database, FileText, FolderTree, GitBranch, Globe, Info, KeyRound, KeySquare, MonitorPlay, Network, Palette, Plug, Radio, Rss, ScrollText, Settings, Terminal, TimerReset, ToggleRight, UserRound, Users, Volume2, Wrench } from 'lucide-react'
import { useMemo, type ReactNode } from 'react'
import { builtinAgentSchema, VOICE_PROVIDER_IDS, VOICE_PROVIDERS, type AgentKind, type InstanceCapabilities } from '@sillage/protocol'
import { agentLabel, agentMeta } from '../../lib/agent-identities'
import { availabilityOf, cliNeedsUpdate, useAgentAvailability } from '../../lib/agents'
import { wasEmpty } from '../../lib/awaited-count'
import { CLI_PAGE_LAYOUT, addedAgentPages } from '../../lib/cli-settings'
import type { MessageKey, useTranslate } from '../../lib/i18n'
import { useInstance } from '../../lib/instance'
import { useCurrentUser } from '../../lib/session'
import { useVersionInfo } from '../../lib/system'
import { hasWords } from '../../lib/typed-words'
import { AgentIcon } from '../AgentIcon'

/**
 * The categories of the settings: what their list is made of, on larger screens (`SettingsColumn`)
 * as on a phone (`PhoneSettings`), and what the command palette and the features page know of them.
 */
export type Section = SectionName & {
  to: string
  group: 'personal' | 'agents' | 'workspace' | 'administration' | 'about'
  /** The CLI a per-CLI page belongs to: its entry carries that CLI's update dot. */
  agent?: AgentKind
  descriptionKey: MessageKey
  keywords?: (t: ReturnType<typeof useTranslate>) => string
  icon: ReactNode
  /** On larger screens, where that icon says something else: a branch there is a state of a session (`WorktreeStateIcon`). */
  deskIcon?: ReactNode
  adminOnly?: boolean
  /** Instance capability required for this category to make sense. */
  requires?: keyof InstanceCapabilities
  /** Its page has tabs, on an instance with that capability: their line is kept while its code comes. Those of a CLI follow from its state. */
  tabs?: true | keyof InstanceCapabilities
  /** At this address, it has a strip under its bar: kept as well. */
  strip?: (address: URLSearchParams) => boolean
  /** Its first card has a name over it. That of a CLI always does. */
  titled?: true
}

/** A category's name: a translated label, or a proper name that is not translated (a CLI's). */
type SectionName = { labelKey: MessageKey; label?: never } | { label: string; labelKey?: never }

export function sectionLabel(section: SectionName, t: ReturnType<typeof useTranslate>): string {
  return section.label ?? t(section.labelKey)
}

export const sectionIcon = (section: Pick<Section, 'icon' | 'deskIcon'>, phone: boolean): ReactNode => (!phone && section.deskIcon) || section.icon

/** Where an administrator adds agents. Those of the server are listed just before it, for everyone. */
const OTHER_AGENTS = 'other-agents'

export const addedAgentSection = (agent: AgentKind): Section => ({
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
export const SECTIONS: Section[] = [
  {
    to: 'compte',
    group: 'personal',
    labelKey: 'settings.section.account',
    descriptionKey: 'settings.section.account.description',
    icon: <UserRound size={16} />,
    requires: 'passwordAuth',
    titled: true,
  },
  {
    to: 'general',
    group: 'personal',
    labelKey: 'settings.section.general',
    descriptionKey: 'settings.section.general.description',
    icon: <Settings size={16} />,
  },
  {
    to: 'machines',
    group: 'personal',
    labelKey: 'features.machines',
    descriptionKey: 'features.machines.hint',
    icon: <Network size={16} />,
    tabs: true,
  },
  {
    to: 'apparence',
    group: 'personal',
    labelKey: 'settings.section.appearance',
    descriptionKey: 'settings.section.appearance.description',
    icon: <Palette size={16} />,
    tabs: true,
    titled: true,
  },
  {
    to: 'fonctionnalites',
    group: 'personal',
    labelKey: 'features.title',
    descriptionKey: 'features.description',
    keywords: (t) => t('settings.section.features.keywords'),
    icon: <ToggleRight size={16} />,
    tabs: true,
  },
  {
    to: 'notifications',
    group: 'personal',
    labelKey: 'settings.section.notifications',
    descriptionKey: 'settings.section.notifications.description',
    icon: <Bell size={16} />,
    tabs: 'webPush',
  },
  {
    to: 'voix',
    group: 'personal',
    labelKey: 'settings.section.voice',
    descriptionKey: 'settings.section.voice.description',
    keywords: (t) => [t('settings.section.voice.keywords'), ...VOICE_PROVIDER_IDS.map((id) => VOICE_PROVIDERS[id].name)].join(' '),
    icon: <AudioLines size={16} />,
    tabs: true,
  },
  {
    to: 'sons',
    group: 'personal',
    labelKey: 'sounds.title',
    descriptionKey: 'sounds.nav.description',
    icon: <Volume2 size={16} />,
    titled: true,
  },
  {
    to: 'veille',
    group: 'personal',
    labelKey: 'news.title',
    descriptionKey: 'news.description',
    icon: <Rss size={16} />,
    tabs: true,
    strip: () => true,
    titled: true,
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
    titled: true,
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
    tabs: true,
    adminOnly: true,
  },
  {
    to: 'limites',
    group: 'agents',
    labelKey: 'settings.section.usageLimits',
    descriptionKey: 'settings.section.usageLimits.description',
    icon: <TimerReset size={16} />,
    titled: true,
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
    tabs: true,
    titled: true,
  },
  {
    to: 'skills',
    group: 'workspace',
    labelKey: 'settings.section.skills',
    descriptionKey: 'settings.section.skills.description',
    icon: <BookOpen size={16} />,
    tabs: true,
    strip: (address) => {
      const tab = address.get('tab')
      return tab === 'discover' || (tab !== 'sources' && !wasEmpty(tab === 'updates' ? 'skills.linked' : 'skills'))
    },
  },
  {
    to: 'api',
    group: 'workspace',
    labelKey: 'settings.section.api',
    descriptionKey: 'settings.section.api.description',
    icon: <Terminal size={16} />,
    tabs: true,
    titled: true,
  },
  {
    to: 'git',
    group: 'workspace',
    labelKey: 'settings.section.git',
    descriptionKey: 'settings.section.git.description',
    icon: <GitBranch size={16} />,
    deskIcon: <KeySquare size={16} />,
  },
  {
    to: 'outils-agents',
    group: 'agents',
    labelKey: 'settings.section.agentTools',
    descriptionKey: 'settings.section.agentTools.description',
    icon: <Wrench size={16} />,
    adminOnly: true,
    titled: true,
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
    titled: true,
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
    titled: true,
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
    titled: true,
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

export const GROUPS = ['personal', 'agents', 'workspace', 'administration', 'about'] as const

/** Who looks at the settings, and where: a search finds nothing their pages would not show them. */
export interface Searcher { admin: boolean; capabilities: InstanceCapabilities | undefined }

/** The ones this account sees on this instance, and whether an update waits in one of them. */
export function useSettingsSections(): { sections: Section[]; searcher: Searcher; updates: (section: Section) => boolean } {
  const { data: user } = useCurrentUser()
  const { data: instance } = useInstance()
  const { data: versionInfo } = useVersionInfo()
  // Same rule as the rail's notice (`useCliUpdateNotice`), per CLI: the dot sits on the CLI to update.
  const { data: availability } = useAgentAvailability()
  const cliToUpdate = (agent: AgentKind | undefined) => {
    const entry = user?.isAdmin === true ? availabilityOf(availability?.agents, agent) : undefined
    return entry !== undefined && cliNeedsUpdate(entry)
  }
  const admin = Boolean(user?.isAdmin)
  const capabilities = instance?.capabilities
  const searcher = useMemo(() => ({ admin, capabilities }), [admin, capabilities])
  return {
    sections: visibleSections(admin, capabilities, addedAgentPages(availability?.agents)),
    searcher,
    updates: (section) => (section.to === 'a-propos' && versionInfo?.updateAvailable === true) || cliToUpdate(section.agent),
  }
}

/** Whether a category answers a search: its name, what it is for, the words people have for it, its group. */
export function sectionMatches(section: Section, words: readonly string[], t: ReturnType<typeof useTranslate>): boolean {
  return hasWords(words, sectionLabel(section, t), t(section.descriptionKey), section.keywords?.(t), section.group === 'about' ? null : t(`settings.group.${section.group}`))
}
