import { Box, Lightbulb, MessageSquareText, Search, ShieldCheck, UserRoundSearch, UsersRound, Wallet, Zap } from 'lucide-react'
import {
  CLI_DEFAULT,
  claudeEffortSchema,
  DEFAULT_CLAUDE_CONFIG,
  type AgentConfig,
  type ClaudeConfig,
  type ClaudeSandboxSupportDto,
} from '@sillage/protocol'
import { effortsFor, supportsFastMode } from '../../../lib/agents'
import { setting, type SettingChoice } from '../ComposerSettings'
import {
  CLI_DEFAULT_CHOICE,
  CATALOG_EFFORT,
  accountGroups,
  accountSegments,
  appliedLabel,
  effortGroups,
  effortSegments,
  modelGroup,
  modelSegment,
  pendingNotice,
  segment,
  skillLibraryGroups,
  type EffortStyle,
  type SettingsContext,
  type SettingsModel,
  type Translate,
} from './shared'

/**
 * Claude Code's effort is an enum, unlike the other CLIs' catalog strings: a level the catalog
 * lists but the protocol does not know is never saved, and a model without levels falls back to
 * the protocol default.
 */
const CLAUDE_EFFORT: EffortStyle = {
  ...CATALOG_EFFORT,
  narrow: { accepts: (effort) => claudeEffortSchema.safeParse(effort).success, fallback: DEFAULT_CLAUDE_CONFIG.effort },
}

/**
 * Claude conversation spending cap in steps rather than free input: categories are choice lists and
 * steps fit composer chips. `none` removes the cap; exceeding it ends the turn with
 * `error_max_budget_usd`.
 */
const BUDGET_STEPS_USD = [2, 5, 10, 25, 50] as const

function budgetOptions(t: Translate, current: number | null): SettingChoice<string>[] {
  const options: SettingChoice<string>[] = [
    { value: 'none', label: t('composer.budget.none'), hint: t('composer.budget.none.hint') },
    ...BUDGET_STEPS_USD.map((amount) => ({ value: String(amount), label: t('composer.budget.amount', { amount }) })),
  ]
  // Amounts saved through the API or earlier versions remain readable and selectable.
  if (current !== null && !options.some((option) => option.value === String(current))) {
    options.push({ value: String(current), label: t('composer.budget.amount', { amount: current }), hint: t('composer.select.saved') })
  }
  return options
}

function permissionOptions(t: Translate): SettingChoice<ClaudeConfig['permissionMode']>[] {
  return [
    { value: 'manual', label: t('composer.permission.manual'), hint: t('composer.permission.manual.hint') },
    { value: 'auto', label: t('composer.permission.auto'), hint: t('composer.permission.auto.hint') },
    {
      value: 'acceptEdits',
      label: t('composer.permission.acceptEdits'),
      hint: t('composer.permission.acceptEdits.hint'),
    },
    { value: 'plan', label: t('composer.permission.plan'), hint: t('composer.permission.plan.hint') },
    {
      value: 'dontAsk',
      label: t('composer.permission.dontAsk'),
      hint: t('composer.permission.dontAsk.hint'),
    },
    {
      value: 'bypassPermissions',
      label: t('composer.permission.bypass'),
      hint: t('composer.permission.bypass.hint'),
      tone: 'caution',
    },
  ]
}

/**
 * Claude Code fast mode as two choices rather than a checkbox because panels use lists and Standard
 * deserves naming alongside Fast, whose price differs.
 */
type SpeedChoice = 'standard' | 'fast'

function speedOptions(t: Translate): SettingChoice<SpeedChoice>[] {
  return [
    { value: 'standard', label: t('composer.speed.standard'), hint: t('composer.speed.standard.hint') },
    { value: 'fast', label: t('composer.speed.fast'), hint: t('composer.speed.fast.hint') },
  ]
}

/**
 * Ultracode uses two choices for the same reason as speed. Enabled carries caution tone: it starts
 * multi-agent workflows for each background task and remains visible while spending.
 */
type UltracodeChoice = 'off' | 'on'

function ultracodeOptions(t: Translate): SettingChoice<UltracodeChoice>[] {
  return [
    { value: 'off', label: t('composer.ultracode.off'), hint: t('composer.ultracode.off.hint') },
    { value: 'on', label: t('composer.ultracode.on'), hint: t('composer.ultracode.on.hint'), tone: 'caution' },
  ]
}

/**
 * Claude's next-message suggestions. Two choices like ultracode; enabled is not a caution tone,
 * but its hint names the extra request each turn costs.
 */
type SuggestionChoice = 'off' | 'on'

function suggestionOptions(t: Translate): SettingChoice<SuggestionChoice>[] {
  return [
    { value: 'off', label: t('composer.suggestions.off'), hint: t('composer.suggestions.off.hint') },
    { value: 'on', label: t('composer.suggestions.on'), hint: t('composer.suggestions.on.hint') },
  ]
}

const suggestionChoice = (config: ClaudeConfig): SuggestionChoice => (config.promptSuggestions ? 'on' : 'off')

/**
 * Claude's Bash sandbox. A menu rather than a switch: on a host that cannot run it, the enabled
 * choice stays visible, greyed out, with the CLI's reason as its hint.
 */
type BashSandboxChoice = 'off' | 'on'

function bashSandboxOptions(t: Translate, support: ClaudeSandboxSupportDto | undefined, loading: boolean): SettingChoice<BashSandboxChoice>[] {
  const onHint = support?.state === 'available'
    ? t('composer.bashSandbox.on.hint')
    : support?.state === 'unavailable'
      ? (support.reason ? t('composer.bashSandbox.unavailable.reason', { reason: support.reason }) : t('composer.bashSandbox.unavailable'))
      : loading
        ? t('composer.bashSandbox.checking')
        : support?.reason ? t('composer.bashSandbox.unknown.reason', { reason: support.reason }) : t('composer.bashSandbox.unknown')
  return [
    { value: 'off', label: t('composer.bashSandbox.off'), hint: t('composer.bashSandbox.off.hint') },
    { value: 'on', label: t('composer.bashSandbox.on'), hint: onHint, disabled: support?.state !== 'available' },
  ]
}

const bashSandboxChoice = (config: ClaudeConfig): BashSandboxChoice => (config.bashSandbox ? 'on' : 'off')

/**
 * CLI response styles after a default entry. Empty configuration means retain the usual style;
 * Radix rejects empty option values, requiring the same display sentinel as approval.
 */
function outputStyleOptions(ctx: SettingsContext<ClaudeConfig>): SettingChoice<string>[] {
  const styles = ctx.catalog?.outputStyles ?? []
  if (styles.length === 0) return []
  const { config, t } = ctx
  const known: SettingChoice<string>[] = [
    { value: CLI_DEFAULT_CHOICE, label: t('composer.outputStyle.default'), hint: t('composer.outputStyle.default.hint') },
    ...styles.map((style) => ({ value: style, label: style })),
  ]
  if (config.outputStyle && !styles.includes(config.outputStyle)) {
    known.push({ value: config.outputStyle, label: config.outputStyle, hint: t('composer.select.saved') })
  }
  return known
}

/** Advisor model choices: catalog entries except the nameless default entry, after a none entry. */
function advisorOptions(ctx: SettingsContext<ClaudeConfig>): SettingChoice<string>[] {
  const models = ctx.catalog?.models ?? []
  if (models.length === 0) return []
  const { config, t } = ctx
  const known: SettingChoice<string>[] = [
    { value: CLI_DEFAULT_CHOICE, label: t('composer.advisor.none'), hint: t('composer.advisor.none.hint') },
    ...models
      .filter((model) => !model.isDefault)
      .map((model) => ({
        value: model.value,
        label: model.displayName,
        hint: [model.hint, t('composer.advisor.model.hint')].filter(Boolean).join(' · '),
      })),
  ]
  if (config.advisorModel && !known.some((option) => option.value === config.advisorModel)) {
    known.push({ value: config.advisorModel, label: config.advisorModel, hint: t('composer.select.saved') })
  }
  return known
}

// The advisor's model list plus the session's own model. Offered where the advisor is, from the
// same catalog; the floor (CLI 2.1.349) rides in the hint, since the composer knows no CLI version.
function webSearchModelOptions(ctx: SettingsContext<ClaudeConfig>): SettingChoice<string>[] {
  const models = ctx.catalog?.models ?? []
  if (models.length === 0) return []
  const { config, t } = ctx
  const known: SettingChoice<string>[] = [
    { value: CLI_DEFAULT_CHOICE, label: t('composer.webSearchModel.default'), hint: t('composer.webSearchModel.default.hint') },
    { value: 'inherit', label: t('composer.webSearchModel.inherit'), hint: t('composer.webSearchModel.inherit.hint') },
    ...models
      .filter((model) => !model.isDefault)
      .map((model) => ({
        value: model.value,
        label: model.displayName,
        hint: [model.hint, t('composer.webSearchModel.model.hint')].filter(Boolean).join(' · '),
      })),
  ]
  if (config.webSearchModel && !known.some((option) => option.value === config.webSearchModel)) {
    known.push({ value: config.webSearchModel, label: config.webSearchModel, hint: t('composer.select.saved') })
  }
  return known
}

/** See `appliedLabel`: same comparison for the signals row. */
export function appliedPermissionLabel(config: AgentConfig, applied: AgentConfig | null, t: Translate): string | null {
  // The only Claude setting the signals row reports: Claude Code cannot change permission mode live.
  if (config.agent !== 'claude' || applied?.agent !== 'claude') return null
  return appliedLabel(applied.permissionMode, config.permissionMode, permissionOptions(t))
}

export function claudeSettings(ctx: SettingsContext<ClaudeConfig>): SettingsModel {
  const { config, t, catalog, resolvedModel, change } = ctx

  /**
   * Offer fast mode only for eligible accounts and supporting models. Omit rather than disable it,
   * like effort, and omit for CLIs without the concept whose catalog fastMode is null.
   */
  const speedOffered = catalog?.fastMode?.available === true && supportsFastMode(catalog.models, resolvedModel)

  /**
   * Ultracode no longer forces xhigh since Claude Code 2.1.284, but still rejects models lacking
   * that level (probed on 2.1.296), so offer it only there like fast mode.
   */
  const supportsUltracode = (model: string): boolean => effortsFor(catalog?.models, model).some((effort) => effort.value === 'xhigh')
  const ultracodeOffered = supportsUltracode(resolvedModel)

  const permissionList = permissionOptions(t)
  const speedList = speedOptions(t)
  const ultracodeList = ultracodeOptions(t)
  const suggestionList = suggestionOptions(t)
  const sandboxList = bashSandboxOptions(t, ctx.bashSandbox.support, ctx.bashSandbox.checking)
  const outputStyles = outputStyleOptions(ctx)
  const advisors = advisorOptions(ctx)
  const webSearchModels = webSearchModelOptions(ctx)
  const webSearchModelChoice = (claude: ClaudeConfig) => claude.webSearchModel || CLI_DEFAULT_CHOICE

  const groups = [
    modelGroup(ctx, {
      effort: CLAUDE_EFFORT,
      // Retaining fast mode on unsupported models would silently switch the CLI to Opus: reset it with the model.
      follow: (next, model) => ({
        ...next,
        fastMode: config.fastMode && supportsFastMode(catalog?.models, model),
        ultracode: config.ultracode && supportsUltracode(model),
      }),
    }),
    ...effortGroups(ctx, CLAUDE_EFFORT),
    ...(speedOffered
      ? [
          setting({
            key: 'speed',
            label: t('composer.setting.speed'),
            icon: <Zap size={15} className="roomy:size-4" />,
            options: speedList,
            active: 'fast',
            value: config.fastMode ? 'fast' : 'standard',
            onChange: (speed) => change({ ...config, fastMode: speed === 'fast' }),
          }),
        ]
      : []),
    ...(ultracodeOffered
      ? [
          setting({
            key: 'ultracode',
            label: t('composer.setting.ultracode'),
            icon: <UsersRound size={15} className="roomy:size-4" />,
            options: ultracodeList,
            active: 'on',
            value: config.ultracode ? 'on' : 'off',
            // Independent of effort since CLI 2.1.284: toggling leaves the current effort unchanged.
            onChange: (choice) => change({ ...config, ultracode: choice === 'on' }),
          }),
        ]
      : []),
    setting({
      key: 'promptSuggestions',
      label: t('composer.setting.suggestions'),
      icon: <Lightbulb size={15} className="roomy:size-4" />,
      options: suggestionList,
      active: 'on',
      value: suggestionChoice(config),
      onChange: (choice) => change({ ...config, promptSuggestions: choice === 'on' }),
      // A launch-only SDK option: the change waits for the next session start, like the library.
      notice: pendingNotice(ctx, suggestionChoice, suggestionList),
    }),
    setting({
      key: 'bashSandbox',
      label: t('composer.setting.bashSandbox'),
      icon: <Box size={15} className="roomy:size-4" />,
      options: sandboxList,
      value: bashSandboxChoice(config),
      onChange: (choice) => change({ ...config, bashSandbox: choice === 'on' }),
      notice: pendingNotice(ctx, bashSandboxChoice, sandboxList),
      // Installing the missing packages does not tell Sillage: check again on request.
      refresh: ctx.bashSandbox.refresh,
    }),
    // Tokens arrive through process environment: account changes await session restart like permission mode.
    ...accountGroups(ctx),
    setting({
      key: 'permission',
      label: t('composer.setting.permission'),
      icon: <ShieldCheck size={15} className="roomy:size-4" />,
      options: permissionList,
      value: config.permissionMode,
      onChange: (permissionMode) => change({ ...config, permissionMode }),
      // The only panel setting Claude Code cannot change live: entering or leaving allow-all
      // requires restart.
      notice: pendingNotice(ctx, (claude) => claude.permissionMode, permissionList),
      // Someone still asked in full access looks here first, so the option that ends it is here too.
      companion: ctx.neverAsk ? {
        value: 'bypassPermissions',
        label: t('cliSettings.neverAsk.title'),
        name: t('cliSettings.neverAsk.everywhere'),
        detail: t('cliSettings.neverAsk.scope'),
        hint: t('cliSettings.neverAsk.hint'),
        checked: ctx.neverAsk.checked,
        disabled: ctx.neverAsk.disabled,
        error: ctx.neverAsk.error,
        onChange: ctx.neverAsk.change,
      } : undefined,
    }),
    setting({
      key: 'budget',
      label: t('composer.setting.budget'),
      icon: <Wallet size={15} className="roomy:size-4" />,
      options: budgetOptions(t, config.maxBudgetUsd),
      value: config.maxBudgetUsd === null ? 'none' : String(config.maxBudgetUsd),
      onChange: (budget) => change({ ...config, maxBudgetUsd: budget === 'none' ? null : Number(budget) }),
    }),
    // Omit when the catalog has none, like effort: CLIs without styles or models must not show empty selectors.
    ...(outputStyles.length > 0
      ? [
          setting({
            key: 'outputStyle',
            label: t('composer.setting.outputStyle'),
            icon: <MessageSquareText size={15} className="roomy:size-4" />,
            options: outputStyles,
            value: config.outputStyle || CLI_DEFAULT_CHOICE,
            onChange: (style) => change({ ...config, outputStyle: style === CLI_DEFAULT_CHOICE ? CLI_DEFAULT : style }),
          }),
        ]
      : []),
    ...(advisors.length > 0
      ? [
          setting({
            key: 'advisor',
            label: t('composer.setting.advisor'),
            icon: <UserRoundSearch size={15} className="roomy:size-4" />,
            options: advisors,
            value: config.advisorModel || CLI_DEFAULT_CHOICE,
            onChange: (model) => change({ ...config, advisorModel: model === CLI_DEFAULT_CHOICE ? CLI_DEFAULT : model }),
          }),
        ]
      : []),
    ...(webSearchModels.length > 0
      ? [
          setting({
            key: 'webSearchModel',
            label: t('composer.setting.webSearchModel'),
            icon: <Search size={15} className="roomy:size-4" />,
            options: webSearchModels,
            value: webSearchModelChoice(config),
            onChange: (model) => change({ ...config, webSearchModel: model === CLI_DEFAULT_CHOICE ? CLI_DEFAULT : model }),
            // An environment variable the CLI reads at launch: the change waits for a restart.
            notice: pendingNotice(ctx, webSearchModelChoice, webSearchModels),
          }),
        ]
      : []),
    // Like permission mode, Claude receives plugins only at launch, so changes await restart.
    ...skillLibraryGroups(ctx),
  ]

  const summary = [
    modelSegment(ctx),
    ...effortSegments(ctx, CLAUDE_EFFORT),
    // Fast mode costs every turn: keep it in the summary while enabled, like removed safeguards.
    ...(speedOffered && config.fastMode ? [segment(t, 'speed', speedList, 'fast')] : []),
    ...(ultracodeOffered && config.ultracode ? [segment(t, 'ultracode', ultracodeList, 'on')] : []),
    ...accountSegments(ctx),
    segment(t, 'permission', permissionList, config.permissionMode),
  ]

  return { groups, summary, strictMcp: { value: config.strictMcp, onChange: (strictMcp) => change({ ...config, strictMcp }) } }
}
