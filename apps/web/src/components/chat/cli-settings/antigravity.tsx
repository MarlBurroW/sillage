import { ShieldCheck } from 'lucide-react'
import type { AntigravityConfig } from '@sillage/protocol'
import { setting, type SettingChoice } from '../ComposerSettings'
import {
  accountGroups,
  accountSegments,
  effortGroups,
  effortSegments,
  modelGroup,
  modelSegment,
  segment,
  skillLibraryGroups,
  type SettingsContext,
  type SettingsModel,
  type Translate,
} from './shared'

/** Antigravity's modes under Claude's labels: ask, edits accepted, allow everything. All change live. */
function permissionOptions(t: Translate): SettingChoice<AntigravityConfig['permissionMode']>[] {
  return [
    { value: 'default', label: t('composer.permission.manual'), hint: t('composer.permission.manual.hint') },
    { value: 'auto_edit', label: t('composer.permission.acceptEdits'), hint: t('composer.permission.acceptEdits.hint') },
    { value: 'yolo', label: t('composer.permission.bypass'), hint: t('composer.permission.bypass.hint'), tone: 'caution' },
  ]
}

export function antigravitySettings(ctx: SettingsContext<AntigravityConfig>): SettingsModel {
  const { config, t, change } = ctx
  const permissionList = permissionOptions(t)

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
    // Account identifies process GEMINI_HOME: changes await session restart. Its model list
    // follows the account (`modelsFollowSignIn`), so a change also clears model and effort.
    ...accountGroups(ctx),
    // Native skill discovery runs when the process starts.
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
