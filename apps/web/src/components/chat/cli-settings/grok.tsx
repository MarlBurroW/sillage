import { Globe, ShieldCheck } from 'lucide-react'
import type { GrokConfig } from '@sillage/protocol'
import { setting, type SettingChoice } from '../ComposerSettings'
import {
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

/**
 * Grok Build modes mirror Claude Code except manual, called default. Reuse Claude labels except
 * automatic, whose hint names the deciding agent. All change live.
 */
function permissionOptions(t: Translate): SettingChoice<GrokConfig['permissionMode']>[] {
  return [
    { value: 'default', label: t('composer.permission.manual'), hint: t('composer.permission.manual.hint') },
    { value: 'auto', label: t('composer.permission.auto'), hint: t('composer.grokPermission.auto.hint') },
    { value: 'plan', label: t('composer.permission.plan'), hint: t('composer.permission.plan.hint') },
    { value: 'bypassPermissions', label: t('composer.permission.bypass'), hint: t('composer.permission.bypass.hint'), tone: 'caution' },
  ]
}

type WebSearchChoice = 'on' | 'off'

function webSearchOptions(t: Translate): SettingChoice<WebSearchChoice>[] {
  return [
    { value: 'on', label: t('composer.webSearch.on'), hint: t('composer.webSearch.on.hint') },
    { value: 'off', label: t('composer.webSearch.off'), hint: t('composer.webSearch.off.hint') },
  ]
}

const webSearchChoice = (config: GrokConfig): WebSearchChoice => (config.webSearch ? 'on' : 'off')

export function grokSettings(ctx: SettingsContext<GrokConfig>): SettingsModel {
  const { config, t, change } = ctx
  const permissionList = permissionOptions(t)
  const webSearchList = webSearchOptions(t)

  const groups = [
    modelGroup(ctx),
    ...effortGroups(ctx),
    setting({
      key: 'permission',
      label: t('composer.setting.permission'),
      icon: <ShieldCheck size={15} className="roomy:size-4" />,
      options: permissionList,
      value: config.permissionMode,
      onChange: (permissionMode) => change({ ...config, permissionMode }),
    }),
    // Account identifies process GROK_HOME: changes await session restart.
    ...accountGroups(ctx),
    // Grok disables web tools through a launch option: changes await restart and the row explains
    // the current state.
    setting({
      key: 'webSearch',
      label: t('composer.setting.webSearch'),
      icon: <Globe size={15} className="roomy:size-4" />,
      options: webSearchList,
      active: 'on',
      value: webSearchChoice(config),
      onChange: (choice) => change({ ...config, webSearch: choice === 'on' }),
      notice: pendingNotice(ctx, webSearchChoice, webSearchList),
    }),
    // Skills arrive as plugins at process launch, like Claude.
    ...skillLibraryGroups(ctx),
  ]

  const summary = [
    modelSegment(ctx),
    ...effortSegments(ctx),
    ...accountSegments(ctx),
    segment(t, 'permission', permissionList, config.permissionMode),
  ]

  return { groups, summary }
}
