import { Compass, ShieldCheck, Zap } from 'lucide-react'
import { CLI_DEFAULT, type CopilotConfig } from '@sillage/protocol'
import { setting, type SettingChoice } from '../ComposerSettings'
import {
  CLI_DEFAULT_CHOICE,
  accountGroups,
  accountSegments,
  effortGroups,
  effortSegments,
  modelGroup,
  modelSegment,
  pendingNotice,
  segment,
  skillLibraryGroups,
  type SettingsContext,
  type SettingsModel,
  type Translate,
} from './shared'

/** Copilot's own names: its `mode` option and its `allow_all` permissions. */
function modeOptions(t: Translate): SettingChoice<CopilotConfig['mode']>[] {
  return [
    { value: 'agent', label: t('composer.copilotMode.agent'), hint: t('composer.copilotMode.agent.hint') },
    { value: 'plan', label: t('composer.copilotMode.plan'), hint: t('composer.copilotMode.plan.hint') },
    { value: 'autopilot', label: t('composer.copilotMode.autopilot'), hint: t('composer.copilotMode.autopilot.hint'), tone: 'caution' },
  ]
}

function permissionOptions(t: Translate): SettingChoice<CopilotConfig['allowAll']>[] {
  return [
    { value: 'off', label: t('composer.copilotPermission.off'), hint: t('composer.copilotPermission.off.hint') },
    { value: 'auto', label: t('composer.copilotPermission.auto'), hint: t('composer.copilotPermission.auto.hint') },
    { value: 'on', label: t('composer.copilotPermission.on'), hint: t('composer.copilotPermission.on.hint'), tone: 'caution' },
  ]
}

/** Routing profiles of Copilot's Auto model, after the CLI's own setting. */
function autoTierOptions(t: Translate, saved: string): SettingChoice<string>[] {
  const known: SettingChoice<string>[] = [
    { value: CLI_DEFAULT_CHOICE, label: t('composer.autoTier.default'), hint: t('composer.autoTier.default.hint') },
    { value: 'balance', label: t('composer.autoTier.balance'), hint: t('composer.autoTier.balance.hint') },
    { value: 'intelligence', label: t('composer.autoTier.intelligence'), hint: t('composer.autoTier.intelligence.hint') },
  ]
  // A profile the server advertised and the user saved stays readable.
  if (saved && !known.some((option) => option.value === saved)) known.push({ value: saved, label: saved, hint: t('composer.select.saved') })
  return known
}

const autoTierChoice = (config: CopilotConfig) => config.autoTier || CLI_DEFAULT_CHOICE

export function copilotSettings(ctx: SettingsContext<CopilotConfig>): SettingsModel {
  const { config, t, change } = ctx
  const modeList = modeOptions(t)
  const permissionList = permissionOptions(t)
  const tierList = autoTierOptions(t, config.autoTier)
  // The profile only steers Copilot's router: with a fixed model it would do nothing.
  const routed = ctx.resolvedModel === 'auto'

  const groups = [
    modelGroup(ctx),
    ...effortGroups(ctx),
    ...(routed
      ? [
          setting({
            key: 'autoTier',
            label: t('composer.setting.autoTier'),
            icon: <Zap size={15} className="roomy:size-4" />,
            options: tierList,
            value: autoTierChoice(config),
            onChange: (choice) => change({ ...config, autoTier: choice === CLI_DEFAULT_CHOICE ? CLI_DEFAULT : choice }),
            // ACP has no option for it: Copilot reads it at launch.
            notice: pendingNotice(ctx, autoTierChoice, tierList),
          }),
        ]
      : []),
    // The account is the process's COPILOT_HOME: a change waits for the session to restart.
    ...accountGroups(ctx),
    setting({
      key: 'mode',
      label: t('composer.setting.mode'),
      icon: <Compass size={15} className="roomy:size-4" />,
      options: modeList,
      value: config.mode,
      onChange: (mode) => change({ ...config, mode }),
    }),
    setting({
      key: 'permission',
      label: t('composer.setting.permission'),
      icon: <ShieldCheck size={15} className="roomy:size-4" />,
      options: permissionList,
      value: config.allowAll,
      onChange: (allowAll) => change({ ...config, allowAll }),
    }),
    // Skills arrive as `--plugin-dir` at process launch.
    ...skillLibraryGroups(ctx),
  ]

  const summary = [
    modelSegment(ctx),
    ...effortSegments(ctx),
    ...(routed && config.autoTier ? [segment(t, 'autoTier', tierList, config.autoTier)] : []),
    ...accountSegments(ctx),
    ...(config.mode !== 'agent' ? [segment(t, 'mode', modeList, config.mode)] : []),
    segment(t, 'permission', permissionList, config.allowAll),
  ]

  return { groups, summary }
}
