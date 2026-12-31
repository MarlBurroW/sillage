import { BookOpen, Brain, IdCard, Sparkles } from 'lucide-react'
import {
  CLI_DEFAULT,
  effortOf,
  withEffort,
  type AcpOption,
  type AgentConfig,
  type AgentModelDto,
  type AgentModelsDto,
  type ClaudeSandboxSupportDto,
} from '@sillage/protocol'
import { catalogModel, effortLabel, effortsFor } from '../../../lib/agents'
import { withAccount, type AccountConfig } from '../../../lib/agent-accounts'
import type { MessageKey, MessageParams } from '../../../lib/i18n'
import { modelIdName, type ModelStandIn } from '../../../lib/model-fallback'
import { formatContextWindow, formatCount } from '../../../lib/format'
import { setting, type SettingChoice, type SettingGroup, type SettingOption, type SettingStandIn, type SummarySegment } from '../ComposerSettings'

/**
 * What every CLI's settings are built from, and the builders for the settings they share.
 *
 * Each CLI has one function, `(ctx) => SettingsModel`, in its own file, gathered in an exhaustive
 * table by `useAgentSettings`: a CLI without a row fails compilation instead of showing no
 * settings. What the CLIs have in common (model, effort, account, skill library) is built here
 * once, and each row says only how it departs from it: Claude's enum effort, OpenCode's variants,
 * Codex's live skill library.
 */

/** Translation passed to option factories outside the component. */
export type Translate = (key: MessageKey, params?: MessageParams) => string

/**
 * Display value for `CLI_DEFAULT` in selections. Letting the CLI apply its own setting is real
 * protocol state, deserving a named selectable entry, and Radix rejects empty option values.
 */
export const CLI_DEFAULT_CHOICE = 'cli-default'

/** Everything a CLI's row reads, gathered by the hook. `C` is that CLI's configuration. */
export interface SettingsContext<C extends AgentConfig> {
  config: C
  /**
   * Configuration actually running in the CLI, null before startup, outside an active
   * conversation, or when it belongs to another CLI (a CLI switch may still describe the previous
   * session). Differences from `config` are settings awaiting a restart.
   */
  applied: C | null
  change: (config: C) => void
  t: Translate
  /** The CLI's model list, undefined until it answers. */
  catalog: AgentModelsDto | undefined
  /** What the session of an added agent offers, which replaces the catalog's options; undefined until it says so. */
  agentOptions: AcpOption[] | undefined
  /**
   * Actually effective model. `CLI_DEFAULT` matches no catalog entry: displaying it directly left
   * an empty selector and no effort choices. Display the model the CLI reports it would choose,
   * while retaining the sentinel in configuration for server-side resolution at conversation
   * creation.
   */
  resolvedModel: string
  modelOptions: SettingChoice<string>[]
  /** The model answering in place of the configured one, null outside a session and when none does. */
  modelStandIn: ModelStandIn | null
  /** Levels the effective model accepts, plus a saved one it no longer lists. Empty without levels. */
  effortOptions: SettingChoice<string>[]
  /** Empty when there is no account to choose: CLI login is then implicit. */
  accountOptions: SettingChoice<string>[]
  /** The instance delivers Sillage's skill library. */
  libraryAvailable: boolean
  /** Rereads the model list past the server cache. */
  catalogRefresh: { run: () => void; busy: boolean }
  /** Rereading the list of an added agent starts it, which is for an administrator to do. */
  isAdmin: boolean
  /** Whether the host can run a Bash sandbox, for configurations that have one (Claude's). */
  bashSandbox: { support: ClaudeSandboxSupportDto | undefined; checking: boolean; refresh: { run: () => void; busy: boolean } }
  /** The account's « Never ask » (`ClaudeOptions.neverAskInBypass`), which Claude's full access brings along. */
  neverAsk: { checked: boolean; disabled: boolean; error: string | null; change: (checked: boolean) => void }
}

/** One CLI's settings: data, which each screen lays out its own way. */
export interface SettingsModel {
  /** Categories in expected adjustment order. Keys are stored in `composerLayout`: keep them stable. */
  groups: SettingGroup[]
  /** Full-access advertised values and permission states that must remain visible. */
  summary: SummarySegment[]
  /** Strict MCP isolation, for CLIs that can refuse servers they were not given (Claude). */
  strictMcp?: { value: boolean; onChange: (strict: boolean) => void }
  /** The agent takes MCP servers without saying which it starts: the control says what is known of each. */
  mcpUnconfirmed?: boolean
}

/** A model's context window as the picker shows it; nothing when no source knows it. */
export function contextMeta(tokens: number | null | undefined, t: Translate): SettingOption['meta'] {
  return tokens ? { text: formatContextWindow(tokens), label: t('composer.model.context', { count: formatCount(tokens) }) } : undefined
}

/**
 * Name the model behind the default catalog entry. Claude Code's Default (recommended) is long and
 * does not identify the responding model. Another entry sharing resolvedModel has a readable name;
 * use it. Return null without a match rather than inventing a name.
 */
function defaultModelLabel(models: AgentModelDto[], row: AgentModelDto, t: Translate): string | null {
  if (!row.hint) return null
  const alias = models.find((model) => !model.isDefault && model.hint === row.hint)
  return alias ? t('composer.model.defaultNamed', { model: alias.displayName }) : null
}

/** See `SettingsContext.resolvedModel`. */
export function resolveModel(config: AgentConfig, catalog: AgentModelsDto | undefined): string {
  return config.model || catalog?.models.find((model) => model.isDefault)?.value || CLI_DEFAULT
}

export function modelChoices(catalog: AgentModelsDto | undefined, saved: string, t: Translate): SettingChoice<string>[] {
  const models = catalog?.models ?? []
  // Catalogs mixing sources (opencode's providers) are filed by section: the description would
  // only repeat the heading.
  const grouped = models.some((model) => model.group)
  const known: SettingChoice<string>[] = models.map((model) => {
    const named = model.isDefault ? defaultModelLabel(models, model, t) : null
    return {
      value: model.value,
      label: named ?? model.displayName,
      // The hint identifies the actual version behind an alias; Opus alone does not say which
      // generation responds. Add a default reminder only if the label does not already convey it.
      hint: [
        grouped ? null : model.description,
        model.hint,
        !named && model.isDefault ? t('composer.model.default') : null,
      ]
        .filter(Boolean)
        .join(' · '),
      group: model.group,
      meta: contextMeta(model.contextWindow, t),
    }
  })
  // Long sectioned catalogs open on the account's latest choices, repeated above their section.
  if (grouped) {
    const recent = (catalog?.recent ?? []).flatMap((value) => {
      const option = known.find((entry) => entry.value === value)
      return option ? [{ ...option, group: t('composer.model.recent'), shortcut: true }] : []
    })
    known.unshift(...recent)
  }

  // Keep saved models readable and selectable when the catalog cannot load, or the empty select
  // would erase conversation settings. Only preserve actual values, not the sentinel. Old names
  // for still-listed models retain the readable catalog name.
  if (saved && !known.some((option) => option.value === saved)) {
    const label = catalogModel(models, saved)?.displayName ?? modelIdName(saved)
    known.unshift({
      value: saved,
      label,
      hint: [label === saved ? null : saved, t('composer.select.saved')].filter(Boolean).join(' · '),
    })
  }
  return known
}

export function effortChoices(catalog: AgentModelsDto | undefined, config: AgentConfig, resolvedModel: string, t: Translate): SettingChoice<string>[] {
  const known = effortsFor(catalog?.models, resolvedModel).map((effort) => ({
    value: effort.value,
    label: effortLabel(t, effort),
    hint: effort.hint ?? undefined,
  }))

  // Likewise keep saved effort levels readable and selectable if no longer declared, but only
  // when the model supports effort; otherwise omit the selector.
  const current = effortOf(config)
  if (known.length > 0 && current && !known.some((option) => option.value === current)) {
    known.unshift({ value: current, label: effortLabel(t, { value: current, label: current, hint: null }), hint: t('composer.select.saved') })
  }
  return known
}

/**
 * Label for the value still applied by the session when different from the selection. Null when
 * equal, except between selecting a setting that cannot change live and restarting. A label rather
 * than a flag: pending does not explain which safeguards currently govern the turn.
 */
export function appliedLabel(applied: string | undefined, chosen: string, options: SettingOption[]): string | null {
  if (applied === undefined || applied === chosen) return null
  return options.find((option) => option.value === applied)?.label ?? applied
}

/** Setting-row annotation, absent when nothing is pending. */
function notice(applied: string | null, t: Translate): string | undefined {
  return applied === null ? undefined : t('composer.setting.pending', { value: applied })
}

/** A launch-only setting's pending annotation, from the value each configuration holds. */
export function pendingNotice<C extends AgentConfig, T extends string>(
  ctx: SettingsContext<C>,
  read: (config: C) => T,
  options: SettingChoice<T>[],
): string | undefined {
  return notice(appliedLabel(ctx.applied ? read(ctx.applied) : undefined, read(ctx.config), options), ctx.t)
}

/** Current value label. Raw-value fallback covers `CLI_DEFAULT`, absent from named model options. */
function labelOf<T extends string>(t: Translate, options: SettingChoice<T>[], value: T): string {
  return options.find((option) => option.value === value)?.label || value || t('composer.select.default')
}

/**
 * Summary slot. Tone comes from the selected option rather than a parallel list of dangerous
 * values. Removed safeguards remain visible at every width.
 */
export function segment<T extends string>(t: Translate, key: string, options: SettingChoice<T>[], value: T): SummarySegment {
  const tone = options.find((option) => option.value === value)?.tone
  return { key, label: labelOf(t, options, value), tone }
}

/**
 * How a CLI's effort reads and writes. The field itself comes from `EFFORT_FIELD`, through
 * `effortOf` and `withEffort`; this says what the panel makes of it.
 */
export interface EffortStyle {
  /** Category title: OpenCode calls its levels variants. */
  label: MessageKey
  /**
   * What an empty effort (`CLI_DEFAULT`) shows:
   * - `catalog`: the level the model's catalog advertises as its default, which the CLI will use;
   *   the summary names the effort whenever the model has levels;
   * - `entry`: a named “model's own settings” entry ahead of the levels, for OpenCode, where no
   *   variant keeps the model's settings, a state no level represents; the summary names a
   *   variant only once one is chosen.
   */
  unset: 'catalog' | 'entry'
  /**
   * Levels the configuration can hold when narrower than any string (Claude's enum), with the one
   * to fall back on: an unknown level is never saved.
   */
  narrow?: { accepts: (effort: string) => boolean; fallback: string }
}

export const CATALOG_EFFORT: EffortStyle = { label: 'composer.setting.effort', unset: 'catalog' }

/**
 * Every model has its own effort levels. Retaining unsupported effort after model changes would
 * fail the CLI turn, so use the catalog's advertised fallback.
 */
function clampEffort<C extends AgentConfig>(ctx: SettingsContext<C>, model: string, current: string, style: EffortStyle): string {
  const offered = effortsFor(ctx.catalog?.models, model).some((effort) => effort.value === current)
  const effort = offered ? current : (ctx.catalog?.models.find((entry) => entry.value === model)?.defaultEffort ?? '')
  return !style.narrow || style.narrow.accepts(effort) ? effort : style.narrow.fallback
}

/** The categories Claude and Codex are known to give; another one shows in the provider's words. */
const FLAGGED: Partial<Record<string, MessageKey>> = { bio: 'composer.fallback.bio', cyber: 'composer.fallback.cyber' }

/** What the picker says of a model that stands in for the chosen one, and how to settle it. */
function standInOf<C extends AgentConfig>({ config, change, t, modelStandIn }: SettingsContext<C>): SettingStandIn | undefined {
  // Just kept: the session confirms in a moment, and the choice is already the model that answers.
  if (!modelStandIn || modelStandIn.fallback.to === config.model) return undefined
  const { fallback, leave, leaving, error } = modelStandIn
  const from = modelIdName(fallback.from)
  const to = modelIdName(fallback.to)
  const flagged = fallback.category ? FLAGGED[fallback.category] : undefined
  const category = flagged ? t(flagged) : fallback.category
  return {
    label: to,
    said: t(fallback.until === 'turn' ? 'composer.fallback.turn' : 'composer.fallback.session', { from, to, why: category ? ` (${category})` : '' }),
    // The rest of the configuration stays: the CLI already runs this model with it.
    actions: fallback.until === 'turn' ? [] : [
      { key: 'stay', label: t('composer.fallback.stay', { model: to }), run: () => change({ ...config, model: fallback.to }) },
      { key: 'leave', label: t('composer.fallback.leave', { model: from }), run: leave },
    ],
    busy: leaving,
    error,
  }
}

/**
 * The model picker. Changing the model clamps the effort to the levels the new model offers; `follow`
 * adjusts what else depends on the model (Claude's fast mode, Codex's speed tier).
 */
export function modelGroup<C extends AgentConfig>(
  ctx: SettingsContext<C>,
  { effort = CATALOG_EFFORT, follow }: { effort?: EffortStyle; follow?: (next: C, model: string) => C } = {},
): SettingGroup {
  const { config, t } = ctx
  return setting({
    key: 'model',
    label: t('composer.setting.model'),
    icon: <Sparkles size={15} className="roomy:size-4" />,
    options: ctx.modelOptions,
    value: ctx.resolvedModel,
    onChange: (model) => {
      const next = withEffort({ ...config, model }, clampEffort(ctx, model, effortOf(config), effort))
      ctx.change(follow ? follow(next, model) : next)
    },
    refresh: ctx.catalogRefresh,
    standIn: standInOf(ctx),
  })
}

export function modelSegment<C extends AgentConfig>(ctx: SettingsContext<C>): SummarySegment {
  return segment(ctx.t, 'model', ctx.modelOptions, ctx.resolvedModel)
}

function effortOptionsFor<C extends AgentConfig>(ctx: SettingsContext<C>, style: EffortStyle): SettingChoice<string>[] {
  if (style.unset === 'catalog' || ctx.effortOptions.length === 0) return ctx.effortOptions
  return [
    { value: CLI_DEFAULT_CHOICE, label: ctx.t('composer.variant.default'), hint: ctx.t('composer.variant.default.hint') },
    ...ctx.effortOptions,
  ]
}

function effortValue<C extends AgentConfig>(ctx: SettingsContext<C>, style: EffortStyle): string {
  const saved = effortOf(ctx.config)
  if (style.unset === 'entry') return saved || CLI_DEFAULT_CHOICE
  // An empty effort lets the CLI choose: show the level the selected model advertises.
  return saved || catalogModel(ctx.catalog?.models, ctx.resolvedModel)?.defaultEffort || CLI_DEFAULT
}

/** The effort category, omitted rather than disabled for models without levels. */
export function effortGroups<C extends AgentConfig>(ctx: SettingsContext<C>, style: EffortStyle = CATALOG_EFFORT): SettingGroup[] {
  const options = effortOptionsFor(ctx, style)
  if (options.length === 0) return []
  return [
    setting({
      key: 'effort',
      label: ctx.t(style.label),
      icon: <Brain size={15} className="roomy:size-4" />,
      options,
      value: effortValue(ctx, style),
      onChange: (choice) => {
        const effort = choice === CLI_DEFAULT_CHOICE && style.unset === 'entry' ? CLI_DEFAULT : choice
        // Options use generic strings; a narrower field's own values are authoritative.
        if (style.narrow && !style.narrow.accepts(effort)) return
        ctx.change(withEffort(ctx.config, effort))
      },
    }),
  ]
}

export function effortSegments<C extends AgentConfig>(ctx: SettingsContext<C>, style: EffortStyle = CATALOG_EFFORT): SummarySegment[] {
  const shown = style.unset === 'entry' ? effortOf(ctx.config) !== CLI_DEFAULT : ctx.effortOptions.length > 0
  return shown ? [segment(ctx.t, 'effort', effortOptionsFor(ctx, style), effortValue(ctx, style))] : []
}

const accountChoice = (account: string | null) => account ?? CLI_DEFAULT_CHOICE

/**
 * The account category, shown only when there is a choice. The account is the process's home or
 * token, received at launch: a change waits for the session to restart.
 */
export function accountGroups<C extends AccountConfig>(ctx: SettingsContext<C>): SettingGroup[] {
  if (ctx.accountOptions.length === 0) return []
  return [
    setting({
      key: 'account',
      label: ctx.t('composer.setting.account'),
      icon: <IdCard size={15} className="roomy:size-4" />,
      options: ctx.accountOptions,
      value: accountChoice(ctx.config.account),
      onChange: (choice) => ctx.change(withAccount(ctx.config, choice === CLI_DEFAULT_CHOICE ? null : choice)),
      notice: pendingNotice(ctx, (config) => accountChoice(config.account), ctx.accountOptions),
    }),
  ]
}

/** A subscription other than CLI login pays for the turn: show it in the summary. */
export function accountSegments<C extends AccountConfig>(ctx: SettingsContext<C>): SummarySegment[] {
  return ctx.config.account ? [segment(ctx.t, 'account', ctx.accountOptions, ctx.config.account)] : []
}

/**
 * Whether to deliver Sillage's skill library to the session. Two choices rather than a checkbox to
 * fit other panel settings.
 */
type LibraryChoice = 'on' | 'off'

const libraryChoice = (config: AgentConfig): LibraryChoice => (config.skillLibrary ? 'on' : 'off')

/**
 * The skill library category, omitted when the instance disables the library: ineffective
 * settings should not occupy the panel, like Sillage MCP. Most CLIs receive skills when the
 * process starts, so a change waits for a restart; `live` for those that take it on the next turn.
 */
export function skillLibraryGroups<C extends AgentConfig>(ctx: SettingsContext<C>, { live = false }: { live?: boolean } = {}): SettingGroup[] {
  if (!ctx.libraryAvailable) return []
  const options: SettingChoice<LibraryChoice>[] = [
    { value: 'on', label: ctx.t('composer.skillLibrary.on'), hint: ctx.t('composer.skillLibrary.on.hint') },
    { value: 'off', label: ctx.t('composer.skillLibrary.off'), hint: ctx.t('composer.skillLibrary.off.hint') },
  ]
  return [
    setting({
      key: 'skillLibrary',
      label: ctx.t('composer.setting.skillLibrary'),
      icon: <BookOpen size={15} className="roomy:size-4" />,
      options,
      active: 'on',
      value: libraryChoice(ctx.config),
      onChange: (choice) => ctx.change({ ...ctx.config, skillLibrary: choice === 'on' }),
      notice: live ? undefined : pendingNotice(ctx, libraryChoice, options),
    }),
  ]
}
