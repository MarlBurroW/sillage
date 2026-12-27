import type { Db } from '@sillage/db'
import {
  AMBIENCE_TINTS,
  WELCOME_SETTINGS,
  builtinAgentSchema,
  withPermissionChoice,
  type Ambience,
  type PermissionChoice,
  type ProjectDefaults,
  type WelcomeProfile,
  type WelcomeSetting,
} from '@sillage/protocol'
import {
  readUserSettings,
  writeAppearance,
  writeOnboarding,
  writeProjectDefaults,
  writeUserAgentDefault,
} from '../settings/user-settings.js'
import { WelcomeRefusal } from './cards.js'

const isSetting = (value: unknown): value is WelcomeSetting => typeof value === 'string' && Object.hasOwn(WELCOME_SETTINGS, value)

/**
 * `apply_user_setting`: the welcome agent sets one of the person's own settings in their place,
 * for someone who could not judge it. Written exactly as the first-run screens and Settings write
 * it, so the screens show it and the person changes it there. Returns what changed, for the agent,
 * and whether the look changed, which the linked browsers follow.
 */
export function applyUserSetting(db: Db, userId: string, payload: Record<string, unknown>): { text: string; appearance: boolean } {
  const setting = payload.setting
  if (!isSetting(setting)) throw new WelcomeRefusal(`\`setting\` must be one of: ${Object.keys(WELCOME_SETTINGS).join(', ')}.`)
  const allowed: readonly string[] = WELCOME_SETTINGS[setting]
  const value = typeof payload.value === 'string' ? payload.value.trim() : ''
  if (!allowed.includes(value)) {
    if (setting === 'permission' && value === 'bypass') throw new WelcomeRefusal('Only the person chooses the mode without safeguards, on the `work` card.')
    throw new WelcomeRefusal(`\`value\` for ${setting} must be one of: ${allowed.join(', ')}.`)
  }
  const current = readUserSettings(db, userId)

  if (setting === 'profile') {
    // As the profile card writes it: the features the person did not switch themselves follow.
    writeOnboarding(db, userId, { ...current.onboarding, answers: { ...current.onboarding.answers, profile: value as WelcomeProfile } })
    return { text: `Their profile is now ${value}: their interface shows what it presets, in their open windows too.`, appearance: false }
  }

  if (setting === 'theme' || setting === 'ambience') {
    const appearance = current.appearance ?? { theme: null, syntax: null, values: {} }
    writeAppearance(db, userId, setting === 'theme'
      ? { ...appearance, theme: value }
      : { ...appearance, values: { ...appearance.values, tint: AMBIENCE_TINTS[value as Ambience] } })
    return { text: `The ${setting} is now ${value}, in their open windows too.`, appearance: true }
  }

  if (setting === 'permission') {
    const choice = value as PermissionChoice
    // Every CLI, as on the first-run screen: one installed later starts from the same stance.
    for (const agent of builtinAgentSchema.options) writeUserAgentDefault(db, userId, withPermissionChoice(current.agentDefaults[agent], choice))
    // The recap reads the choice back from the first-run answers.
    writeOnboarding(db, userId, { ...current.onboarding, answers: { ...current.onboarding.answers, permission: choice } })
    return { text: `New conversations now start with the ${value} permission policy, for every CLI. This conversation keeps its own.`, appearance: false }
  }

  const defaults: ProjectDefaults = setting === 'project_instructions'
    ? { ...current.projectDefaults, instructionsMode: value as ProjectDefaults['instructionsMode'] }
    : { ...current.projectDefaults, memoryMode: value as ProjectDefaults['memoryMode'] }
  writeProjectDefaults(db, userId, defaults)
  return { text: `New projects now default to ${value} for their ${setting === 'project_instructions' ? 'instructions' : 'memory'}.`, appearance: false }
}
