import { builtinRow, type AgentAvailabilityDto, type AgentKind, type BuiltinAgent, type CliSettingsTab } from '@sillage/protocol'
import type { MessageKey } from './i18n'

/**
 * What sets one CLI's settings page apart: the tabs only an administrator gets after the three
 * every CLI has, what its accounts tab is called, the line under its entry in the settings list
 * and the words that find it there and in the palette (the plans and services its accounts come
 * from, which its old accounts entry named). A table rather than a test on the CLI's name, so the
 * next CLI has to fill in its row.
 */
interface CliPageLayout {
  adminTabs: readonly CliSettingsTab[]
  accountsLabel: MessageKey
  description: MessageKey
  keywords: MessageKey
}

const ACCOUNTS: Omit<CliPageLayout, 'keywords'> = {
  adminTabs: [],
  accountsLabel: 'cliSettings.tab.accounts',
  description: 'settings.section.cliPage',
}

/**
 * OpenCode signs in to model providers rather than to an account of its own. Only an
 * administrator manages them, with their declared endpoints and models in two more tabs; everybody
 * else gets the providers tab, which says so.
 */
const PROVIDERS: Omit<CliPageLayout, 'keywords'> = {
  adminTabs: ['endpoints', 'models'],
  accountsLabel: 'cliSettings.tab.providers',
  description: 'settings.section.cliPage.opencode',
}

export const CLI_PAGE_LAYOUT: Record<BuiltinAgent, CliPageLayout> = {
  claude: { ...ACCOUNTS, keywords: 'settings.section.cliPage.keywords.claude' },
  codex: { ...ACCOUNTS, keywords: 'settings.section.cliPage.keywords.codex' },
  opencode: { ...PROVIDERS, keywords: 'settings.section.cliPage.keywords.opencode' },
  grok: { ...ACCOUNTS, keywords: 'settings.section.cliPage.keywords.grok' },
  antigravity: { ...ACCOUNTS, keywords: 'settings.section.cliPage.keywords.antigravity' },
  copilot: { ...ACCOUNTS, keywords: 'settings.section.cliPage.keywords.copilot' },
}

/** The tabs an agent's settings page shows, in order; the first one is the page's own address. */
export function cliSettingsTabs(agent: AgentKind, isAdmin: boolean): [CliSettingsTab, ...CliSettingsTab[]] {
  const layout = builtinRow(CLI_PAGE_LAYOUT, agent)
  // An agent an administrator added: Sillage keeps no account of it, and its command is theirs to know.
  if (!layout) return isAdmin ? ['general', 'defaults'] : ['defaults']
  return ['general', 'defaults', 'accounts', ...(isAdmin ? layout.adminTabs : [])]
}

/** The agents an administrator added, each with its page in the settings, those turned off included. */
export function addedAgentPages(agents: readonly AgentAvailabilityDto[] | undefined): AgentKind[] {
  return (agents ?? []).flatMap(({ agent, custom }) => (custom ? [agent] : []))
}
