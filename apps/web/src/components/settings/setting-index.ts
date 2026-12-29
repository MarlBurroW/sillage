import type { MessageKey, useTranslate } from '../../lib/i18n'
import { FEATURE_GROUPS, FEATURE_IDS, featureExists, featureSpec, foldForMatch, type FeatureId } from '@sillage/protocol'
import { sectionLabel, sectionMatches, type Searcher, type Section } from './sections'

interface SettingEntry {
  /** The tab it is under, as its page's address says it. */
  tab?: string
  /** What its line is called on the page: the search leads to it by its name. */
  name: MessageKey
  /** What people call it, when the page does not. */
  words?: MessageKey
  adminOnly?: boolean
  /** The application's own window has it, a browser does not. */
  appOnly?: boolean
  /** The feature it switches: some are not in every edition. */
  feature?: FeatureId
}

export interface SettingFound { id: string; name: string; tab?: string }
/** `named`: the category itself is what was typed, by its name or by what people call it. */
export interface SectionFound { section: Section; settings: SettingFound[]; named: boolean }

const forAdmins = (entry: SettingEntry): SettingEntry => ({ ...entry, adminOnly: true })

const at = (tab: string | undefined, entries: readonly (MessageKey | [name: MessageKey, words: MessageKey])[]): SettingEntry[] =>
  entries.map((entry) => typeof entry === 'string' ? { tab, name: entry } : { tab, name: entry[0], words: entry[1] })

/** The machine's own sign-ins, which its administrators alone see. */
const HOST_LOGINS = new Set<MessageKey>(['hostLogin.title', 'claudeAccounts.host.title', 'opencodeProviders.connected.title'])

/** What every CLI asks of a new conversation, then what is its own. */
const cli = (defaults: readonly MessageKey[], accounts: readonly MessageKey[] = ['hostLogin.title', 'accounts.existing.title'], general: readonly MessageKey[] = []): SettingEntry[] => [
  ...at(undefined, [['cliSettings.version.title', 'settings.words.version'], 'cliVersion.place', ...general]),
  ...at('defaults', ['composer.setting.model', ...defaults, 'composer.setting.skillLibrary', 'cliDefaults.mcp.label']),
  ...at('accounts', accounts).map((entry) => HOST_LOGINS.has(entry.name) ? forAdmins(entry) : entry),
]

/**
 * The settings by category, under the name their page gives them. Neither the text of the pages nor
 * their code is loaded before one opens them: what the search knows of them is written here, and
 * `scripts/settings-search-flow.mjs` opens some of each kind to see that their line is there.
 */
export const SETTINGS: Partial<Record<string, SettingEntry[]>> = {
  compte: at(undefined, ['account.displayName.label', ['account.username.label', 'settings.words.username'], ['account.password.next.label', 'settings.words.password']]),
  general: at(undefined, [['settings.language.title', 'settings.words.language'], ['settings.timeZone.title', 'settings.words.timeZone'], ['settings.clock.title', 'settings.words.clock']]),
  apparence: [
    ...at(undefined, [['appearance.theme.group', 'settings.words.theme'], ['appearance.ambience.title', 'settings.words.colour'], ['appearance.hue.title', 'settings.words.colour'], ['appearance.tint.title', 'settings.words.colour'], ['appearance.lift.title', 'settings.words.lift'], ['sessionRows.title', 'settings.words.sessionRows']]),
    ...at('reading', [['appearance.conversationWidth.short', 'settings.words.width'], ['appearance.readingSize.title', 'settings.words.readingSize'], 'appearance.readingLeading.title', 'appearance.readingSoftness.title', 'appearance.messageContrast.title']),
    ...at('fonts', [['fonts.sans.title', 'settings.words.font'], ['fonts.mono.title', 'settings.words.font']]),
    ...at('motion', [['settings.typingIndicator.title', 'settings.words.motion']]),
    ...at('code', [['settings.syntax.title', 'settings.words.syntax']]),
    ...at('tools', ['toolStyle.title', ['thinkingDisplay.title', 'settings.words.thinking']]),
  ],
  fonctionnalites: FEATURE_IDS.map((id) => ({ tab: featureSpec(id).group === FEATURE_GROUPS[0] ? undefined : featureSpec(id).group, name: `features.${id}` as const, feature: id })),
  notifications: [
    ...at(undefined, [['push.prefs.sounds', 'settings.words.sound']]),
    ...at('devices', [['features.phoneNotifications', 'settings.words.devices'], ['push.thisDevice', 'settings.words.devices'], 'push.test.title']),
  ],
  voix: [
    ...at(undefined, ['voice.option.language', ['voice.job.listening', 'settings.words.dictation'], 'voice.browser.row', 'voice.option.cleanup']),
    ...at('mode', ['voice.option.pause', 'voice.option.interrupt', 'voice.option.cues']),
    ...at('providers', [['voice.job.speaking', 'settings.words.speech'], ['voice.keys.title', 'settings.words.key'], 'voice.servers.title']).map(forAdmins),
  ],
  sons: at(undefined, ['sounds.enabled', 'sounds.volume', 'sounds.event.done', 'sounds.event.attention', 'sounds.event.problem']),
  veille: at('sources', ['news.sources']),
  radio: at(undefined, ['radio.settings.rail', 'radio.settings.url']),
  navigateur: at(undefined, ['userBrowser.settings.allow']),
  'navigateurs-sillage': at(undefined, ['browserProfiles.searchEngine']),
  claude: cli(
    ['composer.setting.effort', 'composer.setting.speed', 'composer.setting.ultracode', 'composer.setting.suggestions', 'composer.setting.bashSandbox', 'composer.setting.permission', 'composer.setting.budget', 'composer.setting.outputStyle', 'composer.setting.advisor', 'composer.setting.webSearchModel'],
    ['claudeAccounts.host.title', 'claudeAccounts.existing.title'],
    ['cliSettings.attribution.title', 'cliSettings.neverAsk.title'],
  ),
  codex: cli(['composer.setting.mode', 'composer.setting.effort', 'composer.setting.approval', 'composer.setting.reviewer', 'composer.setting.sandbox', 'composer.setting.network']),
  opencode: [
    ...cli(['composer.setting.primaryAgent', 'composer.setting.variant', 'composer.setting.opencodeEdit', 'composer.setting.opencodeBash', 'composer.setting.opencodeWebfetch'], ['opencodeProviders.connected.title']),
    ...at('endpoints', ['opencodeProviders.custom.title']).map(forAdmins),
    ...at('models', ['opencodeProviders.models.title']).map(forAdmins),
  ],
  grok: cli(['composer.setting.effort', 'composer.setting.permission', 'composer.setting.webSearch']),
  antigravity: cli(['composer.setting.permission'], ['accounts.existing.title']),
  copilot: cli(['composer.setting.autoTier', 'composer.setting.mode', 'composer.setting.permission']),
  limites: at(undefined, [['usageLimits.resume.short', 'settings.words.quota'], 'usageLimits.resume.giveUp', 'usageLimits.resume.message']),
  'outils-agents': at(undefined, ['agentTools.family.history', 'agentTools.family.board', 'agentTools.family.coordination', 'agentTools.family.automations', 'agentTools.family.worktrees', 'agentTools.family.actions', 'agentTools.family.instructions', 'agentTools.family.project', 'agentTools.family.browser', 'agentTools.family.userBrowser']),
  consignes: [...at(undefined, ['instructions.card.global']), ...at('personal', ['instructions.card.personal']), ...at('projects', ['instructions.card.projects'])],
  api: [...at(undefined, [['apiTokens.existing.title', 'settings.words.token']]), ...at('client', ['apiKeys.mcp', 'apiTokens.surface.api.title', 'apiTokens.catalog'])],
  git: at(undefined, [['gitCredentials.existing.title', 'settings.words.token']]),
  archivage: at(undefined, ['archiving.on', 'archiving.after', 'archiving.schedule.label', 'archiving.run.title']),
  stockage: at(undefined, ['storage.images', ['storage.lighten', 'settings.words.purge'], ['storage.delete', 'settings.words.purge'], 'storage.compact', 'storage.alerts.database', 'storage.alerts.disk', 'storage.heaviest']),
  'acces-distant': at(undefined, ['remoteAccess.toggle.title', 'remoteAccess.address.title']),
  apercus: at(undefined, [['previewSettings.domain.label', 'settings.words.domain'], 'previewSettings.proxy.title']),
  sessions: at(undefined, ['sessions.limits.live', ['sessions.limits.each', 'settings.words.memory'], ['sessions.limits.all', 'settings.words.memory']]),
  fichiers: at(undefined, ['files.outside.title']),
  'a-propos': [...at(undefined, ['about.build', 'about.tour.title', 'about.website', 'about.github', 'about.contributors.title']), { name: 'about.diagnostics.title', appOnly: true }],
  'notes-de-version': at(undefined, ['whatsNew.settings.show', 'releaseNotes.versions']),
}

/** What people call a category, when neither its name nor its description says it. */
const CATEGORY_WORDS: Partial<Record<string, MessageKey>> = {
  notifications: 'settings.words.devices',
  veille: 'settings.words.news',
  radio: 'settings.words.radio',
  navigateur: 'settings.words.userBrowser',
  'navigateurs-sillage': 'settings.words.profiles',
  limites: 'settings.words.quota',
  consignes: 'settings.words.instructions',
  api: 'settings.words.token',
  git: 'settings.words.git',
  secrets: 'settings.words.secrets',
  stockage: 'settings.words.purge',
  'acces-distant': 'settings.words.remote',
  apercus: 'settings.words.domain',
  sessions: 'settings.words.memory',
  comptes: 'settings.words.users',
  'a-propos': 'settings.words.version',
  'notes-de-version': 'settings.words.changelog',
}

/** Whether each word starts one of the text's: « son » finds « Son », not « Personnel ». */
const wordsOf = (text: string) => foldForMatch(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean)
const starts = (text: string, words: readonly string[]) => {
  const all = wordsOf(text)
  return words.every((word) => wordsOf(word).every((part) => all.some((one) => one.startsWith(part))))
}

/** Six of a category at most: past that, the category itself is what one looks for. */
const PER_SECTION = 6

/**
 * What a search of the settings finds, categories first by what matched: their own name, that of
 * one of their settings, what people call the one or the other, then only their description.
 */
export function settingsFound(sections: readonly Section[], words: readonly string[], t: ReturnType<typeof useTranslate>, { admin, capabilities }: Searcher): SectionFound[] {
  const found = sections.flatMap((section) => {
    const label = sectionLabel(section, t)
    const also = CATEGORY_WORDS[section.to]
    const settings = (SETTINGS[section.to] ?? [])
      .filter((entry) => (admin || !entry.adminOnly) && (!entry.appOnly || Boolean(globalThis.window?.sillageDesktop?.diagnostics)) && (!entry.feature || featureExists(entry.feature, capabilities)))
      .map((entry) => ({ id: entry.name, name: t(entry.name), tab: entry.tab, words: entry.words ? t(entry.words) : '' }))
      .filter((entry) => entry.name !== label && starts(`${entry.name} ${entry.words}`, words))
      .sort((a, b) => Number(starts(b.name, words)) - Number(starts(a.name, words)))
      .slice(0, PER_SECTION)
      .map(({ id, name, tab }) => ({ id, name, tab }))
    const named = starts(label, words)
    const called = named || (also !== undefined && starts(`${label} ${t(also)}`, words))
    const owns = settings.some(({ name }) => starts(name, words))
    const rank = named ? 4 : owns ? 3 : called ? 2 : settings.length > 0 ? 1 : sectionMatches(section, words, t) ? 0 : null
    return rank === null ? [] : [{ rank, section, settings, named: called }]
  })
  return found.sort((a, b) => b.rank - a.rank).map(({ section, settings, named }) => ({ section, settings, named }))
}

